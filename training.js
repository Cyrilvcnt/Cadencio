function clamp(value, minimum, maximum) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return minimum;
  }

  return Math.min(maximum, Math.max(minimum, number));
}

function roundToFive(value) {
  return Math.max(0, Math.round(Number(value || 0) / 5) * 5);
}

function floorToFive(value) {
  return Math.max(0, Math.floor(Number(value || 0) / 5) * 5);
}

export function getObjectiveTitle(profile) {
  if (profile.goalMode === "target") {
    return profile.targetDescription || targetLabel(profile.targetType, profile.targetValue);
  }

  const titles = {
    general: "Progresser de façon générale",
    maintien: "Me maintenir en forme",
    endurance: "Développer mon endurance",
    regularite: "Rouler plus régulièrement",
    technique: "Améliorer mon aisance à vélo",
    "longues-sorties": "Être plus à l'aise sur les sorties longues"
  };

  return titles[profile.generalGoal || profile.goal] || titles.general;
}

function getMaximumRideDuration(level) {
  const limits = {
    debutant: 60,
    occasionnel: 90,
    regulier: 150,
    tres_regulier: 180
  };

  return limits[level] || 90;
}

function sessionType(focus, week, index, preference = "varied", progression = "balanced") {
  if (preference === "technique" && index === 1) return 1;
  if (preference === "endurance" && index !== 1) return 0;
  if (preference === "short" && index === 1 && week > 1) return 2;
  if (progression === "dynamic" && index === 1 && week > 1) return 2;
  if (progression === "progressive" && index === 1 && week < 5) return week % 2 ? 0 : 1;
  const patterns = {
    regularity: [0, 3, 1, 3],
    technique: [1, 0, 1, 3],
    endurance: [0, week > 2 && week % 2 === 1 ? 2 : 1, 3, 0],
    balanced: [0, 1 + (week % 2), 3, 0]
  };
  return patterns[focus][index];
}

function terrainCue(profile) {
  return ({
    flat: "Choisis si possible un parcours plat pour garder un effort régulier.",
    rolling: "Sur les bosses, allège le braquet et laisse la vitesse varier sans dépasser le ressenti demandé.",
    hilly: "Dans les montées, privilégie un braquet souple et baisse l’allure avant que la respiration ne s’emballe.",
    mixed: "Choisis un parcours connu et adapte l’allure aux variations du terrain."
  })[profile.terrainPreference || "mixed"];
}

function equipmentCue(profile) {
  const labels = {
    cadence: "Ton capteur de cadence peut servir de repère, mais la fluidité et le souffle restent prioritaires.",
    "heart-rate": "Utilise ton cardio uniquement comme repère complémentaire : les sensations et le test de la parole priment.",
    power: "La puissance peut servir de repère complémentaire, sans chercher à tenir une valeur si le ressenti se dégrade.",
    "home-trainer": "Sur home trainer, règle la résistance pour retrouver le même niveau d’effort perçu."
  };
  const equipment = Array.isArray(profile.equipment) ? profile.equipment : profile.equipment && profile.equipment !== "none" ? [profile.equipment] : [];
  return equipment.length ? equipment.map(item => labels[item]).filter(Boolean).join(" ")
    : "Aucun capteur n’est nécessaire : suis l’échelle d’effort et le test de la parole.";
}

function nutritionCue(profile, minutes) {
  if (!profile.nutritionEnabled || minutes < 75) return "";
  return "Ravitaillement activé : pars avec de l’eau et un encas que tu tolères déjà, puis bois régulièrement sans attendre d’avoir très soif.";
}

