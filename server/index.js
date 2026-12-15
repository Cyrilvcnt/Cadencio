import {stravaCommand, stravaReturn} from "./strava.js";
import {authConfig, digest, logout, rateLimit, startSignIn, userFromRequest, verifySignIn} from "./auth.js";
import {accountRow, accountUpdateStatement, decodeAccount, generateAccountPlan, HttpError, reviseAccountTarget, text, updateAccount, updateSchedule, updateSessionStatus, reviseAvailability} from "./data.js";
import {activeSubscription, applyCoachPlanChanges, billingConfig, checkout, coach, geminiStatus, personalizeGeneratedPlan, portal, sponsorFor, updateFromStripe} from "./integrations.js";
import {campaignFields} from "../marketing.js";
import {parisDate} from "../training.js";

const types = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", webp: "image/webp", woff2: "font/woff2", zip: "application/zip"
};

const heroMediaTypes = new Map([
  ["/media/accueil/hero.mp4", "video/mp4"],
  ["/media/accueil/hero-poster.webp", "image/webp"]
]);

const headers = {
  "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; script-src 'self' https://pagead2.googlesyndication.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googlesyndication.com https://*.doubleclick.net; connect-src 'self' https://*.googlesyndication.com https://*.doubleclick.net; frame-src https://*.googlesyndication.com https://*.doubleclick.net; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

const escape = value => String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);

function respond(body, status = 200, options = {}) {
  return new Response(body, {status, headers: {...headers, "Cache-Control": "no-store", ...options}});
}

function json(body, status = 200, options = {}) {
  return respond(JSON.stringify(body), status, {"Content-Type": "application/json; charset=utf-8", ...options});
}

const csvCell = value => {
  let cell = String(value ?? "");
  if (/^[=+@\-\t\r]/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
};

async function adminExport(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const configured = String(env.ADMIN_EXPORT_SECRET || "");
  if (configured.length < 32 || supplied.length < 32
    || await digest("export:" + supplied) !== await digest("export:" + configured)) {
    throw new HttpError(401, "Accès administrateur refusé.");
  }
  await rateLimit(env.DB, "admin-export", 900, 10);
  const result = await env.DB.prepare(`
    SELECT u.email, u.provider, u.created_at, ta.updated_at,
      json_extract(ta.profile,'$.name') AS name,
      json_extract(ta.profile,'$.discipline') AS discipline,
      json_extract(ta.profile,'$.level') AS level,
      json_extract(ta.profile,'$.frequency') AS frequency,
      json_extract(ta.profile,'$.duration') AS duration,
      json_extract(ta.profile,'$.generalGoal') AS goal,
      json_array_length(ta.activities) AS activities,
      CASE WHEN EXISTS (
        SELECT 1 FROM subscriptions s
        WHERE s.user_id=u.id AND s.status IN ('active','trialing')
      ) THEN 'Premium' ELSE 'Gratuite' END AS offer
    FROM users u LEFT JOIN training_accounts ta ON ta.user_id=u.id
    ORDER BY u.created_at DESC
  `).all();
  const columns = ["E-mail", "Prénom ou pseudo", "Identité", "Créé le", "Dernière mise à jour", "Pratique",
    "Niveau", "Sorties par semaine", "Durée habituelle", "Objectif", "Activités enregistrées", "Offre"];
  const rows = result.results.map(row => [row.email, row.name, row.provider, new Date(row.created_at).toISOString(),
    row.updated_at ? new Date(row.updated_at).toISOString() : "", row.discipline, row.level, row.frequency,
    row.duration, row.goal, row.activities ?? 0, row.offer]);
  const csv = "\uFEFF" + [columns, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
  return respond(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="cadencio-utilisateurs-' + parisDate() + '.csv"'
  });
}

async function requestText(request, max) {
  if (Number(request.headers.get("Content-Length")) > max) throw new HttpError(413, "Le document est trop volumineux.");
  const stream = request.body?.getReader();
  if (!stream) return "";
  const decoder = new TextDecoder();
  let total = 0;
  let body = "";
  try {
    for (;;) {
      const result = await stream.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > max) throw new HttpError(413, "Le document est trop volumineux.");
      body += decoder.decode(result.value, {stream: true});
    }
    return body + decoder.decode();
  } catch (error) {
    await stream.cancel().catch(() => {});
    throw error;
  }
}

