import assert from "node:assert/strict";
import test from "node:test";
import {createHmac} from "node:crypto";
import {readFile} from "node:fs/promises";
import {createHandler} from "../server/index.js";
import {applyCoachPlanChanges, coach, geminiStatus, personalizeGeneratedPlan} from "../server/integrations.js";
import {localDatabase} from "../scripts/local-db.mjs";

const origin = "http://127.0.0.1:4173";

function harness(extra = {}) {
  const DB = localDatabase();
  const env = {DB, LOCAL_PREVIEW: true, ...extra};
  const run = createHandler(() => null);
  const request = (path, {method = "GET", body, cookie, headers = {}, includeOrigin = true} = {}) => run(new Request(origin + path, {
    method, body: typeof body === "object" ? JSON.stringify(body) : body,
    headers: {...(includeOrigin ? {Origin: origin} : {}), ...(body ? {"Content-Type": "application/json"} : {}), ...(cookie ? {Cookie: cookie} : {}), ...headers}
  }), env);
  return {DB, request};
}
async function login(app, email) {
  const request = await app.request("/api/auth/link", {method: "POST", body: {email}});
  assert.equal(request.status, 200);
  const link = new URL((await request.json()).localLink);
  const code = link.searchParams.get("code");
  const verification = await app.request("/auth/verification", {method: "POST", body: "code=" + code, includeOrigin: false});
  assert.equal(verification.status, 303);
  const session = verification.headers.get("set-cookie");
  assert.match(session, /HttpOnly; SameSite=Lax/);
  return {cookie: session.split(";")[0], code};
}
async function account(app, cookie) {
  const response = await app.request("/api/account", {cookie});
  assert.equal(response.status, 200);
  return response.json();
}

test("the account screen only offers secure email links and uses the new logo", async () => {
  const [html, client] = await Promise.all([
    readFile(new URL("../app.html", import.meta.url), "utf8"),
    readFile(new URL("../script.js", import.meta.url), "utf8")
  ]);
  assert.doesNotMatch(html, /type=["']password|auth-password|mot de passe/i);
  assert.doesNotMatch(client, /api\/auth\/password|auth-password|PBKDF2/i);
  assert.match(html, /cadencio-logo\.png/);
  assert.match(client, /Recevoir mon lien sécurisé/);
  const onboardingPractice = html.match(/<select id="onboarding-discipline">([\s\S]*?)<\/select>/)?.[1] || "";
  const profilePractice = html.match(/<select id="profile-discipline">([\s\S]*?)<\/select>/)?.[1] || "";
  assert.doesNotMatch(onboardingPractice + profilePractice, /urbain|loisir|polyvalent/i);
  assert.match(html, /<option value="210">3 h et plus<\/option>/);
  assert.match(html, /<option value="75">1 h 15<\/option>/);
  const adPlacements = [...html.matchAll(/data-ad-placement="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(adPlacements, ["dashboard", "programme", "progression", "activites", "calendrier"]);
  assert.doesNotMatch(html, /data-ad-placement="(?:profil|builder|premium)"/);
  assert.equal((html.match(/data-adsense-zone\b/g) || []).length, adPlacements.length);
  assert.match(client, /function renderPageAdvertisement\b/);
});

test("the public homepage exposes the AdSense ownership tag", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<meta name="google-adsense-account" content="ca-pub-6925775162095349">/);
});

test("the public hero media uses Pages static assets and preserves video byte ranges", async () => {
  const origin = "https://cadencio.eu";
  const path = "/media/accueil/hero.mp4";
  const run = createHandler(() => null);
  const request = new Request(origin + path + "?v=1", {headers: {Range: "bytes=0-63"}});
  const env = {ASSETS: {fetch: async assetRequest => {
    assert.equal(assetRequest, request);
    return new Response(new Uint8Array(64), {status: 206, headers: {
      "Content-Type": "video/mp4", "Content-Range": "bytes 0-63/1000"
    }});
  }}};
  const response = await run(request, env);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Type"), "video/mp4");
  assert.equal(response.headers.get("Content-Range"), "bytes 0-63/1000");
  assert.equal((await run(new Request(origin + "/media/accueil/README.md"), env)).status, 404);
  const homepageFallback = {ASSETS: {fetch: async () => new Response("Homepage", {headers: {"Content-Type": "text/html"}})}};
  assert.equal((await run(new Request(origin + path), homepageFallback)).status, 404);
});

test("the homepage uses the video only when both hero files are available", async () => {
  const homepage = await readFile(new URL("../index.html", import.meta.url));
  const run = createHandler(path => path === "/index.html" ? homepage : null);
  const videoPath = "/media/accueil/hero.mp4";
  const posterPath = "/media/accueil/hero-poster.webp";
  const media = new Map();
  const env = {ASSETS: {fetch: async request => {
    assert.equal(request.method, "HEAD");
    const url = new URL(request.url);
    assert.match(url.searchParams.get("check"), /^\d+$/);
    assert.equal(request.headers.get("Cache-Control"), "no-cache");
    const headers = media.get(url.pathname);
    return new Response(null, headers ? {headers} : {status: 404});
  }}};
  const load = async () => (await run(new Request("https://cadencio.eu/"), env)).text();

  assert.match(await load(), /class="hero-film"/);
  assert.doesNotMatch(await load(), /<video/);
  media.set(videoPath, {"Content-Type": "video/mp4", "Content-Length": "2"});
  media.set(posterPath, {"Content-Type": "image/webp", "Content-Length": "100", ETag: '"poster"'});
  assert.doesNotMatch(await load(), /<video/);
  media.set(videoPath, {"Content-Type": "video/mp4", "Content-Length": "1000", ETag: '"video"'});
  media.delete(posterPath);
  assert.doesNotMatch(await load(), /<video/);
  media.set(posterPath, {"Content-Type": "image/webp", "Content-Length": "100", ETag: '"poster"'});

  const html = await load();
  assert.match(html, /class="hero hero--video"/);
  assert.match(html, /data-hero-video="\/media\/accueil\/hero\.mp4\?v=%22video%22"/);
  assert.match(html, /poster="\/media\/accueil\/hero-poster\.webp\?v=%22poster%22"/);
  assert.match(html, /data-hero-video-control hidden/);
});

test("public training guides are indexable and included in the sitemap", async () => {
  const files = Object.fromEntries(await Promise.all([
    "index.html", "programme-velo-personnalise.html", "entrainement-velo-debutant.html", "preparer-sortie-longue-velo.html"
  ].map(async file => ["/" + file, new Uint8Array(await readFile(new URL("../" + file, import.meta.url)))])));
  const run = createHandler(path => files[path] || null);
  const env = {SITE_PUBLIC:"1", SITE_ORIGIN:"https://cadencio.eu"};
  for (const path of ["/programme-velo-personnalise", "/entrainement-velo-debutant", "/preparer-sortie-longue-velo"]) {
    const response = await run(new Request("https://cadencio.eu" + path,{headers:{"User-Agent":"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"}}), env);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, new RegExp('<link rel="canonical" href="https://cadencio\\.eu' + path + '">'));
    assert.doesNotMatch(html, /name="robots" content="noindex"/);
  }
  const sitemap = await (await run(new Request("https://cadencio.eu/sitemap.xml"), env)).text();
  assert.match(sitemap, /programme-velo-personnalise/);
  assert.match(sitemap, /entrainement-velo-debutant/);
  assert.match(sitemap, /preparer-sortie-longue-velo/);
});

test("Gemini status explains a missing environment key without hiding the cause", async () => {
  const app = harness();
  const user = await login(app, "gemini-status@example.test");
  const response = await app.request("/api/coach/status", {cookie: user.cookie, includeOrigin: false});
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.configured, false);
  assert.equal(status.connected, false);
  assert.match(status.message, /GEMINI_API_KEY absente/);
});