function buildBasePlan(profile, capacity) {
  const weekCount = capacity.weeks;
  const weeklySlots = clamp(profile.frequency, 1, 7);
  const rideSlots = Math.min(weeklySlots, 4);
  const recoverySlots = weeklySlots - rideSlots;
  const requestedDuration = clamp(profile.duration, 30, 210);
  const maximumDuration = getMaximumRideDuration(profile.level);
  const baseDuration = capacity.startMinutes;
  const planId = `cadencio-${crypto.randomUUID()}`;
  const weeks = [];

  // Les séances restent sans jour imposé : chacun les place selon ses disponibilités.
  for (let weekNumber = 1; weekNumber <= weekCount; weekNumber += 1) {
    const progression = Math.floor((weekNumber - 1) / capacity.stepWeeks) * 5;
    const plannedDuration = roundToFive(Math.min(capacity.capMinutes, baseDuration + progression));
    const lighterWeek = weekNumber > 1 && weekNumber % 4 === 0;
    const remainingDays = capacity.days - (weekNumber - 1) * 7;
    const currentDuration = lighterWeek || remainingDays <= 4
      ? Math.max(30, floorToFive(plannedDuration * 0.85))
      : plannedDuration;
    const sessions = [];
    const slotsInWeek = Math.min(weeklySlots, remainingDays);

    for (let index = 0; index < slotsInWeek; index += 1) {
      const day = "À placer librement";
      const sessionId = `${planId}-w${weekNumber}-s${index + 1}`;
      if (index >= rideSlots) {
        sessions.push({
          id: sessionId,
          planId,
          weekNumber,
          day,
          kind: "recovery",
          title: "Repos et récupération",
          short: "Laisser le temps au corps de récupérer",
          focus: "Récupération",
          duration: 0,
          intensity: "Repos",
          desc: "Aucune sortie vélo n'est prévue sur ce créneau. Une journée plus calme fait partie de l'équilibre du programme.",
          goalNote: "Privilégie le repos et reprends uniquement lorsque tu te sens bien.",
          segments: []
        });
        continue;
      }

      const rideTypes = [
        {
          title: "Endurance régulière",
          short: "Construire une base confortable",
          focus: "Tenir une allure facile et stable",
          description: "Une sortie régulière sur un parcours simple, avec une intensité facile à contrôler.",
          mainName: "Endurance facile",
          mainInstruction: "Cible : 3/10 sur l'échelle d'effort. Tu dois pouvoir parler en phrases complètes sans être essoufflé. Garde une allure stable ; ralentis dès que parler devient difficile."
        },
        {
          title: "Coordination du pédalage",
          short: "Travailler la fluidité du geste",
          focus: "Pédaler de façon souple et relâchée",
          description: "Une séance technique sur un terrain facile, pour améliorer la fluidité sans chercher la vitesse.",
          mainName: "Pédalage fluide",
          mainInstruction: "Cible : 4/10. Garde les épaules relâchées, les mains souples et un pédalage rond. La respiration reste maîtrisée ; aucune accélération maximale."
        },
        {
          title: "Variations contrôlées",
          short: "Apprendre à changer de rythme",
          focus: "Passer d'une allure régulière à une allure facile",
          description: "Des changements de rythme courts et contrôlés, avec une récupération facile entre chaque passage.",
          mainName: "Alternances d'allure",
          mainInstruction: "Pendant les passages dynamiques, vise 5/10 : effort soutenu mais contrôlé, sans sprint. Pendant les récupérations, redescends à 2/10 jusqu'à retrouver une respiration confortable."
        },
        {
          title: "Sortie souple",
          short: "Rouler librement sans pression",
          focus: "Conserver de bonnes sensations",
          description: "Une sortie libre sur un parcours connu et adapté aux conditions du jour.",
          mainName: "Allure libre facile",
          mainInstruction: "Cible : 2 à 3/10. Choisis un braquet facile, respire calmement et garde la possibilité de parler en phrases complètes. Aucun objectif de vitesse."
        }
      ];

      const rideTypeIndex = sessionType(capacity.focus, weekNumber, index, profile.sessionPreference, profile.intensityPreference);
      const rideType = rideTypes[rideTypeIndex];
      const rideDuration = Math.max(30, roundToFive(currentDuration - (index === 0 ? 0 : 5)));
      const warmup = rideDuration >= 60 ? 15 : 10;
      const cooldown = 10;
      const mainPart = Math.max(10, rideDuration - warmup - cooldown);
      const warmupBlocks = [
        { minutes: 5, title: "5 min très faciles · effort 2/10", detail: "Pédale sans forcer. Respiration calme et conversation facile." },
        { minutes: warmup - 5, title: `${warmup - 5} min faciles · effort 3/10`, detail: "Augmente très progressivement le rythme, sans accélération brusque." }
      ];
      let blocks = [];

      if (rideTypeIndex === 1) {
        const rounds = Math.floor(mainPart / 5);
        for (let round = 0; round < rounds; round += 1) {
          blocks.push({
            minutes: 2,
            title: `Répétition ${round + 1}/${rounds} · 2 min de pédalage fluide`,
            detail: "Cible : 4/10. Augmente légèrement la fréquence de pédalage sans pousser un gros braquet. Les mouvements restent souples."
          });
          blocks.push({
            minutes: 3,
            title: "3 min de récupération facile",
            detail: "Cible : 2/10. Ralentis, relâche les épaules et attends de retrouver une respiration confortable."
          });
        }
      } else if (rideTypeIndex === 2) {
        const rounds = Math.floor(mainPart / 5);
        for (let round = 0; round < rounds; round += 1) {
          blocks.push({
            minutes: 3,
            title: `Répétition ${round + 1}/${rounds} · 3 min à allure soutenue contrôlée`,
            detail: "Cible : 5/10. Tu respires plus fort, mais tu gardes le contrôle et peux encore prononcer une courte phrase. Ne sprinte pas."
          });
          blocks.push({
            minutes: 2,
            title: "2 min de récupération facile",
            detail: "Cible : 2/10. Pédale très tranquillement jusqu'à retrouver une respiration plus calme."
          });
        }
      } else {
        blocks = [{
          minutes: mainPart,
          title: `${mainPart} min en continu · ${rideTypeIndex === 0 ? "effort 3/10" : "effort 2 à 3/10"}`,
          detail: rideType.mainInstruction
        }];
      }

      sessions.push({
        id: sessionId,
        planId,
        weekNumber,
        day,
        kind: "ride",
        title: rideType.title,
        short: rideType.short,
        focus: rideType.focus,
        duration: rideDuration,
        intensity: rideTypeIndex === 2 ? "Contrôlée · 5/10 max" : rideTypeIndex === 1 ? "Technique · 4/10" : "Facile · 2 à 3/10",
        desc: `${rideType.description} ${terrainCue(profile)} ${equipmentCue(profile)} ${nutritionCue(profile, rideDuration)}`.trim(),
        nutritionNote: nutritionCue(profile, rideDuration),
        goalNote: lighterWeek
          ? "Semaine allégée : garde des sensations faciles et n'essaie pas de compenser les séances raccourcies."
          : `Semaine ${weekNumber} : garde une marge de confort et adapte la sortie à ton énergie du jour.`,
        segments: [
          {
            role: "warmup",
            name: "Échauffement",
            minutes: warmup,
            instruction: "Suis les deux étapes ci-dessous dans l'ordre. Tu dois te sentir progressivement prêt, jamais essoufflé.",
            blocks: warmupBlocks
          },
          {
            role: "main",
            name: rideType.mainName,
            minutes: mainPart,
            instruction: rideType.mainInstruction,
            blocks
          },
          {
            role: "cooldown",
            name: "Retour au calme",
            minutes: cooldown,
            instruction: "Cible : 1 à 2/10. Pédale de plus en plus facilement pendant toute la durée indiquée. Termine en pouvant parler normalement."
          }
        ]
      });
    }

    const focus = weekNumber === 1
      ? "Prendre ses repères et installer un rythme confortable."
      : lighterWeek
        ? "Semaine plus légère : conserver les habitudes et laisser de la place à la récupération."
        : weekNumber === weekCount
          ? "Consolider les habitudes et terminer le cycle sans chercher à en faire plus."
          : "Faire évoluer la durée progressivement, sans augmenter toutes les séances à la fois.";

    weeks.push({ weekNumber, focus, sessions });
  }

  let summary = `${weekCount} semaines, avec jusqu'à ${rideSlots} sortie${rideSlots > 1 ? "s" : ""} vélo par semaine. Les séances restent flexibles et détaillées étape par étape.`;
  if (recoverySlots > 0) {
    summary += ` ${recoverySlots} créneau${recoverySlots > 1 ? "x" : ""} supplémentaire${recoverySlots > 1 ? "s" : ""} ${recoverySlots > 1 ? "sont réservés" : "est réservé"} à la récupération.`;
  }
  if (requestedDuration > maximumDuration) {
    summary += " La durée des séances tient compte de ton expérience.";
  }
  summary += ` Le terrain ${profile.terrainPreference === "hilly" ? "montagneux" : profile.terrainPreference === "rolling" ? "vallonné" : profile.terrainPreference === "flat" ? "plat" : "varié"}, ton volume actuel et ta préférence de séances modulent les consignes.`;

  return {
    id: planId,
    planId,
    createdAt: new Date().toISOString(),
    title: getObjectiveTitle(profile),
    summary,
    weeks,
    engineVersion: 2,
    generatedBy: "structured"
  };
}