async function requestJSON(request, max = 4096) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new HttpError(415, "Le format doit être JSON.");
  const body = await requestText(request, max);
  try { return JSON.parse(body); } catch { throw new HttpError(400, "Le document JSON est illisible."); }
}

function requireSameOrigin(request) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) {
    throw new HttpError(403, "Cette action doit être lancée depuis Cadencio.");
  }
}

async function requireUser(request, env) {
  const user = await userFromRequest(request, env);
  if (!user) throw new HttpError(401, "Connecte-toi pour ouvrir ton espace.");
  return user;
}

function isPremiumPreview(env) {
  return env.PREMIUM_PREVIEW === "1" && (env.AUTH_MODE === "sites" || env.LOCAL_PREVIEW === true) && billingConfig(env) === "off";
}

function accountResponse(row, data, user, env, preview = false, previewAvailable = false) {
  const client = String(env.PUBLIC_ADSENSE_CLIENT || "");
  const slot = String(env.PUBLIC_ADSENSE_SLOT || "");
  const adsense = env.PUBLIC_ADSENSE_ENABLED === "1" && /^ca-pub-\d{10,20}$/.test(client) && /^\d{5,20}$/.test(slot)
    ? {client, slot} : null;
  return {user, data, revision: row.revision, billingMode: billingConfig(env), premiumPreview: preview, previewAvailable, coachAvailable: Boolean(env.GEMINI_API_KEY),
    sponsor: data.premium ? null : sponsorFor(env), adsense: data.premium ? null : adsense};
}

function coachContext(data, premium) {
  const profile = data.profile;
  const plan = data.plan;
  const today = parisDate();
  const done = new Set(data.completed.map(item => item.sessionId).filter(Boolean));
  const missed = new Set(plan.missed || []);
  const sessions = plan.weeks.filter(week => !week.endDate || week.endDate >= today).flatMap(week => week.sessions)
    .filter(session => session.kind === "ride" && !done.has(session.id) && !missed.has(session.id)).slice(0, premium ? 48 : 4)
    .map(session => ({id:session.id, week: session.weekNumber, title: session.title, duration: session.duration,
      intensity: session.intensity, focus: session.focus, description: session.desc}));
  return {
    offer: premium ? "premium" : "gratuite", title: plan.title, summary: plan.summary,
    profile: {discipline: profile.discipline, level: profile.level, frequency: profile.frequency, duration: profile.duration,
      availability: profile.availability, terrain: profile.terrainPreference, progression: profile.intensityPreference,
      equipment: profile.equipment, nutritionEnabled: profile.nutritionEnabled,
      sessionPreference: profile.sessionPreference, weeklyVolume: profile.weeklyVolume,
      referenceMinutes: profile.referenceMinutes, referenceDistance: profile.referenceDistance, referenceSpeed: profile.referenceSpeed},
    feedback: plan.feedback?.signal || "pending", feedbackChange: plan.feedback?.adjusted || null,
    readiness: plan.readiness?.status || "general", target: plan.target || null, upcomingSessions: sessions,
    recentRides: data.completed.slice(-4).map(ride => ({duration: ride.duration, distance: ride.distance,
      feeling: ride.feeling, breathing: ride.breathing, terrain: ride.terrain, conditions: ride.conditions}))
  };
}

function trackingStatement(env, campaign, column, row = null) {
  const day = parisDate();
  if (!row) return env.DB.prepare(
    "INSERT INTO campaign_daily (day,source,campaign," + column + ") VALUES (?,?,?,1) ON CONFLICT(day,source,campaign) DO UPDATE SET " + column + "=" + column + "+1"
  ).bind(day, campaign.source, campaign.campaign);
  return env.DB.prepare(
    "INSERT INTO campaign_daily (day,source,campaign,onboardings) SELECT ?,?,?,1 WHERE EXISTS (SELECT 1 FROM training_accounts WHERE user_id=? AND revision=? AND COALESCE(json_extract(profile,'$.onboardingComplete'),0)=0) ON CONFLICT(day,source,campaign) DO UPDATE SET onboardings=onboardings+1"
  ).bind(day, campaign.source, campaign.campaign, row.user_id, row.revision);
}