test("Gemini status identifies a secret pasted with the wrong format before making a provider call", async () => {
  const app = harness({GEMINI_API_KEY:"GEMINI_API_KEY = une-cle"});
  const user = await login(app, "gemini-format@example.test");
  const response = await app.request("/api/coach/status", {cookie:user.cookie,includeOrigin:false});
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.connected, false);
  assert.match(status.message, /commençant par AQ\. ou AIza/);
});

test("Gemini status accepts the current AQ authorization-key format", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers["x-goog-api-key"], "AQ.Ab" + "c".repeat(45));
    assert.equal(options.headers.Authorization, undefined);
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:"OK"}]}}]}), {status:200,headers:{"Content-Type":"application/json"}});
  };
  try {
    const status = await geminiStatus({GEMINI_API_KEY:"AQ.Ab" + "c".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"});
    assert.equal(status.connected, true);
    assert.equal(status.model, "gemini-2.5-flash-lite");
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini ignores an old non-Lite production model and starts with Flash-Lite", async () => {
  const previousFetch = globalThis.fetch;
  const requestedModels = [];
  globalThis.fetch = async (url) => {
    requestedModels.push(String(url));
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:"OK"}]}}]}), {status:200,headers:{"Content-Type":"application/json"}});
  };
  try {
    const status = await geminiStatus({GEMINI_API_KEY:"AQ.Ab" + "c".repeat(45),GEMINI_MODEL:"gemini-3.8-flash"});
    assert.equal(status.connected, true);
    assert.equal(status.model, "gemini-3.5-flash-lite");
    assert.equal(requestedModels.length, 1);
    assert.match(requestedModels[0], /gemini-3\.5-flash-lite/);
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini changes Lite model twice when successive quotas are exhausted", async () => {
  const previousFetch = globalThis.fetch;
  const requestedModels = [];
  globalThis.fetch = async (url) => {
    const model = String(url).match(/models\/([^:]+):/)?.[1];
    requestedModels.push(model);
    if (requestedModels.length < 3) {
      return new Response(JSON.stringify({error:{status:"RESOURCE_EXHAUSTED"}}), {status:429,headers:{"Content-Type":"application/json"}});
    }
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:"OK"}]}}]}), {status:200,headers:{"Content-Type":"application/json"}});
  };
  try {
    const status = await geminiStatus({GEMINI_API_KEY:"AQ.Ab" + "c".repeat(45)});
    assert.equal(status.connected, true);
    assert.equal(status.model, "gemini-2.5-flash-lite");
    assert.deepEqual(requestedModels, ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"]);
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini explains when every Lite model quota is exhausted", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({error:{status:"RESOURCE_EXHAUSTED"}}), {status:429,headers:{"Content-Type":"application/json"}});
  try {
    const status = await geminiStatus({GEMINI_API_KEY:"AQ.Ab" + "c".repeat(45)});
    assert.equal(status.connected, false);
    assert.equal(status.model, "gemini-2.5-flash-lite");
    assert.match(status.message, /Tous les modèles Gemini Flash-Lite/);
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini retries the chat in compatibility mode when the strict JSON schema is refused", async () => {
  const previousFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    if (requests.length === 1) return new Response(JSON.stringify({error:{status:"INVALID_ARGUMENT"}}), {status:400,headers:{"Content-Type":"application/json"}});
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:'```json\n{"withinScope":true,"answer":"Cette séance reste facile pour consolider ton endurance."}\n```'}]}}]}), {status:200,headers:{"Content-Type":"application/json"}});
  };
  try {
    const result = await coach({DB:localDatabase(),GEMINI_API_KEY:"AQ.Ab" + "a".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"}, {id:"chat-user"}, {plan:{title:"Endurance"}}, "Pourquoi cette séance est-elle facile ?", false);
    assert.equal(result.advice, "Cette séance reste facile pour consolider ton endurance.");
    assert.equal(requests.length, 2);
    assert.ok(requests[0].generationConfig.responseJsonSchema);
    assert.equal(requests[1].generationConfig.responseJsonSchema, undefined);
    assert.equal(requests[1].generationConfig.thinkingConfig, undefined);
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini personalizes every planned ride from the sporting profile without changing its duration", async () => {
  const previousFetch = globalThis.fetch;
  let sentPrompt = "";
  let sentConfig;
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    sentPrompt = request.contents[0].parts[0].text;
    sentConfig = request.generationConfig;
    const generated = {title:"Cap personnalisé",summary:"Un cycle adapté au profil.",feasibility:"reachable",feasibilityNote:"Le volume disponible permet une progression prudente.",sessions:[{id:"session-1",title:"Cadence en terrain vallonné",focus:"Rouler avec souplesse",formatId:"cadence-fast",cue:"Pédale souplement dans les montées.",nutrition:"",prescription:{action:"Pédalage rapide et souple",repetitions:6,workSeconds:30,workEffort:4,recoverySeconds:90,recoveryEffort:2,recoveryAfterLast:false}}]};
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(generated)}]}}]}), {status:200,headers:{"Content-Type":"application/json"}});
  };
  try {
    const data = {profile:{name:"Camille",discipline:"gravel",level:"regulier",frequency:3,duration:90,ridingPlace:"outside",availability:"weekend",equipment:["cadence","power"],terrainPreference:"hilly",intensityPreference:"progressive",nutritionEnabled:true,sessionPreference:"endurance",weeklyVolume:240,referenceMinutes:150,referenceDistance:65,referenceSpeed:24,goalMode:"target",generalGoal:"endurance",targetType:"distance",targetDescription:"Une sortie de montagne",targetValue:100,timelineMode:"weeks",planWeeks:8,deadlineDate:""},plan:{title:"Base",summary:"Base",target:{type:"distance",value:100},goalDate:"2026-02-22",weeks:[{weekNumber:1,sessions:[{id:"session-1",kind:"ride",day:"Mardi",duration:45,title:"Base",short:"Base",focus:"Base",intensity:"Base",desc:"Base",goalNote:"Base",nutritionNote:"Base",segments:[{role:"main",name:"Base",minutes:45,instruction:"Base",blocks:[]}]},{id:"session-2",kind:"ride",day:"Samedi",duration:60,title:"Sortie de base",short:"Base",focus:"Base",intensity:"Base",desc:"Base",goalNote:"Base",nutritionNote:"",segments:[{role:"main",name:"Endurance",minutes:60,instruction:"Reste facile.",blocks:[]}]}]}]}};
    const result = await personalizeGeneratedPlan({GEMINI_API_KEY:"AQ.Ab" + "a".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"}, data);
    assert.equal(result.plan.generatedBy, "gemini");
    assert.equal(result.plan.weeks[0].sessions[0].duration, 45);
    assert.equal(result.plan.weeks[0].sessions[0].title, "Cadence en terrain vallonné");
    assert.equal(result.plan.weeks[0].sessions[1].title, "Sortie de base");
    const generatedMain = result.plan.weeks[0].sessions[0].segments[0];
    assert.equal(generatedMain.blocks[0].seconds, 30);
    assert.equal(generatedMain.blocks[0].repetitions, 6);
    assert.equal(generatedMain.blocks[0].recoverySeconds, 90);
    assert.match(result.plan.weeks[0].sessions[0].mainSummary, /6 × 30 s/);
    assert.match(result.plan.weeks[0].sessions[0].nutritionNote, /Base/);
    assert.equal(result.plan.aiPersonalization.personalizedSessions, 1);
    assert.match(sentPrompt, /"longestDistanceKm":65/);
    assert.match(sentPrompt, /"availableMinutesPerSession":90/);
    assert.match(sentPrompt, /"sensors":\["cadence","power"\]/);
    assert.match(sentPrompt, /"value":100/);
    assert.match(sentPrompt, /"sessionPreference":"endurance"/);
    assert.match(sentPrompt, /CATALOGUE DES 16 FORMATS/);
    assert.match(sentPrompt, /durée de travail en secondes/);
    assert.doesNotMatch(sentPrompt, /Camille/);
    assert.equal(sentConfig.thinkingConfig.thinkingBudget, 0);
    assert.equal(sentConfig.maxOutputTokens, 12288);
  } finally { globalThis.fetch = previousFetch; }
});