const DAY = 86_400_000;
const SPEED_TERRAINS = new Set(["flat", "rolling", "hilly", "indoor"]);

const parisFormatter = new Intl.DateTimeFormat("fr-CA", {timeZone:"Europe/Paris",year:"numeric",month:"2-digit",day:"2-digit"});

export function parisDate(now = new Date()) {
  const parts = parisFormatter.formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dayNumber(date) {
  return Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) / DAY;
}

function addDays(date, days) {
  return new Date((dayNumber(date) + days) * DAY).toISOString().slice(0, 10);
}

function activityDay(item) {
  const date = new Date(item.date);
  return Number.isFinite(date.getTime()) ? parisDate(date) : "";
}

function numberLabel(value) {
  return Number(value).toLocaleString("fr-FR", {maximumFractionDigits: 1});
}

export function targetLabel(type, value) {
  if (type === "duration" && value) return `Rouler ${numberLabel(value)} min en une sortie`;
  if (type === "regularity" && value) return `Rouler ${numberLabel(value)} fois par semaine`;
  if ((type === "distance" || type === "event") && value) return `Préparer une sortie de ${numberLabel(value)} km`;
  return type === "event" ? "Préparer mon événement" : "Préparer mon objectif";
}

function validRide(item) {
  return item.duration >= 20 && item.distance > 0 && item.distance * 60 / item.duration <= 65;
}