async function routeAPI(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  if (method !== "GET" && path !== "/api/stripe/webhook") requireSameOrigin(request);
  if (method === "GET" && path === "/api/config") return json(authConfig(env));
  if (!env.DB) throw new HttpError(503, "La base de données Cadencio est indisponible.");
  if (method === "GET" && path === "/api/admin/users.csv") return adminExport(request, env);
  if (method === "POST" && path === "/api/auth/link") return json(await startSignIn(request, env, await requestJSON(request)));
  if (method === "POST" && path === "/api/auth/password") throw new HttpError(410, "La connexion par mot de passe a été remplacée par un lien sécurisé envoyé par e-mail.");
  if (method === "POST" && path === "/api/auth/logout") {
    const user = await userFromRequest(request, env);
    if (user) await env.DB.prepare("DELETE FROM premium_previews WHERE user_id=?").bind(user.id).run();
    return json({ok: true}, 200, {"Set-Cookie": await logout(request, env)});
  }
  if (method === "POST" && path === "/api/stripe/webhook") {
    return json(await updateFromStripe(env, await requestText(request, 256_000), request.headers.get("Stripe-Signature")));
  }
  if (method === "POST" && path === "/api/campaign/visit") {
    const input = await requestJSON(request);
    const campaign = campaignFields(input?.source, input?.campaign);
    if (!campaign) throw new HttpError(422, "Campagne inconnue.");
    const clientIP = request.headers.get("CF-Connecting-IP");
    if (clientIP && env.RATE_LIMIT_SECRET) {
      await rateLimit(env.DB, "campaign:" + await digest(env.RATE_LIMIT_SECRET + ":" + clientIP), 3600, 120);
    }
    await trackingStatement(env, campaign, "visits").run();
    return json({ok: true});
  }

  const user = await requireUser(request, env);
  if (path.startsWith("/api/strava/")) {
    const action = path.slice("/api/strava/".length);
    if ((action === "status" && method === "GET") || (["connect","view","disconnect"].includes(action) && method === "POST"))
      return json(await stravaCommand(env, user, action));
    throw new HttpError(405,"Action Strava indisponible.");
  }
  if (method === "POST" && path === "/api/billing/checkout") return json(await checkout(env, user));
  if (method === "POST" && path === "/api/billing/portal") return json(await portal(env, user));
  if (method === "DELETE" && path === "/api/account") {
    const billing = await env.DB.prepare("SELECT status FROM subscriptions WHERE user_id=? AND livemode=1 AND status NOT IN ('canceled','incomplete_expired') LIMIT 1").bind(user.id).first();
    if (billing) throw new HttpError(409, "Résilie d’abord ton abonnement dans le portail Stripe.");
    if (await env.DB.prepare("SELECT user_id FROM strava_connections WHERE user_id=?").bind(user.id).first()) await stravaCommand(env, user, "disconnect");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM login_links WHERE email=?").bind(user.email),
      env.DB.prepare("DELETE FROM users WHERE id=?").bind(user.id)
    ]);
    return json({ok: true}, 200, {"Set-Cookie": await logout(request, env)});
  }
  if (!["/api/account", "/api/plan", "/api/plan/session", "/api/plan/availability", "/api/coach", "/api/coach/chat", "/api/coach/status", "/api/calendar", "/api/preview"].includes(path)) throw new HttpError(404, "Page indisponible.");
  const row = await accountRow(env.DB, user.id);
  const subscribed = Boolean(await activeSubscription(env,user.id));
  const available = !subscribed && isPremiumPreview(env);
  if (path === "/api/preview" && method === "POST") {
    const {enabled} = await requestJSON(request);
    if (enabled === true) {
      if (!available) throw new HttpError(403,"Cet aperçu est réservé aux essais privés.");
      await env.DB.prepare("INSERT INTO premium_previews(user_id,expires_at) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET expires_at=excluded.expires_at").bind(user.id,Date.now()+3600000).run();
    } else if (enabled === false) await env.DB.prepare("DELETE FROM premium_previews WHERE user_id=?").bind(user.id).run();
    else throw new HttpError(422,"Choisis une option d’aperçu valide.");
  }
  const preview = available && Boolean(await env.DB.prepare("SELECT user_id FROM premium_previews WHERE user_id=? AND expires_at>?").bind(user.id,Date.now()).first());
  const premium = subscribed || preview;
  if ((path === "/api/account" && method === "GET") || (path === "/api/preview" && method === "POST")) {
    let responseRow=row, data=decodeAccount(row,premium);
    if (path === "/api/account" && method === "GET" && data.engineUpgradeSessionIds?.length) {
      const saved=await accountUpdateStatement(env.DB,row,data).run();
      if (saved.meta.changes) responseRow={...row,revision:row.revision+1};
      else { responseRow=await accountRow(env.DB,user.id); data=decodeAccount(responseRow,premium); }
    }
    return json(accountResponse(responseRow,data,user,env,preview,available));
  }
  if (path === "/api/coach/status" && method === "GET") {
    await rateLimit(env.DB, "coach-status:" + user.id, 300, 5);
    return json(await geminiStatus(env));
  }
  if (["/api/coach", "/api/coach/chat"].includes(path) && method === "POST") {
    if (!premium) throw new HttpError(403, "Le chat et les analyses Gemini sont réservés à Cadencio Premium.");
    const data = decodeAccount(row, premium);
    if (!data.plan) throw new HttpError(422, "Crée d’abord ton programme.");
    const context = coachContext(data, premium);
    const input = path.endsWith("/chat") ? await requestJSON(request, 1200) : {};
    if (path.endsWith("/chat") && input.revision !== row.revision) throw new HttpError(409, "Une version plus récente existe pour ton compte.");
    const result = await coach(env, user, context, input.question || "", premium);
    if (path.endsWith("/chat") && result.action === "modify") {
      const applied = applyCoachPlanChanges(data, result.changes, context.upcomingSessions.map(session => session.id));
      if (applied.modifiedCount) {
        const update = accountUpdateStatement(env.DB, row, applied.data);
        const saved = await update.run();
        if (!saved.meta.changes) throw new HttpError(409, "Une version plus récente existe pour ton compte.");
        return json({...result, changes:undefined, modifiedCount:applied.modifiedCount,
          account:accountResponse({...row,revision:row.revision+1}, applied.data, user, env, preview, available)});
      }
    }
    return json({...result, changes:undefined, modifiedCount:0});
  }
  if (!(path === "/api/account" && method === "PUT") && !(path === "/api/plan" && (method === "POST" || method === "PATCH"))
    && !(path === "/api/plan/availability" && ["POST","PATCH"].includes(method))
    && !(["/api/calendar","/api/plan/session"].includes(path) && method === "PATCH")) {
    throw new HttpError(405, "Action indisponible.");
  }
  const input = await requestJSON(request, path === "/api/account" ? 1_900_000 : 12_000);
  if (input?.revision !== row.revision) throw new HttpError(409, "Une version plus récente existe pour ton compte.");
  let next;
  if (path === "/api/plan/availability") {
    const changes = reviseAvailability(row,input,premium);
    if (method === "POST") return json(changes.summary);
    next = changes.data;
  }
  else if (path === "/api/calendar") next = updateSchedule(row, input, premium);
  else if (path === "/api/plan/session") next = updateSessionStatus(row,input,premium);
  else if (path === "/api/plan") next = method === "PATCH" ? reviseAccountTarget(row, input.value, premium)
    : await personalizeGeneratedPlan(env, generateAccountPlan(row, input.profile, premium));
  else {
    next = updateAccount(row, input.data, premium, url.searchParams.get("restaurer") === "1");
    if (next.profileUpdatedSessionIds?.length) next = await personalizeGeneratedPlan(env, next, next.profileUpdatedSessionIds);
  }
  const update = accountUpdateStatement(env.DB, row, next);
  const campaign = path === "/api/account" && next.profile.onboardingComplete
    ? campaignFields(input.campaign?.source, input.campaign?.campaign) : null;
  const result = campaign ? (await env.DB.batch([trackingStatement(env, campaign, "onboardings", row), update]))[1] : await update.run();
  if (!result.meta.changes) throw new HttpError(409, "Une version plus récente existe pour ton compte.");
  return json(accountResponse({...row, revision: row.revision + 1}, next, user, env, preview, available));
}

