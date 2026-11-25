import {HttpError, text} from "./data.js";

const DAY_MS = 86_400_000;
const EMAIL_LINK_REQUESTS_PER_HOUR = 10;
const IP_LINK_REQUESTS_PER_HOUR = 20;
const cookieName = "cadencio_session";
const encoder = new TextEncoder();

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function digest(value) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

function token() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function emailAddress(value) {
  const email = text(value, 254).toLowerCase();
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ? email : "";
}

export async function rateLimit(db, bucket, periodSeconds, max, now = Date.now()) {
  const period = periodSeconds * 1000;
  const key = bucket + ":" + Math.floor(now / period);
  const row = await db.prepare(
    "INSERT INTO rate_limits (bucket,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count"
  ).bind(key, (Math.floor(now / period) + 1) * period).first();
  if (row.count > max) throw new HttpError(429, "Trop de demandes. Réessaie un peu plus tard.");
}

function sessionToken(request) {
  const item = request.headers.get("cookie")?.split(";").map(s => s.trim()).find(s => s.startsWith(cookieName + "="));
  const value = item?.slice(cookieName.length + 1);
  return /^[a-f0-9]{64}$/.test(value || "") ? value : null;
}

function sessionCookie(request, value, maxAge, env) {
  const secure = env.LOCAL_PREVIEW !== true || new URL(request.url).protocol === "https:";
  return cookieName + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + (secure ? "; Secure" : "");
}

async function ensureUser(db, provider, subject, email) {
  return db.prepare(
    "INSERT INTO users (id, provider, subject, email, created_at) VALUES (?,?,?,?,?) ON CONFLICT(provider,subject) DO UPDATE SET email=excluded.email RETURNING id,email"
  ).bind(crypto.randomUUID(), provider, subject, email, Date.now()).first();
}

export function authConfig(env) {
  if (env.AUTH_MODE === "sites") return {mode: "sites", ready: true, local: false};
  return {mode: "email", local: env.LOCAL_PREVIEW === true, ready: env.LOCAL_PREVIEW === true || Boolean(env.RESEND_API_KEY && env.MAIL_FROM && /^https:\/\//.test(env.SITE_ORIGIN || "") && env.RATE_LIMIT_SECRET)};
}

function signInOrigin(request, env) {
  const requested = new URL(request.url);
  // Cloudflare Pages previews have their own cookie scope. A link that points
  // back to cadencio.eu would authenticate production, not the preview that
  // requested it. Only trust Cloudflare's own preview hostnames here.
  if (requested.protocol === "https:" && requested.hostname.endsWith(".pages.dev")) return requested.origin;
  return env.LOCAL_PREVIEW === true ? requested.origin : env.SITE_ORIGIN;
}

export async function userFromRequest(request, env) {
  if (env.AUTH_MODE === "sites") {
    const subject = text(request.headers.get("oai-authenticated-user-id"), 255);
    const email = emailAddress(request.headers.get("oai-authenticated-user-email"));
    return subject && email ? ensureUser(env.DB, "sites", subject, email) : null;
  }
  const value = sessionToken(request);
  if (!value) return null;
  return env.DB.prepare("SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .bind(await digest(value), Date.now()).first();
}

export async function startSignIn(request, env, input) {
  if (env.AUTH_MODE === "sites" || !authConfig(env).ready) throw new HttpError(503, "La connexion par e-mail est indisponible.");
  const email = emailAddress(input?.email);
  if (!email) throw new HttpError(422, "Indique une adresse e-mail valide.");
  const now = Date.now();
  const clientIP = request.headers.get("CF-Connecting-IP");
  await rateLimit(env.DB, "mail:" + await digest(email), 3600, EMAIL_LINK_REQUESTS_PER_HOUR, now);
  if (clientIP && env.RATE_LIMIT_SECRET) {
    await rateLimit(env.DB, "origin:" + await digest(env.RATE_LIMIT_SECRET + ":" + clientIP), 3600, IP_LINK_REQUESTS_PER_HOUR, now);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_links WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(now),
    env.DB.prepare("UPDATE users SET password_hash=NULL WHERE password_hash IS NOT NULL"),
    env.DB.prepare("UPDATE login_links SET pending_password=NULL, purpose='login' WHERE pending_password IS NOT NULL OR purpose<>'login'")
  ]);
  const code = token();
  const tokenHash = await digest(code);
  await env.DB.prepare("INSERT INTO login_links (token_hash,email,expires_at) VALUES (?,?,?)").bind(tokenHash, email, now + 15 * 60_000).run();
  const link = new URL("/auth/verification", signInOrigin(request, env));
  link.searchParams.set("code", code);
  if (env.LOCAL_PREVIEW === true) return {sent: true, localLink: link.href};
  if (link.protocol !== "https:") throw new HttpError(503, "La connexion par e-mail est indisponible.");
  let sent = false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: {"Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json"},
      body: JSON.stringify({
        from: env.MAIL_FROM, to: [email], subject: "Ton lien de connexion Cadencio",
        text: "Pour créer ou ouvrir ton espace Cadencio, utilise ce lien sécurisé dans les 15 minutes :\n\n" + link.href + "\n\nTu peux ignorer ce message si tu n’as pas demandé de lien."
      }),
      signal: AbortSignal.timeout(8000)
    });
    sent = response.ok;
  } catch {
    sent = false;
  } finally {
    if (!sent) await env.DB.prepare("DELETE FROM login_links WHERE token_hash=?").bind(tokenHash).run();
  }
  if (!sent) throw new HttpError(503, "Impossible d’envoyer le lien pour le moment. Réessaie plus tard.");
  return {sent: true};
}

async function issueSession(request, env, userId) {
  const value = token();
  await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .bind(await digest(value), userId, Date.now() + 30 * DAY_MS).run();
  return sessionCookie(request, value, 30 * 24 * 60 * 60, env);
}

export async function verifySignIn(request, env, code) {
  if (env.AUTH_MODE === "sites" || !/^[a-f0-9]{64}$/.test(code || "")) throw new HttpError(400, "Ce lien de connexion est invalide.");
  const hash = await digest(code);
  const row = await env.DB.prepare("DELETE FROM login_links WHERE token_hash=? AND expires_at>? RETURNING email")
    .bind(hash, Date.now()).first();
  if (!row) throw new HttpError(400, "Ce lien a expiré ou a déjà été utilisé.");
  const user = await ensureUser(env.DB, "email", row.email, row.email);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash=NULL WHERE id=?").bind(user.id),
    env.DB.prepare("DELETE FROM login_links WHERE email=?").bind(row.email)
  ]);
  return issueSession(request, env, user.id);
}

export async function logout(request, env) {
  const value = sessionToken(request);
  if (value) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(value)).run();
  return sessionCookie(request, "", 0, env);
}