function recentRides(activities, today, discipline) {
  const start = addDays(today, -90);
  return activities.filter(item => {
    const date = activityDay(item);
    return date >= start && date <= today && (!item.discipline || item.discipline === discipline) && validRide(item);
  });
}

function weightedSpeed(rides) {
  const minutes = rides.reduce((total, item) => total + Number(item.duration), 0);
  return minutes ? rides.reduce((total, item) => total + Number(item.distance), 0) * 60 / minutes : null;
}

function capacityFor(profile, activities, today) {
  const days = profile.goalMode === "target" && profile.timelineMode === "date"
    ? dayNumber(profile.deadlineDate) - dayNumber(today)
    : clamp(profile.planWeeks, 2, 16) * 7;
  const rides = recentRides(activities, today, profile.discipline);
  const capMinutes = Math.min(getMaximumRideDuration(profile.level), clamp(profile.duration, 30, 210));
  const observed = Math.max(0, ...rides.map(ride => Number(ride.duration)));
  const weeklyReference = Number(profile.weeklyVolume) > 0 ? Number(profile.weeklyVolume) / Math.max(1, Number(profile.frequency) || 1) : 0;
  const distanceReference = Number(profile.referenceDistance) > 0 && Number(profile.referenceSpeed) > 0
    ? Number(profile.referenceDistance) * 60 / Number(profile.referenceSpeed) : 0;
  const reference = observed || Number(profile.referenceMinutes) || distanceReference || weeklyReference || Math.min(45, capMinutes);
  const startMinutes = Math.max(30, Math.min(capMinutes, floorToFive(reference)));
  const emphasis = profile.goalMode === "target" ? profile.targetType : (profile.generalGoal || profile.goal);
  const focus = ["regularity", "regularite", "maintien"].includes(emphasis) ? "regularity"
    : emphasis === "technique" ? "technique"
    : ["distance", "duration", "event", "endurance", "longues-sorties"].includes(emphasis) ? "endurance" : "balanced";
  const preferredStep = profile.intensityPreference === "progressive" ? 2 : profile.intensityPreference === "dynamic" ? 1 : null;
  const stepWeeks = focus === "regularity" ? Math.max(2, preferredStep || 4) : preferredStep || (profile.frequency >= 2 ? 1 : 2);
  const durationGoal = emphasis === "duration" ? Number(profile.targetValue) || capMinutes : capMinutes;
  const practicalCap = Math.min(capMinutes, Math.max(startMinutes, Math.ceil(durationGoal / 5) * 5));
  return {days, weeks: Math.ceil(days / 7), capMinutes: practicalCap, startMinutes, stepWeeks, focus};
}