function verificationPage(code, error = "") {
  const valid = /^[a-f0-9]{64}$/.test(code || "");
  const form = valid ? '<form class="verify-form" method="post" action="/auth/verification"><input type="hidden" name="code" value="'+code+'">'+
    '<p>Confirme ce lien pour créer ou ouvrir ton carnet Cadencio.</p><button class="button button-dark" type="submit">Ouvrir mon espace</button></form>'
    : '<a class="button button-dark" href="/connexion">Demander un nouveau lien</a>';
  const html = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Connexion · Cadencio</title><link rel="icon" href="/assets/cadencio-logo.png?v=2" type="image/png"><link rel="stylesheet" href="/landing.css?v=18"></head><body><header class="site-header wrap"><a class="wordmark" href="/"><span class="mark" aria-hidden="true"></span>Cadencio</a></header><main class="policy"><h1>Confirmer la connexion</h1>'+(error?'<p role="alert">'+escape(error)+'</p>':'')+form+'</main></body></html>';
  return respond(html, error ? 400 : 200, {"Content-Type":types.html,"Referrer-Policy":"no-referrer"});
}

const appPaths = new Set(["/connexion", "/inscription", "/mon-espace"]);
const operator = (env) => {
  const name = text(env.PUBLIC_OPERATOR_NAME, 120);
  const email = text(env.PUBLIC_CONTACT_EMAIL || "contact@cadencio.eu", 254);
  return name && /^\S+@\S+\.\S+$/.test(email)
    ? "<p>Responsable de Cadencio : " + escape(name) + '. Pour exercer tes droits, écris à <a href="mailto:' + escape(email) + '">' + escape(email) + "</a>.</p>"
    : "<p>Cette version de prévisualisation est réservée aux essais.</p>";
};