test("a Gemini outage never prevents Cadencio from returning the safe structured plan", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({error:{status:"UNAVAILABLE"}}), {status:503,headers:{"Content-Type":"application/json"}});
  try {
    const base = {profile:{nutritionEnabled:false},plan:{title:"Programme Cadencio",summary:"Progression locale",weeks:[{weekNumber:1,sessions:[{id:"safe-1",kind:"ride",duration:45,title:"Endurance facile",focus:"Base",segments:[{role:"main",instruction:"Reste facile."}]}]}]}};
    const result = await personalizeGeneratedPlan({GEMINI_API_KEY:"AQ.Ab" + "a".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"}, base);
    assert.equal(result.plan.generatedBy, "structured");
    assert.equal(result.plan.title, "Programme Cadencio");
    assert.equal(result.plan.weeks[0].sessions[0].duration, 45);
    assert.equal(result.plan.aiPersonalization.status, "deferred");
    assert.match(result.plan.aiPersonalization.message, /indisponible/);
  } finally { globalThis.fetch = previousFetch; }
});

test("Gemini cannot repeat the same workout format inside a varied week", async () => {
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (_url,options)=>{
    const prompt=JSON.parse(options.body).contents[0].parts[0].text;
    const marker="PROGRAMME SÉCURISÉ\n";
    const blueprint=JSON.parse(prompt.slice(prompt.lastIndexOf(marker)+marker.length));
    const sessions=blueprint.sessions.map(session=>({id:session.id,title:"Encore une endurance",focus:"Rester facile",formatId:"endurance-regular",cue:"Garde un pédalage souple.",nutrition:"",prescription:{action:"Allure régulière",repetitions:1,workSeconds:session.mainDurationSeconds,workEffort:3,recoverySeconds:0,recoveryEffort:2,recoveryAfterLast:false}}));
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({title:"Cycle",summary:"Varié",feasibility:"reachable",feasibilityNote:"Progressif",sessions})}]}}]});
  };
  try {
    const data={profile:{level:"regulier",sessionPreference:"varied",nutritionEnabled:false,equipment:[],ridingPlace:"outside"},plan:{title:"Cycle",summary:"Cycle",weeks:[{weekNumber:1,sessions:[
      {id:"one",kind:"ride",duration:45,title:"Endurance",formatId:"endurance-regular",mainSummary:"25 min faciles",segments:[{role:"warmup",minutes:10},{role:"main",minutes:25},{role:"cooldown",minutes:10}]},
      {id:"two",kind:"ride",duration:45,title:"Vélocité",formatId:"cadence-fast",mainSummary:"6 × 30 s",segments:[{role:"warmup",minutes:10},{role:"main",minutes:25},{role:"cooldown",minutes:10}]}
    ]}]}};
    const result=await personalizeGeneratedPlan({GEMINI_API_KEY:"AQ.Ab"+"d".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"},data);
    const rides=result.plan.weeks[0].sessions;
    assert.deepEqual(rides.map(session=>session.formatId),["endurance-regular","cadence-fast"]);
    assert.equal(result.plan.aiPersonalization.personalizedSessions,1);
  } finally { globalThis.fetch=previousFetch; }
});