export function createProgram(profile, activities = [], now = new Date()) {
  const startDate = parisDate(now);
  const capacity = capacityFor(profile, activities, startDate);
  if (!Number.isInteger(capacity.days) || capacity.days < 1 || capacity.days > 112) {
    throw new RangeError("Choisis une échéance entre demain et les 16 prochaines semaines.");
  }
  const plan = buildBasePlan(profile, capacity);
  plan.createdAt = now.toISOString();
  plan.startDate = startDate;
  plan.settings = {level:profile.level, generalGoal:profile.generalGoal, goal:profile.goal, goalMode:profile.goalMode,
    discipline:profile.discipline, availability:profile.availability,ridingPlace:profile.ridingPlace || "both", frequency:profile.frequency,duration:profile.duration,
    terrainPreference:profile.terrainPreference, intensityPreference:profile.intensityPreference, equipment:profile.equipment,
    nutritionEnabled:profile.nutritionEnabled, sessionPreference:profile.sessionPreference, weeklyVolume:profile.weeklyVolume,
    referenceDistance:profile.referenceDistance};
  plan.capMinutes = capacity.capMinutes;
  plan.discipline = profile.discipline;
  plan.referenceMinutes = Number(profile.referenceMinutes) || null;
  plan.referenceDistance = Number(profile.referenceDistance) || null;
  plan.referenceSpeed = Number(profile.referenceSpeed) || null;
  for (const week of plan.weeks) {
    week.startDate = addDays(startDate, (week.weekNumber - 1) * 7);
    week.endDate = addDays(startDate, Math.min(week.weekNumber * 7, capacity.days) - 1);
  }
  if (profile.goalMode === "target") {
    plan.goalDate = addDays(startDate, capacity.days);
    plan.target = {type: profile.targetType, value: Number(profile.targetValue) || null, slots: Math.min(profile.frequency, 4)};
    plan.weeks.at(-1).sessions.push({
      id: `goal-day-${plan.id}`, planId: plan.id, weekNumber: capacity.weeks, kind: "event", day: "Jour J",
      date: plan.goalDate, title: "Jour J", short: plan.title, duration: 0, intensity: "Objectif", segments: [],
      desc: "Vérifie le bilan de préparation avant de décider de maintenir ou d’ajuster ton objectif.",
      goalNote: "Garde les jours qui précèdent ton objectif faciles."
    });
  }
  return refreshProgram(plan, activities, now);
}

export function rideComparison(activity, earlier) {
  if (!activity || !validRide(activity) || activity.conditions !== "normal" || !SPEED_TERRAINS.has(activity.terrain)) return null;
  const date = activityDay(activity);
  if (!date) return null;
  const earliest = addDays(date, -90);
  const comparable = earlier.filter(ride => {
    const rideDate = activityDay(ride);
    return ride.id !== activity.id && rideDate >= earliest && rideDate <= date && validRide(ride)
      && ride.terrain === activity.terrain && ride.discipline === activity.discipline && ride.conditions === "normal"
      && ride.duration >= activity.duration * 0.5 && ride.duration <= activity.duration * 2;
  }).slice(-12);
  if (comparable.length < 3) return null;
  const baseline = weightedSpeed(comparable);
  const speed = activity.distance * 60 / activity.duration;
  return {percent: Math.round(100 * (speed / baseline - 1)), baseline: Math.round(baseline * 10) / 10, count: comparable.length};
}