function publicOrigin(env) {
  try {
    const url = new URL(env.SITE_ORIGIN);
    return url.protocol === "https:" && !url.username && !url.password ? url.origin : "";
  } catch { return ""; }
}

async function heroMediaURL(request, env, getAsset, path, minimumSize) {
  if (!env.ASSETS) return (await getAsset(path))?.byteLength >= minimumSize ? path : "";

  try {
    const assetURL = new URL(path, request.url);
    // A custom domain can still cache a removed file after a Pages deployment.
    assetURL.searchParams.set("check", String(Math.floor(Date.now() / 60_000)));
    const asset = await env.ASSETS.fetch(new Request(assetURL, {method: "HEAD", headers: {"Cache-Control": "no-cache"}}));
    const type = asset.headers.get("Content-Type")?.split(";")[0];
    if (!asset.ok || type !== heroMediaTypes.get(path) || Number(asset.headers.get("Content-Length")) < minimumSize) return "";
    const etag = asset.headers.get("ETag");
    return etag ? path + "?v=" + encodeURIComponent(etag) : path;
  } catch {
    return "";
  }
}

async function staticPage(request, env, url, getAsset) {
  if (!["GET", "HEAD"].includes(request.method)) return respond(null, 405);
  const mediaType = heroMediaTypes.get(url.pathname);
  if (mediaType) {
    // Pages streams the static media directly, including requests for byte ranges.
    if (env.ASSETS) {
      const asset = await env.ASSETS.fetch(request);
      if (asset.ok && asset.headers.get("Content-Type")?.split(";")[0] !== mediaType) return respond(null, 404);
      return asset;
    }
    const media = await getAsset(url.pathname);
    if (!media) return respond(null, 404);
    return respond(request.method === "HEAD" ? null : media, 200, {
      "Content-Type": mediaType, "Content-Length": String(media.byteLength), "Cache-Control": "public, max-age=3600"
    });
  }
  const origin = publicOrigin(env);
  const indexable = env.SITE_PUBLIC === "1" && origin;
  if (url.pathname === "/ads.txt") {
    const client = String(env.PUBLIC_ADSENSE_CLIENT || "");
    if (env.PUBLIC_ADSENSE_ENABLED !== "1" || !/^ca-pub-\d{10,20}$/.test(client)) return respond(null, 404);
    return respond("google.com, " + client.slice(3) + ", DIRECT, f08c47fec0942fa0\n", 200,
      {"Content-Type":"text/plain; charset=utf-8", "Cache-Control":"public, max-age=3600"});
  }
  if (url.pathname === "/robots.txt") {
    return respond(indexable ? "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\nSitemap: " + origin + "/sitemap.xml\n" : "User-agent: *\nDisallow: /\n",
      200, {"Content-Type": "text/plain; charset=utf-8"});
  }
  if (url.pathname === "/sitemap.xml" && indexable) {
    const publicPages = ["/", "/programme-velo-personnalise", "/entrainement-velo-debutant", "/preparer-sortie-longue-velo", "/a-propos", "/contact"];
    const urls = publicPages.map(path => {
      const lastModified = "2026-12-15";
      return '<url><loc>' + escape(origin + path) + '</loc><lastmod>' + lastModified + '</lastmod></url>';
    }).join("");
    return respond('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls + '</urlset>', 200,
      {"Content-Type": "application/xml; charset=utf-8"});
  }
  if (["/sources/cadencio-v16.zip", "/sources/cadencio-v15.zip", "/sources/cadencio-v14.zip"].includes(url.pathname)) {
    if (env.SHOW_SOURCE_ARCHIVE !== "1" || env.AUTH_MODE !== "sites" || !request.headers.get("oai-authenticated-user-id")) return respond(null, 404);
    const archive = await getAsset("/sources.zip");
    return archive ? respond(request.method === "HEAD" ? null : archive, 200, {
      "Content-Type": types.zip, "Content-Disposition": 'attachment; filename="cadencio-v16.zip"'
    }) : respond(null, 404);
  }
  const publicRoutes = new Map([
    ["/a-propos", "/a-propos.html"],
    ["/contact", "/contact.html"],
    ["/programme-velo-personnalise", "/programme-velo-personnalise.html"],
    ["/entrainement-velo-debutant", "/entrainement-velo-debutant.html"],
    ["/preparer-sortie-longue-velo", "/preparer-sortie-longue-velo.html"]
  ]);
  const file = url.pathname === "/" ? "/index.html" : appPaths.has(url.pathname) ? "/app.html"
    : url.pathname === "/confidentialite" ? "/privacy.html" : url.pathname === "/guide" ? "/guide.html"
    : publicRoutes.get(url.pathname) || url.pathname;
  if (!/^\/(?:index\.html|app\.html|privacy\.html|guide\.html|a-propos\.html|contact\.html|programme-velo-personnalise\.html|entrainement-velo-debutant\.html|preparer-sortie-longue-velo\.html|(?:landing|seo|style|workout)\.css|(?:landing|public-landing|script|training|marketing|workout|premium-model|premium-ui|rider-ui|onboarding)\.js|assets\/[a-zA-Z0-9.\-]+)$/.test(file)) return respond("Page introuvable", 404);
  let content = await getAsset(file);
  if (!content) return respond("Page introuvable", 404);
  const type = file.split(".").at(-1);
  const options = {"Content-Type": types[type] || "application/octet-stream"};
  const canonicalPaths = new Map([
    ["/index.html", "/"],
    ["/a-propos.html", "/a-propos"],
    ["/contact.html", "/contact"],
    ["/programme-velo-personnalise.html", "/programme-velo-personnalise"],
    ["/entrainement-velo-debutant.html", "/entrainement-velo-debutant"],
    ["/preparer-sortie-longue-velo.html", "/preparer-sortie-longue-velo"]
  ]);
  if (canonicalPaths.has(file)) {
    const canonical = origin + canonicalPaths.get(file);
    const meta = indexable ? '<link rel="canonical" href="' + escape(canonical) + '"><meta property="og:url" content="' + escape(canonical) + '">' : '<meta name="robots" content="noindex">';
    const social = origin ? '<meta property="og:image" content="' + escape(origin) + '/assets/cols-alpins.webp"><meta name="twitter:card" content="summary_large_image">' : "";
    const sourceLink = env.SHOW_SOURCE_ARCHIVE === "1" && env.AUTH_MODE === "sites" && request.headers.get("oai-authenticated-user-id")
      ? '<a href="/sources/cadencio-v16.zip" download>Télécharger les sources</a>' : "";
    content = new TextDecoder().decode(content).replace("<!-- SITE_META -->", meta + social).replace("<!-- PRIVATE_SOURCE_LINK -->", sourceLink);
  }
  if (file === "/index.html" && request.method === "GET") {
    const video = await heroMediaURL(request, env, getAsset, "/media/accueil/hero.mp4", 12);
    const poster = video && await heroMediaURL(request, env, getAsset, "/media/accueil/hero-poster.webp", 20);
    if (poster) {
      content = content.replace('<section class="hero"', '<section class="hero hero--video"')
        .replace("<!-- HERO_VIDEO -->", `<video class="hero-video" data-hero-video="${video}" poster="${poster}" muted loop playsinline preload="none" aria-hidden="true"></video>`)
        .replace("<!-- HERO_VIDEO_CONTROL -->", '<button type="button" class="hero-video-control" data-hero-video-control hidden>Mettre la vidéo en pause</button>');
    }
  }
  if (file === "/privacy.html") content = new TextDecoder().decode(content).replace("<!-- OPERATOR -->", operator(env));
  if (file === "/contact.html") {
    const email = text(env.PUBLIC_CONTACT_EMAIL || "contact@cadencio.eu", 254);
    const contact = /^\S+@\S+\.\S+$/.test(email)
      ? 'écris à <a href="mailto:' + escape(email) + '">' + escape(email) + '</a>'
      : 'consulte les coordonnées du responsable sur la page de confidentialité';
    content = content.replace("<!-- CONTACT_EMAIL -->", contact);
  }
  if (["css", "js"].includes(type)) options["Cache-Control"] = "public, max-age=0, must-revalidate";
  else if (type !== "html") options["Cache-Control"] = "public, max-age=3600";
  return respond(request.method === "HEAD" ? null : content, 200, options);
}