test("the real plan API keeps Gemini repetitions, seconds and recoveries after save and reload", async () => {
  const previousFetch = globalThis.fetch;
  let receivedPreference = "";
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    const prompt = request.contents[0].parts[0].text;
    const marker = "PROGRAMME SÉCURISÉ\n";
    const blueprint = JSON.parse(prompt.slice(prompt.lastIndexOf(marker) + marker.length));
    receivedPreference = JSON.parse(prompt.split("PROFIL COMPLET\n")[1].split("\n\nPROGRAMME SÉCURISÉ")[0]).sessionPreference;
    const sessions = blueprint.sessions.map((session, index) => {
      const cadence = index % 2 === 1;
      const repetitions = session.mainDurationSeconds >= 900 ? 6 : 4;
      return cadence
        ? {id:session.id,title:"Vélocité précise",focus:"Tourner les jambes vite et souplement",formatId:"cadence-fast",cue:"Garde le bassin stable et le braquet léger.",nutrition:"",prescription:{action:"Pédalage rapide et souple",repetitions,workSeconds:30,workEffort:4,recoverySeconds:90,recoveryEffort:2,recoveryAfterLast:false}}
        : {id:session.id,title:"Endurance stable",focus:"Construire une base confortable",formatId:"endurance-regular",cue:"Reste capable de parler en phrases complètes.",nutrition:"",prescription:{action:"Allure régulière",repetitions:1,workSeconds:session.mainDurationSeconds,workEffort:3,recoverySeconds:0,recoveryEffort:3,recoveryAfterLast:false}};
    });
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({title:"Cycle varié",summary:"Des séances réellement différentes.",feasibility:"reachable",feasibilityNote:"Le volume reste progressif.",sessions})}]}}]});
  };
  try {
    const app = harness({GEMINI_API_KEY:"AQ.Ab" + "v".repeat(45),GEMINI_MODEL:"gemini-2.5-flash-lite"});
    const user = await login(app, "varied-api@example.test");
    let current = await account(app, user.cookie);
    current.data.profile = {...current.data.profile,name:"Lou",onboardingComplete:true,level:"regulier",frequency:2,duration:45,
      goalMode:"progress",planWeeks:4,sessionPreference:"varied",referenceMinutes:45};
    current = await (await app.request("/api/account",{method:"PUT",cookie:user.cookie,body:{revision:current.revision,data:current.data}})).json();
    const createdResponse = await app.request("/api/plan",{method:"POST",cookie:user.cookie,body:{revision:current.revision,profile:current.data.profile}});
    assert.equal(createdResponse.status,200);
    const created = await createdResponse.json();
    const reloaded = await account(app,user.cookie);
    assert.equal(receivedPreference,"varied");
    assert.equal(reloaded.data.plan.id,created.data.plan.id);
    const cadence = reloaded.data.plan.weeks.flatMap(week=>week.sessions).find(session=>session.formatId==="cadence-fast");
    assert.ok(cadence);
    const block = cadence.segments.find(segment=>segment.role==="main").blocks.find(item=>item.repetitions>1);
    assert.equal(block.seconds,30);
    assert.equal(block.recoverySeconds,90);
    assert.equal(block.repetitions,6);
    assert.match(cadence.mainSummary,/6 × 30 s/);
  } finally { globalThis.fetch = previousFetch; }
});

test("the Gemini coach is reserved for Premium accounts", async () => {
  const app = harness({GEMINI_API_KEY:"AQ.Ab" + "a".repeat(45)});
  const user = await login(app, "free-coach@example.test");
  const response = await app.request("/api/coach/chat", {
    method:"POST", cookie:user.cookie, body:{question:"Allège ma prochaine séance", revision:0}
  });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /Premium/);
});

test("Premium chat changes only explicitly allowed future rides", () => {
  const first = {id:"future-1", kind:"ride", weekNumber:1, duration:60, title:"Endurance", short:"Endurance", focus:"Base",
    intensity:"Facile", desc:"Reste facile.", segments:[{role:"warmup", minutes:10, instruction:"Souple."},
      {role:"main", minutes:40, instruction:"Reste facile."}, {role:"cooldown", minutes:10, instruction:"Calme."}]};
  const second = {...structuredClone(first), id:"protected-2", title:"Séance protégée"};
  const data = {profile:{duration:90}, completed:[], schedule:{}, plan:{id:"plan-1", startDate:"2026-11-30", capMinutes:90,
    weeks:[{weekNumber:1, startDate:"2026-11-30", endDate:"2026-12-06", sessions:[first, second]}]}};
  const applied = applyCoachPlanChanges(data, [
    {id:"future-1", title:"Tempo contrôlé", focus:"Tempo", duration:120, intensity:"Effort 5/10", cue:"Respiration régulière."},
    {id:"protected-2", title:"Ne doit pas changer", duration:30}
  ], ["future-1"], new Date("2026-11-30T12:00:00Z"));
  const sessions = applied.data.plan.weeks[0].sessions;
  assert.equal(applied.modifiedCount, 1);
  assert.equal(sessions[0].title, "Tempo contrôlé");
  assert.equal(sessions[0].duration, 90);
  assert.equal(sessions[0].segments.find(segment => segment.role === "main").minutes, 70);
  assert.equal(sessions[1].title, "Séance protégée");
  assert.equal(applied.data.plan.generatedBy, "gemini");
});

test("authentication links allow 10 requests per email and 20 per IP each hour", async () => {
  const byEmail = harness({RATE_LIMIT_SECRET: "test-rate-limit-secret"});
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const response = await byEmail.request("/api/auth/link", {
      method: "POST",
      body: {email: "limited@example.test"},
      headers: {"CF-Connecting-IP": "192.0.2.10"}
    });
    assert.equal(response.status, 200, `email request ${attempt} should be accepted`);
  }
  assert.equal((await byEmail.request("/api/auth/link", {
    method: "POST",
    body: {email: "limited@example.test"},
    headers: {"CF-Connecting-IP": "192.0.2.10"}
  })).status, 429);

  const byIP = harness({RATE_LIMIT_SECRET: "test-rate-limit-secret"});
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const response = await byIP.request("/api/auth/link", {
      method: "POST",
      body: {email: `visitor-${attempt}@example.test`},
      headers: {"CF-Connecting-IP": "192.0.2.20"}
    });
    assert.equal(response.status, 200, `IP request ${attempt} should be accepted`);
  }
  assert.equal((await byIP.request("/api/auth/link", {
    method: "POST",
    body: {email: "visitor-21@example.test"},
    headers: {"CF-Connecting-IP": "192.0.2.20"}
  })).status, 429);
});