function orderedRides(activities) {
  return [...activities].sort((a, b) => String(a.date).localeCompare(String(b.date))
    || String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id)));
}

function adaptationSignal(ride, previous, comparison, previousComparison) {
  if (ride.breathing === "inhabituelle") return "breathing_unusual";
  if (ride.breathing === "marquee" && ride.feeling !== "facile") return comparison?.percent <= -8 ? "effort_speed" : "breathing_hard";
  if (ride.feeling === "fatigue") return "fatigue";
  if (ride.feeling === "difficile") return comparison?.percent <= -8 ? "effort_speed" : "effort";
  if (comparison?.percent <= -8) return previousComparison?.percent <= -8 ? "slow_twice" : "slow_once";
  if (ride.feeling === "facile" && previous?.feeling === "facile" && !(previousComparison?.percent <= -8)) return "easy_twice";
  return "steady";
}

function easySession(base, duration, signal) {
  const warmup = 10;
  const cooldown = 10;
  const main = duration - warmup - cooldown;
  const lighter = signal !== "easy_twice";
  return {
    ...base, duration, intensity: "Facile · 2 à 3/10",
    title: lighter ? "Endurance allégée" : "Endurance régulière",
    short: lighter ? "Retrouver des sensations confortables" : "Prolonger doucement l’effort facile",
    focus: "Pédaler à une allure qui laisse parler en phrases complètes",
    desc: lighter ? "Choisis une sortie simple. Si tu es encore fatigué, reporte-la." : "Garde ton allure facile pendant les minutes ajoutées.",
    goalNote: "La durée s’adapte à tes retours. Garde une marge de confort pendant la sortie.",
    segments: [
      {role: "warmup", name: "Échauffement", minutes: warmup, instruction: "Commence très tranquillement et monte progressivement jusqu’à un effort facile."},
      {role: "main", name: "Endurance facile", minutes: main, instruction: "Reste à 2 ou 3 sur 10. Ralentis si tu ne peux plus parler en phrases complètes."},
      {role: "cooldown", name: "Retour au calme", minutes: cooldown, instruction: "Pédale très facilement, puis termine détendu."}
    ]
  };
}

function cleanSession(session) {
  const {original, adjustment, ...base} = session;
  return original || base;
}

function feedback(plan, activities, today, schedule) {
  const rides = orderedRides(activities);
  const eligible = rides.map((ride, index) => ({ride, index})).filter(({ride}) => {
    const date = activityDay(ride);
    return date >= plan.startDate && date >= addDays(today, -14) && date <= today
      && (!ride.discipline || ride.discipline === plan.discipline) && ride.feeling;
  });
  const last = eligible.at(-1);
  const previous = eligible.at(-2);
  const done = new Set(rides.map(ride => ride.sessionId));
  const lastSession = plan.weeks.flatMap(week => week.sessions).find(session => session.id === last?.ride.sessionId);
  let adjusted = null;
  let comparison = null;
  let signal = "pending";
  if (last) {
    comparison = rideComparison(last.ride, rides.slice(0, last.index));
    const previousComparison = previous && rideComparison(previous.ride, rides.slice(0, previous.index));
    signal = adaptationSignal(last.ride, previous?.ride, comparison, previousComparison);
  }
  const reductions = {breathing_unusual: 0.8, fatigue: 0.8, effort_speed: 0.85, breathing_hard: 0.9, effort: 0.9, slow_twice: 0.9};
  const options = [];
  for (const week of plan.weeks) {
    for (const [index,session] of week.sessions.entries()) {
      const base = cleanSession(session);
      const date = Object.hasOwn(schedule,session.id) ? schedule[session.id] : "";
      if (done.has(session.id) || plan.missed?.includes(session.id) || base.kind!=="ride" || (date ? date<today : week.endDate<today)) continue;
      if (lastSession && !date && (week.weekNumber<lastSession.weekNumber || (week.weekNumber===lastSession.weekNumber && index<=week.sessions.findIndex(s=>s.id===lastSession.id)))) continue;
      if (signal==="easy_twice" && (base.title!=="Endurance régulière" || base.duration>=plan.capMinutes || (plan.goalDate && dayNumber(plan.goalDate)-dayNumber(date || week.endDate)<7))) continue;
      options.push({base,date:date || (week.startDate>today?week.startDate:today),booked:Boolean(date)});
    }
  }
  options.sort((a,b)=>a.date.localeCompare(b.date) || Number(b.booked)-Number(a.booked));
  const candidate = last && (signal in reductions || signal==="easy_twice") ? options[0]?.base : null;
  const weeks = plan.weeks.map(week=>({...week,sessions:week.sessions.map(session=>{
    if (done.has(session.id)) return session;
    const base=cleanSession(session);
    if (!candidate || base.id!==candidate.id) return base;
    const minutes=signal==="easy_twice"?Math.min(plan.capMinutes,base.duration+5):Math.max(30,floorToFive(base.duration*reductions[signal]));
    adjusted={id:base.id,before:base.duration,after:minutes};
    return {...easySession(base,minutes,signal),original:base,adjustment:signal};
  })}));
  return {weeks, feedback: {signal, comparison, adjusted, activityId: last?.ride.id || null}};
}

