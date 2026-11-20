const MODEL = "gemini-3.1-flash-lite";

const corsHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}

function boundedNumber(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function onRequestPost({ request, env }) {
  if (!env.GEMINI_API_KEY) {
    return json({ error: "La clé Gemini n'est pas configurée sur le service cloud." }, 503);
  }

  const origin = request.headers.get("Origin");
  const requestUrl = new URL(request.url);
  if (origin && new URL(origin).origin !== requestUrl.origin) {
    return json({ error: "Origine de la demande refusée." }, 403);
  }

  let raw;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Les paramètres du programme sont invalides." }, 400);
  }

  const disciplineMap = {
    route: "vélo de route", vtt: "VTT", gravel: "gravel",
    urbain: "vélo urbain", polyvalent: "pratique polyvalente"
  };
  const levelMap = {
    debutant: "débutant", occasionnel: "occasionnel",
    regulier: "régulier", tres_regulier: "très régulier"
  };
  const frequency = Math.round(boundedNumber(raw.frequency, 3, 1, 7));
  const planWeeks = Math.round(boundedNumber(raw.planWeeks, 8, 2, 16));
  const duration = Math.round(boundedNumber(raw.duration, 60, 30, 210));
  const discipline = disciplineMap[raw.discipline] || disciplineMap.route;
  const level = levelMap[raw.level] || levelMap.occasionnel;
  const goalMode = raw.goalMode === "target" ? "target" : "progress";
  const generalGoal = String(raw.generalGoal || "endurance").slice(0, 80);
  const targetType = String(raw.targetType || "other").slice(0, 40);
  const targetDescription = String(raw.targetDescription || "").slice(0, 140);
  const timelineMode = raw.timelineMode === "date" ? "date" : "weeks";
  const deadlineDate = String(raw.deadlineDate || "").slice(0, 20);
  const availability = ["week", "weekend", "flex"].includes(raw.availability) ? raw.availability : "flex";

  if (goalMode === "target" && !targetDescription.trim()) {
    return json({ error: "Décris l'objectif avant de demander un programme." }, 400);
  }

  const slots = Math.min(frequency, 4);
  const recoverySlots = frequency - slots;
  const input = {
    discipline, level, goalMode, generalGoal, targetType, targetDescription,
    timelineMode, deadlineDate, planWeeks, frequency, duration, availability,
    recentFeelings: Array.isArray(raw.recentFeelings) ? raw.recentFeelings.slice(0, 6) : []
  };

  const prompt = `Tu es un assistant pédagogique qui propose des programmes généraux de cyclisme adaptés à une personne.
Réponds uniquement par un objet JSON valide, sans markdown ni commentaire, avec la structure exacte :
{"title":"string","summary":"string","weeks":[{"weekNumber":1,"focus":"string","sessions":[{"day":"À placer librement","kind":"ride ou recovery","title":"string","short":"string","desc":"string","duration":60,"intensity":"Repos, Très facile, Facile ou Facile à modérée","goalNote":"string","segments":[{"name":"string","minutes":10,"instruction":"string"}]}]}]}

PARAMÈTRES : ${JSON.stringify(input)}

RÈGLES OBLIGATOIRES :
- Retourne exactement ${planWeeks} semaines et exactement ${frequency} créneaux par semaine.
- Chaque créneau doit avoir day = "À placer librement" ; ne donne aucun jour précis.
- Au maximum ${slots} créneaux vélo (kind="ride") par semaine ; les ${recoverySlots} autres doivent être recovery, durée 0 et segments [].
- Les séances vélo doivent rester faciles ou faciles à modérées, sans sprint, test maximal, effort épuisant, course contre la montre ou consigne de forcer.
- Progression douce, pas d'augmentation brutale ; prévois de la récupération et une semaine allégée ou stable si c'est pertinent.
- Ne recommande jamais de rouler malgré une douleur, un malaise, une fatigue inhabituelle ou une météo dangereuse. Il est acceptable de remplacer une sortie par du repos.
- La durée habituelle est une préférence, pas une obligation. Aucune sortie ne dépasse 180 minutes ; pour un profil débutant ou occasionnel, reste prudent.
- Ne donne aucun conseil de perte de poids, restriction alimentaire ou dépense calorique.
- Si l'objectif est trop ambitieux pour la durée, signale-le gentiment et propose un objectif intermédiaire.
- Pour chaque séance vélo, fournis 2 à 4 segments simples dont les minutes correspondent environ à la durée totale. Pour les créneaux de repos, segments doit être [].
- Les textes sont en français simple, chaleureux, sans culpabiliser. Ne prétends pas remplacer un entraîneur ou un professionnel de santé.
- N'inclus aucun nom, e-mail, genre ou donnée personnelle dans le résultat.`;

  try {
    const aiResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.55, maxOutputTokens: 16384 }
      })
    });
    const payload = await aiResponse.json();
    if (!aiResponse.ok) {
      const providerMessage = payload?.error?.message || "Le service Gemini n'a pas répondu correctement.";
      return json({ error: providerMessage }, aiResponse.status === 429 ? 429 : 502);
    }
    const text = payload?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
    if (!text) return json({ error: "Gemini n'a pas fourni de programme exploitable." }, 502);
    const plan = JSON.parse(text);
    if (!plan || !Array.isArray(plan.weeks) || plan.weeks.length < planWeeks) {
      return json({ error: "Le programme généré est incomplet. Réessaie avec des paramètres plus simples." }, 502);
    }
    return json({ plan });
  } catch (error) {
    return json({ error: "Impossible de joindre le service IA. Réessaie plus tard." }, 502);
  }
}