test("a Cloudflare preview receives a sign-in link for its own cookie scope", async () => {
  const DB = localDatabase();
  const env = {DB, LOCAL_PREVIEW: false, AUTH_MODE: "email", SITE_ORIGIN: "https://cadencio.eu",
    RESEND_API_KEY: "re_test", MAIL_FROM: "Cadencio <connexion@auth.cadencio.eu>", RATE_LIMIT_SECRET: "preview-test-secret"};
  const run = createHandler(() => null);
  const originalFetch = globalThis.fetch;
  let payload;
  globalThis.fetch = async (_url, options) => { payload = JSON.parse(options.body); return new Response("{}", {status: 200}); };
  try {
    const response = await run(new Request("https://preview-capteurs.velopulse-c21.pages.dev/api/auth/link", {
      method: "POST", headers: {Origin: "https://preview-capteurs.velopulse-c21.pages.dev", "Content-Type": "application/json"},
      body: JSON.stringify({email: "preview@example.test"})
    }), env);
    assert.equal(response.status, 200);
    assert.match(payload.text, /https:\/\/preview-capteurs\.velopulse-c21\.pages\.dev\/auth\/verification\?code=/);
    assert.doesNotMatch(payload.text, /https:\/\/cadencio\.eu\/auth\/verification/);
  } finally { globalThis.fetch = originalFetch; }
});

test("one-time authentication, account isolation, conflict detection and deletion", async () => {
  const app = harness();
  assert.equal((await app.request("/api/account")).status, 401);
  const alice = await login(app, "alice@example.test");
  const bob = await login(app, "bob@example.test");
  assert.equal((await app.request("/auth/verification", {method: "POST", body: "code=" + alice.code})).status, 400);
  let a = await account(app, alice.cookie);
  assert.notEqual(a.user.id, (await account(app, bob.cookie)).user.id);
  a.data.profile = {...a.data.profile, name: "Alice", onboardingComplete: true};
  const campaign = {source: "google", campaign: "recherche_velo"};
  const initial = {revision: a.revision, data: a.data, campaign};
  assert.equal((await app.request("/api/campaign/visit", {method: "POST", body: campaign})).status, 200);
  assert.equal((await app.request("/api/account", {method: "PUT", cookie: alice.cookie, body: initial, headers: {Origin: "https://example.test"}})).status, 403);
  assert.equal((await app.request("/api/account", {method: "PUT", cookie: alice.cookie, body: initial})).status, 200);
  assert.equal((await app.request("/api/account", {method: "PUT", cookie: alice.cookie, body: initial})).status, 409);
  assert.equal((await account(app, bob.cookie)).data.profile.name, "");
  const count = await app.DB.prepare("SELECT visits,onboardings FROM campaign_daily").first();
  assert.deepEqual({...count}, {visits: 1, onboardings: 1});
  const newDevice = await login(app, "alice@example.test");
  a = await account(app, newDevice.cookie);
  assert.equal(a.data.profile.name, "Alice");
  const planRequest = {revision: a.revision, profile: {goalMode: "target", targetType: "duration", targetValue: 180}};
  const created = await app.request("/api/plan", {method: "POST", cookie: alice.cookie, body: planRequest});
  assert.equal(created.status, 200);
  a = await created.json();
  assert.equal(a.data.plan.readiness.status, "unknown");
  assert.equal((await app.request("/api/plan", {method: "POST", cookie: alice.cookie, body: {...planRequest, revision: a.revision}})).status, 403);
  const revised = await app.request("/api/plan", {method: "PATCH", cookie: alice.cookie, body: {revision: a.revision, value: 30}});
  assert.equal(revised.status, 200);
  const updated = await revised.json();
  assert.equal(updated.data.plan.id, a.data.plan.id);
  assert.equal(updated.data.plan.readiness.status, "unknown");
  assert.equal((await app.request("/api/billing/checkout", {method: "POST", cookie: alice.cookie})).status, 503);
  assert.equal((await app.request("/api/account", {method: "DELETE", cookie: alice.cookie})).status, 200);
  assert.equal((await app.request("/api/account", {cookie: newDevice.cookie})).status, 401);
  assert.equal((await app.DB.prepare("SELECT COUNT(*) AS total FROM training_accounts").first()).total, 1);
});

test("a free account must finish its active cycle before starting another", async () => {
  const app = harness();
  const user = await login(app, "free-cycle@example.test");
  let current = await account(app, user.cookie);
  current.data.profile = {...current.data.profile, name:"Noa", onboardingComplete:true, frequency:2, duration:60};
  current = await (await app.request("/api/account", {method:"PUT", cookie:user.cookie,
    body:{revision:current.revision, data:current.data}})).json();
  current = await (await app.request("/api/plan", {method:"POST", cookie:user.cookie,
    body:{revision:current.revision, profile:current.data.profile}})).json();
  const blocked = await app.request("/api/plan", {method:"POST", cookie:user.cookie,
    body:{revision:current.revision, profile:current.data.profile}});
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /Termine ton cycle actuel/);
  const rides = current.data.plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride");
  current.data.completed = rides.map((session, index) => ({id:`done-${index}`, sessionId:session.id, title:session.title,
    duration:session.duration, distance:20, date:`2026-11-${String(Math.min(30, index + 1)).padStart(2, "0")}T12:00:00Z`, feeling:"confortable"}));
  current = await (await app.request("/api/account", {method:"PUT", cookie:user.cookie,
    body:{revision:current.revision, data:current.data}})).json();
  const replacement = await app.request("/api/plan", {method:"POST", cookie:user.cookie,
    body:{revision:current.revision, profile:current.data.profile}});
  assert.equal(replacement.status, 200);
  assert.equal((await replacement.json()).data.planArchives.length, 1);
});

