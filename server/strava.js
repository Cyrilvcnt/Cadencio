import {digest, rateLimit} from "./auth.js";
import {HttpError} from "./data.js";

const authorizeURL = "https://www.strava.com/oauth/authorize";
const tokenURL = "https://www.strava.com/oauth/token";
const encoder = new TextEncoder();
const bike = new Set(["Ride","MountainBikeRide","GravelRide","VirtualRide","EBikeRide","EMountainBikeRide","Velomobile","Handcycle"]);
const toBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export function stravaReady(env) {
  try {
    return Boolean(env.STRAVA_CLIENT_ID && env.STRAVA_CLIENT_SECRET && fromBase64(env.STRAVA_TOKEN_KEY).length === 32
      && new URL(env.SITE_ORIGIN).protocol === "https:");
  } catch { return false; }
}

async function tokenKey(env) {
  return crypto.subtle.importKey("raw", fromBase64(env.STRAVA_TOKEN_KEY), "AES-GCM", false, ["encrypt","decrypt"]);
}

async function seal(env, userId, bundle) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:encoder.encode(userId)}, await tokenKey(env), encoder.encode(JSON.stringify(bundle)));
  return toBase64(iv) + "." + toBase64(cipher);
}

async function unseal(env, row) {
  const [iv, cipher] = row.tokens.split(".");
  const plain = await crypto.subtle.decrypt({name:"AES-GCM", iv:fromBase64(iv), additionalData:encoder.encode(row.user_id)}, await tokenKey(env), fromBase64(cipher));
  return JSON.parse(new TextDecoder().decode(plain));
}

function remote(url, options) {
  return fetch(url, {...options, signal:AbortSignal.timeout(9000)});
}

function validBundle(raw) {
  if (!raw?.access_token || !raw.refresh_token || !Number.isFinite(raw.expires_at)) throw new HttpError(502, "Réponse incomplète de Strava. Réessaie la connexion.");
  return {access_token:raw.access_token, refresh_token:raw.refresh_token, expires_at:raw.expires_at};
}