export function createHandler(getAsset) {
  return async (request, env) => {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith("/notifications/strava/")) {
        const secret=env.STRAVA_CALLBACK_KEY || "";
        if (secret.length<32 || path!=="/notifications/strava/"+secret) return respond(null,404);
        if (request.method==="GET") {
          if (url.searchParams.get("hub.mode")!=="subscribe" || !env.STRAVA_VERIFY_TOKEN || url.searchParams.get("hub.verify_token")!==env.STRAVA_VERIFY_TOKEN) return respond(null,403);
          return json({"hub.challenge":(url.searchParams.get("hub.challenge") || "").slice(0,255)});
        }
        if (request.method==="POST") {
          const event=await requestJSON(request,16000);
          if (!env.STRAVA_SUBSCRIPTION_ID || String(event?.subscription_id)!==env.STRAVA_SUBSCRIPTION_ID) return respond(null,403);
          if (event.object_type==="athlete" && event.aspect_type==="update" && String(event.updates?.authorized)==="false" && Number.isSafeInteger(event.owner_id)
              && event.object_id===event.owner_id && Number.isSafeInteger(event.event_time))
            await env.DB.prepare("DELETE FROM strava_connections WHERE athlete_id=? AND connected_at<=?").bind(String(event.owner_id),event.event_time*1000+999).run();
          return json({ok:true});
        }
        return respond(null,405);
      }
      if (path.startsWith("/api/")) return await routeAPI(request, env, url);
      if (path === "/auth/strava" && request.method === "GET") {
        let feedback = "connected";
        try { await stravaReturn(env, await requireUser(request,env), url); }
        catch (error) { feedback = error.status === 403 ? "refused" : "failed"; }
        return respond(null,303,{Location:"/mon-espace?strava="+feedback+"#profil","Referrer-Policy":"no-referrer"});
      }
      if (path === "/auth/verification") {
        if (request.method === "GET") {
          const code = url.searchParams.get("code") || "";
          const entry = /^[a-f0-9]{64}$/.test(code) && env.DB && await env.DB.prepare("SELECT token_hash FROM login_links WHERE token_hash=? AND expires_at>?").bind(await digest(code),Date.now()).first();
          return entry ? verificationPage(code) : verificationPage("","Ce lien a expiré ou a déjà été utilisé.");
        }
        if (request.method === "POST") {
          if (!env.DB) throw new HttpError(503, "La base de données Cadencio est indisponible.");
          const form = new URLSearchParams(await requestText(request, 2048));
          // Le code aléatoire à usage unique protège cette confirmation. Certains
          // navigateurs intégrés aux messageries omettent l’en-tête Origin.
          const cookie=await verifySignIn(request,env,form.get("code"));
          return respond(null, 303, {Location: "/mon-espace", "Set-Cookie": cookie, "Referrer-Policy": "no-referrer"});
        }
        return respond(null, 405);
      }
      return await staticPage(request, env, url, getAsset);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : "Cadencio est momentanément indisponible. Réessaie dans quelques instants.";
      if (status === 500) console.error("Cadencio request failed", error.name);
      if (path === "/auth/verification") return verificationPage("", message);
      return json({error: message}, status);
    }
  };
}