test("editing the sporting profile recalculates future sessions without changing completed ones", async () => {
  const app = harness();
  const user = await login(app, "profile-plan@example.test");
  let current = await account(app, user.cookie);
  current.data.profile = {...current.data.profile, name:"Lina", onboardingComplete:true, level:"regulier", frequency:2, duration:90};
  current = await (await app.request("/api/account", {method:"PUT", cookie:user.cookie,
    body:{revision:current.revision, data:current.data}})).json();
  current = await (await app.request("/api/plan", {method:"POST", cookie:user.cookie,
    body:{revision:current.revision, profile:current.data.profile}})).json();
  const planId = current.data.plan.id;
  const rides = current.data.plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride");
  const completedSession = structuredClone(rides[0]);
  const futureSession = rides[1];
  current = await (await app.request("/api/calendar", {method:"PATCH", cookie:user.cookie,
    body:{revision:current.revision, sessionId:futureSession.id, date:current.data.plan.startDate}})).json();
  current.data.completed = [{id:"profile-done", sessionId:completedSession.id, title:completedSession.title,
    duration:90, distance:25, date:current.data.plan.startDate + "T12:00:00Z", feeling:"confortable"}];
  current.data.profile = {...current.data.profile, terrainPreference:"hilly", equipment:["power"],
    nutritionEnabled:true, sessionPreference:"technique", referenceMinutes:90};
  const updatedResponse = await app.request("/api/account", {method:"PUT", cookie:user.cookie,
    body:{revision:current.revision, data:current.data}});
  assert.equal(updatedResponse.status, 200);
  const updated = await updatedResponse.json();
  assert.equal(updated.data.plan.id, planId);
  const updatedRides = updated.data.plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride");
  assert.equal(updatedRides.find(session => session.id === completedSession.id).title, completedSession.title);
  const recalculated = updatedRides.find(session => session.id === futureSession.id);
  assert.ok(recalculated);
  assert.match(recalculated.desc, /puissance/i);
  assert.match(recalculated.nutritionNote, /Ravitaillement activé/i);
  assert.equal(updated.data.schedule[futureSession.id], current.data.plan.startDate);
  assert.ok(updated.data.plan.profileUpdatedAt);
  assert.equal(updated.data.plan.generatedBy, "structured");
});

test("opening an account upgrades an older repetitive active plan once and persists the richer instructions", async () => {
  const app=harness();
  const user=await login(app,"upgrade-program@example.test");
  let current=await account(app,user.cookie);
  current.data.profile={...current.data.profile,name:"Milo",onboardingComplete:true,level:"regulier",frequency:3,duration:45,sessionPreference:"varied",goalMode:"progress",planWeeks:4};
  current=await (await app.request("/api/account",{method:"PUT",cookie:user.cookie,body:{revision:current.revision,data:current.data}})).json();
  current=await (await app.request("/api/plan",{method:"POST",cookie:user.cookie,body:{revision:current.revision,profile:current.data.profile}})).json();
  const stale=structuredClone(current.data.plan);
  stale.engineVersion=3;
  for (const session of stale.weeks[0].sessions.filter(item=>item.kind==="ride")) {
    session.title="Sortie à intensité 4/10";
    session.intensity="Effort 4/10";
  }
  await app.DB.prepare("UPDATE training_accounts SET active_plan=?,revision=revision+1 WHERE user_id=?").bind(JSON.stringify(stale),current.user.id).run();
  const before=await app.DB.prepare("SELECT revision FROM training_accounts WHERE user_id=?").bind(current.user.id).first();
  const upgraded=await account(app,user.cookie);
  assert.equal(upgraded.data.plan.engineVersion,4);
  assert.equal(upgraded.revision,before.revision+1);
  const rides=upgraded.data.plan.weeks[0].sessions.filter(session=>session.kind==="ride");
  assert.equal(new Set(rides.map(session=>session.formatId)).size,rides.length);
  assert.ok(rides.some(session=>session.intensity==="Facile · 3/10"));
  assert.ok(rides.some(session=>session.intensity!=="Effort 4/10"));
  assert.match(rides[0].segments.find(segment=>segment.role==="main").instruction,/souffle|capteur|braquet/i);
  const stored=JSON.parse((await app.DB.prepare("SELECT active_plan FROM training_accounts WHERE user_id=?").bind(current.user.id).first()).active_plan);
  assert.equal(stored.engineVersion,4);
});

test("Stripe sandbox only unlocks a verified subscription for the right account", async () => {
  const secret = "whsec_local_test";
  const app = harness({BILLING_MODE: "test", STRIPE_SECRET_KEY: "sk_test_development", STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_PRICE_ID: "price_123", SITE_ORIGIN: "https://cadencio.example.test"});
  const user = await login(app, "test@example.test");
  const owner = await account(app, user.cookie);
  assert.equal(owner.billingMode, "test");
  assert.equal(owner.data.premium, false);
  const type = "customer.subscription.updated";
  const body = JSON.stringify({type, livemode: false, data: {object: {id: "sub_Sandbox"}}});
  const stamp = Math.floor(Date.now() / 1000);
  const sign = value => "t=" + stamp + ",v1=" + createHmac("sha256", secret).update(stamp + "." + value).digest("hex");
  const previousFetch = globalThis.fetch;
  let status = "active";
  let numberOfCheckouts = 0;
  globalThis.fetch = async (url, options) => {
    if (url === "https://api.stripe.com/v1/checkout/sessions") {
      numberOfCheckouts += 1;
      assert.match(options.headers["Idempotency-Key"], /^cadencio-/);
      assert.ok(Number(options.body.get("expires_at")) > stamp);
      return Response.json({url: "https://checkout.stripe.com/c/pay/cs_test_sandbox"});
    }
    assert.equal(url, "https://api.stripe.com/v1/subscriptions/sub_Sandbox");
    return Response.json({status, livemode: false, customer: "cus_Sandbox", metadata: {cadencio_user: owner.user.id, cadencio_app: "v14"},
      items: {data: [{price: {id: "price_123"}}]}});
  };
  try {
    const checkout = () => app.request("/api/billing/checkout", {method: "POST", cookie: user.cookie});
    const first = await checkout();
    const second = await checkout();
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(await first.json(), await second.json());
    assert.equal(numberOfCheckouts, 1);
    const wrong = await app.request("/api/stripe/webhook", {method: "POST", body, headers: {"Stripe-Signature": sign("other")}});
    assert.equal(wrong.status, 400);
    const webhook = () => app.request("/api/stripe/webhook", {method: "POST", body, headers: {"Stripe-Signature": sign(body)}});
    assert.equal((await webhook()).status, 200);
    assert.equal((await webhook()).status, 200);
    assert.equal((await account(app, user.cookie)).data.premium, true);
    status = "canceled";
    assert.equal((await webhook()).status, 200);
    assert.equal((await account(app, user.cookie)).data.premium, false);
  } finally { globalThis.fetch = previousFetch; }
});

