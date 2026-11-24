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
    env.DB.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(now)
  ]);
  const purpose = input.purpose === "register" ? "register" : input.purpose === "reset" ? "reset" : "login";
  const pending = purpose === "register" ? await encodePassword(input.password) : null;
  const code = token();
  const tokenHash = await digest(code);
  await env.DB.prepare("INSERT INTO login_links (token_hash,email,expires_at,purpose,pending_password) VALUES (?,?,?,?,?)").bind(tokenHash, email, now + 15 * 60_000, purpose, pending).run();
  const link = new URL("/auth/verification", env.LOCAL_PREVIEW === true ? request.url : env.SITE_ORIGIN);
  link.searchParams.set("code", code);
  if (purpose === "reset") link.searchParams.set("action", "reset");
  if (env.LOCAL_PREVIEW === true) return {sent: true, localLink: link.href};
  if (link.protocol !== "https:") throw new HttpError(503, "La connexion par e-mail est indisponible.");
  let sent = false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: {"Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json"},
      body: JSON.stringify({
        from: env.MAIL_FROM, to: [email], subject: purpose === "reset" ? "Choisir un nouveau mot de passe Cadencio" : purpose === "register" ? "Confirme ton adresse pour Cadencio" : "Ton lien de connexion Cadencio",
        text: "Pour ouvrir ton espace Cadencio, utilise ce lien dans les 15 minutes :\n\n" + link.href + "\n\nTu peux ignorer ce message si tu n’as pas demandé de lien."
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

const iterations = 210000;
const validPassword = value => typeof value === "string" && [...value].length >= 12 && value.length <= 128;

async function derivePassword(value, salt, rounds = iterations) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(value), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name:"PBKDF2", salt: Uint8Array.from(salt.match(/../g), pair => parseInt(pair,16)), iterations: rounds, hash:"SHA-512"}, key, 256));
}

async function encodePassword(value) {
  if (!validPassword(value)) throw new HttpError(422, "Choisis un mot de passe de 12 à 128 caractères.");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return ["pbkdf2-sha512", iterations, salt, await derivePassword(value, salt)].join("$");
}

async function issueSession(request, env, userId) {
  const value = token();
  await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .bind(await digest(value), userId, Date.now() + 30 * DAY_MS).run();
  return sessionCookie(request, value, 30 * 24 * 60 * 60, env);
}

export async function passwordLogin(request, env, input) {
  if (env.AUTH_MODE === "sites") throw new HttpError(403, "L’aperçu utilise l’identité ChatGPT.");
  const email = emailAddress(input?.email);
  if (!email || !validPassword(input?.password)) throw new HttpError(401, "Adresse ou mot de passe incorrect.");
  await rateLimit(env.DB, "pw:" + await digest(email), 900, 12);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip && env.RATE_LIMIT_SECRET) await rateLimit(env.DB, "pw-ip:" + await digest(env.RATE_LIMIT_SECRET + ip), 900, 60);
  const user = await env.DB.prepare("SELECT id,password_hash FROM users WHERE provider='email' AND subject=?").bind(email).first();
  const parts = user?.password_hash?.split("$");
  const storedIterations = Number(parts?.[1]);
  const rounds = Number.isInteger(storedIterations) && storedIterations >= 100000 && storedIterations <= 1000000
    ? storedIterations : iterations;
  const result = await derivePassword(input.password, parts?.[2] || "00000000000000000000000000000000", rounds);
  const expected = parts?.[3] || "0".repeat(64);
  let difference = 0;
  for (let i = 0; i < result.length; i++) difference |= result.charCodeAt(i) ^ expected.charCodeAt(i);
  if (!parts || difference !== 0) throw new HttpError(401, "Adresse ou mot de passe incorrect.");
  return issueSession(request, env, user.id);
}

export async function verifySignIn(request, env, code, newPassword = null) {
  if (env.AUTH_MODE === "sites" || !/^[a-f0-9]{64}$/.test(code || "")) throw new HttpError(400, "Ce lien de connexion est invalide.");
  const hash = await digest(code);
  const requestRow = await env.DB.prepare("SELECT purpose,pending_password FROM login_links WHERE token_hash=? AND expires_at>?").bind(hash, Date.now()).first();
  if (requestRow?.purpose === "register") {
    const [, , salt, expected] = requestRow.pending_password.split("$");
    const rounds = Number(requestRow.pending_password.split("$")[1]);
    if (!validPassword(newPassword) || await derivePassword(newPassword, salt, rounds) !== expected)
      throw new HttpError(422,"Ressaisis le mot de passe choisi lors de ton inscription.");
  }
  const replacement = requestRow?.purpose === "reset" ? await encodePassword(newPassword) : null;
  const row = await env.DB.prepare("DELETE FROM login_links WHERE token_hash=? AND expires_at>? RETURNING email,purpose,pending_password")
    .bind(hash, Date.now()).first();
  if (!row) throw new HttpError(400, "Ce lien a expiré ou a déjà été utilisé.");
  const user = await ensureUser(env.DB, "email", row.email, row.email);
  if (replacement) {
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET password_hash=? WHERE id=?").bind(replacement,user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(user.id),
      env.DB.prepare("DELETE FROM login_links WHERE email=?").bind(row.email)
    ]);
  } else if (row.purpose === "register" && row.pending_password) {
    await env.DB.prepare("UPDATE users SET password_hash=? WHERE id=? AND password_hash IS NULL").bind(row.pending_password, user.id).run();
  }
  return issueSession(request, env, user.id);
}

export async function logout(request, env) {
  const value = sessionToken(request);
  if (value) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(value)).run();
  return sessionCookie(request, "", 0, env);
}
