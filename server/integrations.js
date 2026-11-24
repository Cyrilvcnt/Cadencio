import {HttpError, text} from "./data.js";
import {rateLimit} from "./auth.js";

const stripeVersion = "2025-02-24.acacia";
const entitled = new Set(["active", "trialing"]);
const knownStripeStatus = new Set(["active", "trialing", "incomplete", "incomplete_expired", "past_due", "canceled", "unpaid", "paused"]);

export function billingConfig(env) {
  const mode = env.BILLING_MODE === "test" ? "test" : env.BILLING_MODE === "live" ? "live" : "off";
  const keyMode = mode === "live" ? /^(?:sk|rk)_live_/ : /^(?:sk|rk)_test_/;
  const origin = String(env.SITE_ORIGIN || "");
  if (mode === "off" || !keyMode.test(env.STRIPE_SECRET_KEY || "") || !/^whsec_/.test(env.STRIPE_WEBHOOK_SECRET || "")
    || !/^price_[A-Za-z0-9]+$/.test(env.STRIPE_PRICE_ID || "") || !origin.startsWith("https://")
    || (mode === "live" && !env.PUBLIC_OPERATOR_EMAIL)) return "off";
  return mode;
}

async function stripe(env, path, form = null, key = null) {
  const headers = {"Authorization": "Bearer " + env.STRIPE_SECRET_KEY, "Stripe-Version": stripeVersion};
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (key) headers["Idempotency-Key"] = key;
  let response;
  try {
    response = await fetch("https://api.stripe.com/v1/" + path, withForm(headers, form));
  } catch {
    throw new HttpError(502, "Stripe est temporairement indisponible.");
  }
  if (!response.ok) throw new HttpError(502, "Stripe est temporairement indisponible.");
  return response.json();
}

function withForm(headers, form) {
  return form ? {method: "POST", headers, body: new URLSearchParams(form), signal: AbortSignal.timeout(9000)}
    : {headers, signal: AbortSignal.timeout(9000)};
}

export async function activeSubscription(env, userId) {
  const mode = billingConfig(env);
  return env.DB.prepare("SELECT id,customer_id,status FROM subscriptions WHERE user_id=? AND livemode=? AND status IN ('active','trialing') ORDER BY synced_at DESC LIMIT 1")
    .bind(userId, Number(mode !== "test")).first();
}

async function enforceBilling(env, user, bucket) {
  const mode = billingConfig(env);
  if (mode === "off") throw new HttpError(503, "Les abonnements ne sont pas ouverts.");
  await rateLimit(env.DB, bucket + ":" + user.id, 120, 6);
  return mode;
}