test("free calendar edits persist per account and reject stale revisions and unknown sessions", async () => {
  const app = harness({PREMIUM_PREVIEW: "1"});
  const user = await login(app, "planning@example.test");
  const other = await login(app, "other-planning@example.test");
  let data = await account(app, user.cookie);
  assert.equal(data.premiumPreview, false);
  assert.equal(data.previewAvailable, true);
  assert.equal(data.billingMode, "off");
  data.data.profile = {...data.data.profile, name: "Planification", onboardingComplete: true};
  let result = await app.request("/api/account", {method: "PUT", cookie: user.cookie, body: {revision: data.revision, data: data.data}});
  assert.equal(result.status, 200);
  data = await result.json();
  result = await app.request("/api/plan", {method: "POST", cookie: user.cookie, body: {revision: data.revision, profile: {generalGoal: "technique"}}});
  assert.equal(result.status, 200);
  data = await result.json();
  const sessionId = data.data.plan.weeks[0].sessions[0].id;
  const date = data.data.plan.startDate;
  const edit = {revision: data.revision, sessionId, date};
  const update = body => app.request("/api/calendar", {method: "PATCH", cookie: user.cookie, body});
  assert.equal((await update({...edit, date: "2099-01-01"})).status, 422);
  assert.equal((await update(edit)).status, 200);
  assert.equal((await update(edit)).status, 409);
  assert.equal((await account(app, user.cookie)).data.schedule[sessionId], date);
  assert.deepEqual((await account(app, other.cookie)).data.schedule, {});
  data = await account(app, user.cookie);
  const direct = await app.request("/api/account", {method: "PUT", cookie: user.cookie,
    body: {revision: data.revision, data: {...data.data, schedule: {}}}});
  assert.equal(direct.status, 200);
  assert.equal((await account(app, user.cookie)).data.schedule[sessionId], date);
  data = await account(app, user.cookie);
  assert.equal((await update({revision: data.revision, sessionId, date: null})).status, 200);
  const free = harness();
  const signedIn = await login(free, "free-planning@example.test");
  assert.equal((await free.request("/api/calendar", {method: "PATCH", cookie: signedIn.cookie, body: {revision: 0, sessionId, date}})).status, 404);
});

test("magic links create or reopen the same account and remove legacy password hashes", async () => {
  const app=harness({PREMIUM_PREVIEW:"1"});
  const email="carnet@example.test";
  const mail=async extra=>{
    const res=await app.request("/api/auth/link",{method:"POST",body:{email,...extra}});
    assert.equal(res.status,200);
    return new URL((await res.json()).localLink).searchParams.get("code");
  };
  const verify=code=>app.request("/auth/verification",{method:"POST",body:new URLSearchParams({code}).toString(),includeOrigin:false});
  let code=await mail({purpose:"register",password:"Ancien mot de passe ignoré"});
  await app.DB.prepare("UPDATE login_links SET purpose='register',pending_password='legacy-pbkdf2-value'").run();
  const page=await app.request("/auth/verification?code="+code);
  assert.equal(page.status,200);
  assert.doesNotMatch(await page.text(),/type="password"|mot de passe/i);
  let res=await verify(code);
  assert.equal(res.status,303);
  let cookie=res.headers.get("set-cookie").split(";")[0];
  let a=await account(app,cookie);
  const id=a.user.id;
  assert.equal(a.data.premium,false);
  assert.equal(a.previewAvailable,true);
  assert.equal((await app.DB.prepare("SELECT password_hash FROM users WHERE id=?").bind(id).first()).password_hash,null);
  a.data.profile={...a.data.profile,name:"Lou",onboardingComplete:true};
  assert.equal((await app.request("/api/account",{method:"PUT",cookie,body:{data:a.data,revision:a.revision}})).status,200);
  assert.equal((await (await app.request("/api/preview",{method:"POST",cookie,body:{enabled:true}})).json()).premiumPreview,true);
  assert.equal((await (await app.request("/api/preview",{method:"POST",cookie,body:{enabled:false}})).json()).data.premium,false);
  await app.request("/api/preview",{method:"POST",cookie,body:{enabled:true}});
  await app.request("/api/auth/logout",{method:"POST",cookie});
  assert.equal((await app.request("/api/account",{cookie})).status,401);
  assert.equal((await app.request("/api/auth/password",{method:"POST",body:{email,password:"ancien"}})).status,410);
  await app.DB.prepare("UPDATE users SET password_hash='legacy-pbkdf2-value' WHERE id=?").bind(id).run();
  code=await mail({purpose:"reset",password:"encore ignoré"});
  assert.equal((await app.DB.prepare("SELECT password_hash FROM users WHERE id=?").bind(id).first()).password_hash,null);
  res=await verify(code);
  cookie=res.headers.get("set-cookie").split(";")[0];
  a=await account(app,cookie);
  assert.equal(a.data.premium,false);assert.equal(a.user.id,id);assert.equal(a.data.profile.name,"Lou");
  assert.equal((await verify(code)).status,400);
  await app.DB.prepare("INSERT INTO subscriptions(id,user_id,customer_id,livemode,status,synced_at) VALUES (?,?,?,1,'active',1)").bind("sub_real_fixture",id,"cust_fixture").run();
  code=await mail();
  res=await verify(code);
  a=await account(app,res.headers.get("set-cookie").split(";")[0]);
  assert.equal(a.data.premium,true);assert.equal(a.previewAvailable,false);assert.equal(a.premiumPreview,false);
});

test("the protected administrator export contains account data without passwords or private notes", async () => {
  const secret = "administration-export-secret-long-123456789";
  const app = harness({ADMIN_EXPORT_SECRET: secret, PUBLIC_ADSENSE_ENABLED: "1",
    PUBLIC_ADSENSE_CLIENT: "ca-pub-1234567890123456", PUBLIC_ADSENSE_SLOT: "9876543210"});
  const user = await login(app, "export@example.test");
  let data = await account(app, user.cookie);
  assert.deepEqual(data.adsense, {client:"ca-pub-1234567890123456", slot:"9876543210"});
  data.data.profile = {...data.data.profile, name:"Élodie", discipline:"gravel", level:"regulier", onboardingComplete:true};
  data.data.completed = [{id:"private-ride", title:"Sortie personnelle", date:"2026-11-20T12:00:00Z",
    duration:60, distance:20, feeling:"confortable", notes:"Note privée à exclure"}];
  const update = await app.request("/api/account", {method:"PUT", cookie:user.cookie,
    body:{revision:data.revision, data:data.data}});
  assert.equal(update.status, 200);
  assert.equal((await app.request("/api/admin/users.csv")).status, 401);
  const exportFile = await app.request("/api/admin/users.csv", {headers:{Authorization:"Bearer " + secret}});
  assert.equal(exportFile.status, 200);
  assert.match(exportFile.headers.get("content-disposition"), /cadencio-utilisateurs-/);
  const csv = await exportFile.text();
  assert.match(csv, /export@example\.test/);
  assert.match(csv, /Élodie/);
  assert.match(csv, /gravel/);
  assert.doesNotMatch(csv, /Note privée/);
  assert.doesNotMatch(csv, /pbkdf2|password|token/i);
  const ads = await app.request("/ads.txt");
  assert.equal(ads.status, 200);
  assert.equal(await ads.text(), "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n");
});