export async function stravaCommand(env, user, action) {
  const db = env.DB;
  const row = await db.prepare("SELECT * FROM strava_connections WHERE user_id=?").bind(user.id).first();
  if (action === "status") return {ready:stravaReady(env), connected:Boolean(row), lastView:row?.last_view || null};
  if (!stravaReady(env)) throw new HttpError(503, "La connexion Strava attend la configuration du propriétaire.");
  if (action === "connect") {
    await rateLimit(db, "strava-auth:" + user.id, 600, 10);
    const state = toBase64(crypto.getRandomValues(new Uint8Array(30))).replaceAll("+","-").replaceAll("/","_");
    await db.batch([db.prepare("DELETE FROM strava_states WHERE expires_at<=? OR user_id=?").bind(Date.now(),user.id),
      db.prepare("INSERT INTO strava_states (hash,user_id,expires_at) VALUES (?,?,?)").bind(await digest(state),user.id,Date.now()+600000)]);
    const url = new URL(authorizeURL);
    url.search = new URLSearchParams({client_id:env.STRAVA_CLIENT_ID, response_type:"code", redirect_uri:new URL("/auth/strava",env.SITE_ORIGIN).href, scope:"activity:read", approval_prompt:"auto", state});
    return {url:url.href};
  }
  if (!row) throw new HttpError(409, "Connecte ton compte Strava pour consulter tes sorties.");
  let tokens = await unseal(env, row);
  if (action === "disconnect") {
    const res = await remote("https://www.strava.com/oauth/revoke", {method:"POST", headers:{Authorization:"Basic " + btoa(env.STRAVA_CLIENT_ID + ":" + env.STRAVA_CLIENT_SECRET)}, body:new URLSearchParams({token:tokens.refresh_token, token_type_hint:"refresh_token"})});
    if (!res.ok) throw new HttpError(502, "Strava n’a pas confirmé la déconnexion. Réessaie dans un instant.");
    await db.prepare("DELETE FROM strava_connections WHERE user_id=? AND athlete_id=?").bind(user.id,row.athlete_id).run();
    return {connected:false};
  }
  if (action !== "view") throw new HttpError(404, "Action Strava inconnue.");
  await rateLimit(db,"strava-view:"+user.id,900,10);
  if (tokens.expires_at * 1000 <= Date.now() + 60000) {
    const claim = await db.prepare("UPDATE strava_connections SET refresh_until=? WHERE user_id=? AND tokens=? AND refresh_until<?")
      .bind(Date.now()+20000,user.id,row.tokens,Date.now()).run();
    if (!claim.meta.changes) throw new HttpError(409,"Une actualisation est en cours. Réessaie dans quelques secondes.");
    try {
      const res = await remote(tokenURL, {method:"POST",body:new URLSearchParams({client_id:env.STRAVA_CLIENT_ID,client_secret:env.STRAVA_CLIENT_SECRET,grant_type:"refresh_token",refresh_token:tokens.refresh_token})});
      if (!res.ok) {
        if ([400,401].includes(res.status)) {
          await db.prepare("DELETE FROM strava_connections WHERE user_id=? AND tokens=?").bind(user.id,row.tokens).run();
          throw new HttpError(409,"L’autorisation Strava a expiré. Reconnecte ton compte.");
        }
        throw new HttpError(502,"Strava est indisponible. Réessaie plus tard.");
      }
      tokens = validBundle(await res.json());
      const saved = await db.prepare("UPDATE strava_connections SET tokens=?,updated_at=?,refresh_until=0 WHERE user_id=? AND tokens=?")
        .bind(await seal(env,user.id,tokens),Date.now(),user.id,row.tokens).run();
      if (!saved.meta.changes) throw new HttpError(409,"La connexion a changé. Recharge la page.");
    } finally { await db.prepare("UPDATE strava_connections SET refresh_until=0 WHERE user_id=? AND tokens=?").bind(user.id,row.tokens).run(); }
  }
  const seen = new Map();
  const now = Date.now();
  const after = Math.floor((now - 30 * 86400000) / 1000);
  let limited = false;
  for (let page=1; page<=3; page++) {
    const url = new URL("https://www.strava.com/api/v3/athlete/activities");
    url.search = new URLSearchParams({page:String(page),per_page:"100",after:String(after)});
    const res = await remote(url,{headers:{Authorization:"Bearer "+tokens.access_token}});
    if (res.status === 401) {
      await db.prepare("DELETE FROM strava_connections WHERE user_id=? AND athlete_id=?").bind(user.id,row.athlete_id).run();
      throw new HttpError(409,"L’autorisation Strava a expiré. Reconnecte ton compte.");
    }
    if (!res.ok) throw new HttpError(res.status === 429 ? 429 : 502, res.status === 429 ? "Quota Strava atteint. Réessaie plus tard." : "Lecture des sorties temporairement indisponible.");
    const data = await res.json();
    if (!Array.isArray(data)) throw new HttpError(502,"La liste de Strava est illisible.");
    for (const a of data) if (bike.has(a.sport_type || a.type) && Number.isSafeInteger(a.id)) seen.set(a.id,{id:a.id,title:String(a.name || "Sortie vélo").slice(0,100),date:a.start_date,distanceKm:Number(a.distance)/1000,movingMinutes:Math.round(Number(a.moving_time)/60),device:String(a.device_name || "").slice(0,80)});
    if (data.length < 100) break;
    limited = page===3;
  }
  const updated = await db.prepare("UPDATE strava_connections SET last_view=? WHERE user_id=? AND athlete_id=?").bind(now,user.id,row.athlete_id).run();
  if (!updated.meta.changes) throw new HttpError(409,"La connexion a changé. Recharge la page.");
  return {lastView:now,activities:[...seen.values()],limited};
}

export async function stravaReturn(env, user, url) {
  if (!stravaReady(env)) throw new HttpError(503,"Strava n’est pas configuré.");
  const state = url.searchParams.get("state") || "";
  const verified = await env.DB.prepare("DELETE FROM strava_states WHERE hash=? AND user_id=? AND expires_at>? RETURNING user_id")
    .bind(await digest(state),user.id,Date.now()).first();
  if (!verified) throw new HttpError(400,"La demande de connexion Strava a expiré.");
  if (url.searchParams.get("error") || !url.searchParams.get("code") || !url.searchParams.get("scope")?.split(",").some(s=>["activity:read","activity:read_all"].includes(s))) throw new HttpError(403,"L’accès aux activités a été refusé.");
  const response = await remote(tokenURL,{method:"POST",body:new URLSearchParams({grant_type:"authorization_code",code:url.searchParams.get("code"),client_id:env.STRAVA_CLIENT_ID,client_secret:env.STRAVA_CLIENT_SECRET})});
  if (!response.ok) throw new HttpError(502,"La connexion à Strava a échoué.");
  const raw = await response.json();
  if (!Number.isSafeInteger(raw.athlete?.id)) throw new HttpError(502,"Strava n’a pas retourné le compte autorisé.");
  const athlete = String(raw.athlete.id);
  const existing = await env.DB.prepare("SELECT user_id FROM strava_connections WHERE athlete_id=?").bind(athlete).first();
  if (existing && existing.user_id !== user.id) throw new HttpError(409,"Ce compte Strava est déjà lié à un espace Cadencio.");
  await env.DB.prepare("INSERT INTO strava_connections (user_id,athlete_id,tokens,updated_at,connected_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET athlete_id=excluded.athlete_id,tokens=excluded.tokens,updated_at=excluded.updated_at,connected_at=excluded.connected_at,last_view=NULL,refresh_until=0")
    .bind(user.id,athlete,await seal(env,user.id,validBundle(raw)),Date.now(),Date.now()).run();
}