export async function checkout(env, user) {
  const mode = await enforceBilling(env, user, "checkout");
  if (await activeSubscription(env, user.id)) throw new HttpError(409, "Un abonnement est déjà actif.");
  const existing = await env.DB.prepare("SELECT customer_id,status FROM subscriptions WHERE user_id=? AND livemode=? ORDER BY synced_at DESC LIMIT 1")
    .bind(user.id, Number(mode === "live")).first();
  if (existing && !["canceled", "incomplete_expired"].includes(existing.status)) {
    throw new HttpError(409, "Gère d’abord ton abonnement depuis le portail Stripe.");
  }
  const now = Math.floor(Date.now() / 1000);
  const live = Number(mode === "live");
  const reservation = await env.DB.prepare(
    "INSERT INTO checkout_attempts (user_id,livemode,attempt_id,expires_at) VALUES (?,?,?,?) ON CONFLICT(user_id,livemode) DO UPDATE SET attempt_id=excluded.attempt_id,expires_at=excluded.expires_at,checkout_url=NULL WHERE checkout_attempts.expires_at<=? RETURNING attempt_id,expires_at,checkout_url"
  ).bind(user.id, live, crypto.randomUUID(), now + 3600, now).first();
  const attempt = reservation || await env.DB.prepare("SELECT attempt_id,expires_at,checkout_url FROM checkout_attempts WHERE user_id=? AND livemode=?")
    .bind(user.id, live).first();
  if (attempt.checkout_url) return {url: attempt.checkout_url};
  if (attempt.expires_at < now + 1800) {
    throw new HttpError(409, "Une session de paiement est en attente. Réessaie après son expiration.");
  }
  const done = new URL("/mon-espace?paiement=retour#premium", env.SITE_ORIGIN);
  const cancel = new URL("/mon-espace?paiement=annule#premium", env.SITE_ORIGIN);
  const form = {
    mode: "subscription", success_url: done.href, cancel_url: cancel.href,
    client_reference_id: user.id, expires_at: String(attempt.expires_at), "line_items[0][price]": env.STRIPE_PRICE_ID, "line_items[0][quantity]": "1",
    "subscription_data[metadata][cadencio_user]": user.id,
    "subscription_data[metadata][cadencio_app]": "v14"
  };
  if (existing && /^cus_[A-Za-z0-9]+$/.test(existing.customer_id)) form.customer = existing.customer_id;
  else form.customer_email = user.email;
  const key = "cadencio-" + attempt.attempt_id;
  const result = await stripe(env, "checkout/sessions", form, key);
  const link = new URL(result.url || "https://invalid.invalid");
  if (link.origin !== "https://checkout.stripe.com") throw new HttpError(502, "Le lien Stripe est indisponible.");
  await env.DB.prepare("UPDATE checkout_attempts SET checkout_url=? WHERE attempt_id=?").bind(link.href, attempt.attempt_id).run();
  return {url: link.href};
}

export async function portal(env, user) {
  const mode = await enforceBilling(env, user, "portal");
  const row = await env.DB.prepare("SELECT customer_id FROM subscriptions WHERE user_id=? AND livemode=? ORDER BY synced_at DESC LIMIT 1")
    .bind(user.id, Number(mode === "live")).first();
  if (!row || !/^cus_[A-Za-z0-9]+$/.test(row.customer_id)) throw new HttpError(404, "Aucun abonnement Stripe n’est associé à ton compte.");
  const result = await stripe(env, "billing_portal/sessions", {customer: row.customer_id, return_url: new URL("/mon-espace#premium", env.SITE_ORIGIN).href});
  const link = new URL(result.url || "https://invalid.invalid");
  if (link.origin !== "https://billing.stripe.com") throw new HttpError(502, "Le portail Stripe est indisponible.");
  return {url: link.href};
}

export async function verifyWebhook(body, header, secret, now = Date.now()) {
  const pieces = String(header || "").split(",").map(part => part.trim().split("="));
  const stamp = pieces.find(part => part[0] === "t")?.[1];
  if (!stamp || !/^\d{8,12}$/.test(stamp) || Math.abs(now / 1000 - Number(stamp)) > 300) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name: "HMAC", hash: "SHA-256"}, false, ["verify"]);
  for (const [type, signature] of pieces) {
    if (type !== "v1" || !/^[a-f0-9]{64}$/.test(signature || "")) continue;
    const bytes = Uint8Array.from(signature.match(/../g), pair => Number.parseInt(pair, 16));
    if (await crypto.subtle.verify("HMAC", key, bytes, enc.encode(stamp + "." + body))) return true;
  }
  return false;
}