test("session states, activity links, calendar moves and a reviewed availability update preserve history",async()=>{
  const app=harness();
  const {cookie}=await login(app,"cycle@example.test");
  let a=await account(app,cookie);
  const send=async(path,method,input)=>app.request(path,{cookie,method,body:{revision:a.revision,...input}});
  a.data.profile={...a.data.profile,name:"Lou",onboardingComplete:true,frequency:2,duration:45};
  a=await (await send("/api/account","PUT",{data:a.data})).json();
  a=await (await send("/api/plan","POST",{profile:a.data.profile})).json();
  const plan=a.data.plan, ride=plan.weeks[0].sessions[0], other=plan.weeks[0].sessions[1];
  a=await (await send("/api/calendar","PATCH",{sessionId:ride.id,date:plan.startDate})).json();
  const tomorrow=new Date(Date.parse(plan.startDate)+86400000).toISOString().slice(0,10);
  a=await (await send("/api/calendar","PATCH",{sessionId:ride.id,date:tomorrow})).json();
  assert.ok(a.data.plan.moved.includes(ride.id));
  a=await (await send("/api/plan/session","PATCH",{sessionId:other.id,missed:true})).json();
  assert.ok(a.data.plan.missed.includes(other.id));
  a.data.completed=[{id:"my-ride",sessionId:other.id,title:"Boucle",duration:45,distance:15,date:plan.startDate+"T12:00:00Z",notes:"Vent"}];
  a=await (await send("/api/account","PUT",{data:a.data})).json();
  assert.equal(a.data.completed[0].averageSpeed,20);assert.ok(!a.data.plan.missed.includes(other.id));
  const backup=structuredClone(a.data);
  const change={duration:60,frequency:3};
  const diff=await (await send("/api/plan/availability","POST",change)).json();
  assert.ok(diff.after>diff.before);
  assert.deepEqual((await account(app,cookie)).data.planArchives,[]);
  a=await (await send("/api/plan/availability","PATCH",change)).json();
  assert.equal(a.data.plan.id,plan.id);assert.equal(a.data.planArchives.length,1);
  assert.equal(a.data.schedule[ride.id],tomorrow);assert.equal(a.data.completed[0].sessionId,other.id);
  assert.equal(a.data.profile.frequency,3);
  a=await (await send("/api/account?restaurer=1","PUT",{data:backup})).json();
  assert.equal(a.data.profile.frequency,2);assert.equal(a.data.planArchives.length,0);
  assert.equal(a.data.plan.weeks[0].sessions.length,plan.weeks[0].sessions.length);
  assert.deepEqual(a.data.schedule,backup.schedule);
  a.data.completed=[{...a.data.completed[0],sessionId:null}];
  a=await (await send("/api/account","PUT",{data:a.data})).json();
  assert.equal(a.data.completed[0].sessionId,null);
});

test("Strava consent, isolated read, deduplication and revocation use provider responses",async()=>{
  const app=harness({SITE_ORIGIN:"https://example.test",STRAVA_CLIENT_ID:"123",STRAVA_CLIENT_SECRET:"example-secret",STRAVA_TOKEN_KEY:btoa("x".repeat(32))});
  const {cookie}=await login(app,"strava@example.test");
  const second=await login(app,"other-strava@example.test");
  const before=await account(app,cookie);
  const action=(name,session=cookie)=>app.request("/api/strava/"+name,{method:name==="status"?"GET":"POST",cookie:session});
  const mock=globalThis.fetch;
  const fixture={id:12345,name:"Sortie extérieure",start_date:new Date().toISOString(),distance:20000,moving_time:3700,sport_type:"Ride"};
  let revoked=false;
  globalThis.fetch=async (url,options)=>{
    if(String(url).endsWith("/oauth/token")) return Response.json({access_token:"access-fiction",refresh_token:"refresh-fiction",expires_at:Math.floor(Date.now()/1000)+3600,athlete:{id:4321}});
    if(String(url).includes("/athlete/activities")) {assert.equal(options.headers.Authorization,"Bearer access-fiction");return Response.json([fixture,fixture,{...fixture,id:99,sport_type:"Run"}]);}
    if(String(url).endsWith("/oauth/revoke")) {revoked=true;return new Response(null,{status:200});}
    throw new Error("unexpected URL");
  };
  try {
    assert.equal((await (await action("status")).json()).connected,false);
    const start=new URL((await (await action("connect")).json()).url);
    assert.equal(start.searchParams.get("scope"),"activity:read");
    const cb="/auth/strava?code=mock&scope=activity:read&state="+start.searchParams.get("state");
    assert.match((await app.request(cb,{cookie:second.cookie})).headers.get("Location"),/failed/);
    assert.match((await app.request(cb,{cookie})).headers.get("Location"),/connected/);
    assert.match((await app.request(cb,{cookie})).headers.get("Location"),/failed/);
    const read=await (await action("view")).json();
    assert.equal(read.activities.length,1);assert.equal(read.activities[0].distanceKm,20);
    assert.equal((await (await action("status")).json()).lastView,read.lastView);
    assert.equal((await action("view",second.cookie)).status,409);
    assert.deepEqual((await account(app,cookie)).data,before.data);
    const encrypted=await app.DB.prepare("SELECT tokens FROM strava_connections").first();
    assert.equal(encrypted.tokens.includes("fiction"),false);
    const manual=a=>app.request("/api/account",{method:"PUT",cookie,body:{revision:before.revision,data:{...before.data,completed:[a]}}});
    const withoutDistance=await (await manual({id:"indoor",title:"Home trainer",duration:40,date:new Date().toISOString(),distance:null})).json();
    assert.equal(withoutDistance.data.completed[0].averageSpeed,null);
    assert.equal((await action("disconnect")).status,200);assert.equal(revoked,true);
    assert.equal((await (await action("status")).json()).connected,false);
  } finally {globalThis.fetch=mock;}
});