function readiness(plan, activities, today) {
  const target = plan.target;
  if (!target) return null;
  const date = plan.goalDate;
  if (!target.value) return {status: "unknown", title: "Cap à préciser", text: "Il manque une distance, une durée ou un rythme de sorties pour estimer la faisabilité."};
  const rides = activities.filter(ride => {
    const day = activityDay(ride);
    return day >= plan.startDate && day <= date && day <= today && (!ride.discipline || ride.discipline === plan.discipline);
  });
  const distanceTarget = target.type === "distance" || target.type === "event";
  const regularity = target.type === "regularity";
  const valueOf = ride => Number(distanceTarget ? ride.distance : ride.duration);
  const achieved = regularity ? plan.weeks.some(week =>
    dayNumber(week.endDate) - dayNumber(week.startDate) === 6
    && rides.filter(ride => activityDay(ride) >= week.startDate && activityDay(ride) <= week.endDate).length >= target.value
  ) : rides.some(ride => (target.type !== "event" || ride.terrain !== "indoor") && valueOf(ride) >= target.value);
  if (achieved) return {status: "done", title: "Objectif atteint", text: "Tes sorties enregistrées montrent que tu as atteint ce cap."};
  if (today > date) return {status: "out", title: "Échéance passée", text: "Tes sorties enregistrées n’atteignent pas encore le cap. Tu peux choisir une nouvelle échéance ou un objectif intermédiaire."};
  if (regularity) {
    const doneIds = new Set(rides.map(ride => ride.sessionId));
    const feasible = plan.weeks.some(week => {
      if (week.endDate < today || dayNumber(week.endDate) - dayNumber(week.startDate) !== 6) return false;
      const daysLeft = dayNumber(week.endDate) - dayNumber(week.startDate > today ? week.startDate : today) + 1;
      const logged = rides.filter(ride => activityDay(ride) >= week.startDate && activityDay(ride) <= week.endDate).length;
      const upcoming = week.sessions.filter(session => session.kind === "ride" && !plan.missed?.includes(session.id) && !doneIds.has(session.id)).length;
      return logged + Math.min(daysLeft, upcoming) >= target.value;
    });
    return feasible ? {status: "possible", title: "Accessible avec tes créneaux", text: "Une semaine complète te donne assez de créneaux pour ce rythme."}
      : {status: "out", title: "Hors de portée dans ce cycle", text: "Le calendrier et tes créneaux ne permettent pas ce nombre de sorties sur une semaine complète. Réduis la fréquence ou prévois une échéance plus lointaine."};
  }
  const history = recentRides(activities, today, plan.discipline);
  const outdoor = history.filter(ride => ride.terrain !== "indoor" && ride.conditions !== "affected");
  const evidence = distanceTarget ? outdoor : history;
  if (!evidence.length) {
    const reference = distanceTarget && Number(plan.referenceDistance) > 0
      ? `Ton repère initial de ${numberLabel(plan.referenceDistance)} km est bien enregistré, mais il reste déclaratif.`
      : "Aucune sortie réelle n’est encore enregistrée dans ton carnet.";
    return {status: "unknown", title: "Première sortie à confirmer", text: `${reference} Valide une première sortie pour que Cadencio estime ton cap sans tirer de conclusion trop tôt.`};
  }
  const actual = Math.max(0, ...evidence.map(valueOf));
  const remaining = plan.weeks.filter(week => week.endDate >= today).flatMap(week => week.sessions);
  const done = new Set(activities.map(ride => ride.sessionId));
  const scheduled = Math.max(0, ...remaining.filter(session => session.kind === "ride" && !plan.missed?.includes(session.id) && !done.has(session.id)).map(session => session.duration));
  const rate = (outdoor.length >= 2 ? weightedSpeed(outdoor) : null) || plan.referenceSpeed;
  if (distanceTarget && !rate && actual < target.value) return {status: "unknown", title: "Repère de vitesse manquant", text: "Ajoute deux sorties en extérieur ou une vitesse habituelle pour estimer la distance visée."};
  const referenceMinutes = Math.max(plan.referenceMinutes || 0, ...evidence.map(ride => Number(ride.duration)), 0);
  const penalty = ["fatigue", "effort_speed", "slow_twice"].includes(plan.feedback?.signal) ? 5 : 0;
  const projection = Math.max(0, scheduled - penalty);
  const estimated = distanceTarget ? Math.floor(projection * rate / 60 * (projection > referenceMinutes ? 0.9 : 1)) : projection;
  const declared = distanceTarget ? Number(plan.referenceDistance) || 0 : Number(plan.referenceMinutes) || 0;
  const capacity = Math.max(actual, declared, estimated);
  const unit = distanceTarget ? "km" : "min";
  const detail = `À cette échéance, tes repères donnent environ ${numberLabel(capacity)} ${unit} pour ${numberLabel(target.value)} ${unit} visés.`;
  if (target.value > capacity) return {status: "out", title: "Hors de portée au rythme actuel", text: `${detail} Vise un cap intermédiaire ou décale l’échéance si tu peux aussi dégager des créneaux adaptés.`};
  return {status: "possible", title: "Objectif envisageable", text: `${detail} L’estimation peut évoluer avec tes prochaines sorties et les conditions du jour.`};
}