export async function updateFromStripe(env, body, signature) {
  const mode = billingConfig(env);
  if (mode === "off") throw new HttpError(503, "La facturation est inactive.");
  if (!await verifyWebhook(body, signature, env.STRIPE_WEBHOOK_SECRET)) {
    throw new HttpError(400, "Signature Stripe invalide.");
  }
  let event;
  try { event = JSON.parse(body); } catch { throw new HttpError(400, "Événement Stripe illisible."); }
  if (event.livemode !== (mode === "live")) return {handled: false};
  const object = event.data?.object;
  const id = event.type === "checkout.session.completed" ? object?.subscription
    : ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type) ? object?.id : null;
  if (!/^sub_[A-Za-z0-9]+$/.test(id || "")) return {handled: false};
  const fetchedAt = Date.now();
  const subscription = await stripe(env, "subscriptions/" + id);
  const userId = subscription.metadata?.cadencio_user;
  const fromCadencio = subscription.metadata?.cadencio_app === "v14";
  if (!fromCadencio || subscription.livemode !== (mode === "live") || !knownStripeStatus.has(subscription.status)
    || !/^cus_[A-Za-z0-9]+$/.test(subscription.customer || "")) return {handled: false};
  const offer = subscription.items?.data?.some(item => item.price?.id === env.STRIPE_PRICE_ID);
  const status = offer || !entitled.has(subscription.status) ? subscription.status : "canceled";
  await env.DB.prepare(
    "INSERT INTO subscriptions (id,user_id,customer_id,livemode,status,synced_at) SELECT ?,id,?,?,?,? FROM users WHERE id=? ON CONFLICT(id) DO UPDATE SET status=excluded.status,synced_at=excluded.synced_at WHERE subscriptions.user_id=excluded.user_id AND subscriptions.livemode=excluded.livemode AND subscriptions.synced_at<=excluded.synced_at"
  ).bind(id, subscription.customer, Number(subscription.livemode), status, fetchedAt, userId || "").run();
  return {handled: true};
}

export const coachTopics = {
  recuperation: "Attends d’avoir retrouvé des sensations confortables avant de reprendre et reporte la sortie si la fatigue persiste.",
  comparaison: "Sur un terrain semblable et sans vent inhabituel, compare tes moyennes sur plusieurs sorties avant de tirer une conclusion.",
  objectif: "Si le cap paraît trop loin, choisis une étape intermédiaire compatible avec tes sorties les plus longues.",
  progression: "Garde une allure où tu peux parler par phrases complètes et fais évoluer la durée par petites étapes.",
  rythme: "Répartis tes sorties dans la semaine pour garder du temps entre les séances."
};

export async function coach(env, user, feedback, status, targetType) {
  if (!env.GEMINI_API_KEY) throw new HttpError(503, "Gemini n’est pas configuré.");
  await rateLimit(env.DB, "coach:" + user.id, 3600, 6);
  const fallback = status === "out" ? "objectif" : feedback === "fatigue" ? "recuperation"
    : targetType === "regularity" ? "rythme" : feedback?.startsWith("slow") ? "comparaison" : "progression";
  const choices = status === "out" ? ["objectif", "rythme"] : ["fatigue", "effort", "effort_speed"].includes(feedback)
    ? ["recuperation", "comparaison"] : ["comparaison", "progression", "rythme"];
  const model = text(env.GEMINI_MODEL || "gemini-3.1-flash-lite", 70);
  if (!/^[a-z0-9-]+$/.test(model)) return {source: "cadencio", advice: coachTopics[fallback]};
  const prompt = "Choisis le sujet d’un rappel déjà écrit pour une app de cyclisme. "
    + "Catégorie de préparation : " + (status || "general") + ". Catégorie du retour : " + (feedback || "pending")
    + ". Type de cap : " + (targetType || "general") + ". Sujets proposés : " + choices.join(", ") + ".";
  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method: "POST", headers: {"Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY},
      body: JSON.stringify({contents: [{parts: [{text: prompt}]}], generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: {type: "object", properties: {topic: {type: "string", enum: choices}}, required: ["topic"], additionalProperties: false}
      }}), signal: AbortSignal.timeout(7500)
    });
    if (response.ok) {
      const result = await response.json();
      const topic = JSON.parse(result.candidates?.[0]?.content?.parts?.at(-1)?.text || "{}").topic;
      if (choices.includes(topic)) return {source: "gemini", advice: coachTopics[topic]};
    }
  } catch {}
  return {source: "cadencio", advice: coachTopics[fallback]};
}

export function sponsorFor(env) {
  const name = text(env.PUBLIC_SPONSOR_NAME, 55);
  const description = text(env.PUBLIC_SPONSOR_DESCRIPTION, 130);
  if (!name || !description) return null;
  try {
    const parsed = new URL(env.PUBLIC_SPONSOR_URL);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return {name, description, url: parsed.href};
  } catch { return null; }
}