export function refreshProgram(plan, activities = [], now = new Date(), schedule = {}) {
  if (!plan?.startDate || !Array.isArray(plan.weeks)) return plan;
  const today = parisDate(now);
  const next = {...plan, ...feedback(plan, activities, today, schedule)};
  return {...next, readiness: readiness(next, activities, today)};
}

export function feedbackText(signal) {
  return ({breathing_unusual: "Tu as signalé une respiration inhabituelle. La prochaine séance est allégée. Ne reprends pas un effort soutenu si la gêne continue.",
    breathing_hard: "Ta respiration était plus difficile que prévu. La prochaine séance reste facile pour retrouver un effort contrôlé.",
    fatigue: "Tu as indiqué de la fatigue après ta sortie. La prochaine séance privilégie la récupération.",
    effort_speed: "L’effort était plus difficile et la vitesse a baissé sur des parcours comparables.",
    effort: "L’effort était plus difficile que prévu. La prochaine sortie reste facile.",
    slow_twice: "Deux sorties comparables en retrait invitent à alléger la prochaine séance.",
    slow_once: "La vitesse a baissé sur une sortie comparable. La durée reste stable en attendant un autre repère.",
    easy_twice: "Deux sorties faciles permettent d’envisager cinq minutes d’endurance supplémentaires, dans le temps disponible.",
    steady: "Tes derniers retours invitent à garder le programme actuel.",
    pending: "Enregistre une sortie et indique ton ressenti pour personnaliser les prochaines séances."})[signal] || "";
}
