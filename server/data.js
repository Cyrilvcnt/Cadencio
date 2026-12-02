import {dateKey, scheduleBounds} from "../premium-model.js";
import {createProgram, getObjectiveTitle, parisDate, PROGRAM_ENGINE_VERSION, refreshProgram} from "../training.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const text = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const choice = (value, choices, fallback) => choices.includes(value) ? value : fallback;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const profileDisciplines = ["route", "gravel", "vtt"];
const activityDisciplines = [...profileDisciplines, "urbain", "loisir"];
const allowedEquipment = ["cadence", "heart-rate", "power", "home-trainer"];
const objectives = ["general", "maintien", "endurance", "regularite", "technique", "longues-sorties"];
const targetTypes = ["distance", "duration", "event", "regularity", "other"];

function number(value, min, max, otherwise = null) {
  if (value === "" || value === null || value === undefined) return otherwise;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= min && numeric <= max ? numeric : otherwise;
}

function choices(value, allowed) {
  const values = Array.isArray(value) ? value : value && value !== "none" ? [value] : [];
  return [...new Set(values.filter(item => allowed.includes(item)))];
}

function dateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

function timestamp(value) {
  if (typeof value !== "string" || value.length > 30) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function targetValue(value, type) {
  if (type === "regularity") {
    const n = number(value, 1, 7);
    return Number.isInteger(n) ? n : null;
  }
  if (type === "distance" || type === "event") return number(value, 1, 500);
  if (type === "duration") return number(value, 15, 600);
  return null;
}

function profileData(input, previous = {}, now = new Date(), allowConsentChange = true) {
  const p = object(input) ? input : {};
  const generalGoal = choice(p.generalGoal || p.goal, objectives, "endurance");
  const targetType = choice(p.targetType, targetTypes, "distance");
  const name = text(p.name, 24);
  const consent = allowConsentChange ? p.allowPhysiology === true : previous.allowPhysiology === true;
  return {
    name, onboardingComplete: Boolean(name && p.onboardingComplete === true), discipline: choice(p.discipline, profileDisciplines, "route"),
    level: choice(p.level, ["debutant", "occasionnel", "regulier", "tres_regulier"], "occasionnel"),
    frequency: Math.round(number(p.frequency, 1, 7, 3)),
    duration: choice(Number(p.duration), [30, 45, 60, 75, 90, 120, 150, 180, 210], 60),
    ridingPlace: choice(p.ridingPlace, ["outside","indoor","both"], "both"),
    availability: choice(p.availability, ["week", "weekend", "flex"], "flex"),
    terrainPreference: choice(p.terrainPreference, ["flat", "rolling", "hilly", "mixed"], "mixed"),
    intensityPreference: choice(p.intensityPreference, ["progressive", "balanced", "dynamic"], "balanced"),
    equipment: choices(p.equipment, allowedEquipment),
    nutritionEnabled: p.nutritionEnabled === true,
    sessionPreference: choice(p.sessionPreference, ["varied", "endurance", "short", "technique"], "varied"),
    weeklyVolume: number(p.weeklyVolume, 0, 1500),
    goal: generalGoal, generalGoal,
    goalMode: choice(p.goalMode, ["progress", "target"], "progress"),
    targetType, targetDescription: text(p.targetDescription, 140), targetValue: targetValue(p.targetValue, targetType),
    referenceMinutes: number(p.referenceMinutes, 15, 360), referenceDistance: number(p.referenceDistance, 1, 500), referenceSpeed: number(p.referenceSpeed, 5, 60),
    timelineMode: choice(p.timelineMode, ["date", "weeks"], "weeks"),
    planWeeks: Math.round(number(p.planWeeks, 1, 16, 8)), deadlineDate: dateOnly(p.deadlineDate),
    allowPhysiology: consent, physiologyConsentAt: consent ? previous.physiologyConsentAt || now.toISOString() : null
  };
}

function uniqueItems(items, max) {
  if (!Array.isArray(items) || items.length > max) throw new HttpError(422, "Le volume de données dépasse la limite autorisée.");
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function activityData(item, index, profile, today) {
  const date = timestamp(item?.date);
  const duration = number(item?.duration, 1, 1499);
  const hasDistance = item?.distance !== null && item?.distance !== undefined && item.distance !== "";
  const distance = number(item?.distance, 0.1, 1000);
  if (!date || date.slice(0, 10) > today || !duration || (hasDistance && (!distance || distance * 60 / duration > 120))) {
    throw new HttpError(422, "Une sortie contient une distance, une durée ou une date invalide.");
  }
  const discipline = item.discipline ? choice(item.discipline, activityDisciplines, profile.discipline) : profile.discipline;
  return {
    id: text(item.id, 120) || "activity-" + (index + 1), title: text(item.title, 70) || "Sortie vélo",
    sessionId: text(item.sessionId, 120) || null, date, createdAt: timestamp(item.createdAt) || date,
    duration, distance, averageSpeed: distance === null ? null : distance * 60 / duration, discipline,
    feeling: choice(item.feeling, ["facile", "confortable", "difficile", "fatigue"], ""),
    breathing: choice(item.breathing, ["facile", "controlee", "marquee", "inhabituelle"], ""),
    terrain: choice(item.terrain, ["flat", "rolling", "hilly", "indoor", "unknown"], "unknown"),
    conditions: choice(item.conditions, ["normal", "affected", "unknown"], "unknown"),
    notes: text(item.notes, 500),
    elevationGain: number(item.elevationGain, 0, 30000), averagePower: number(item.averagePower, 0, 2500),
    averageCadence: number(item.averageCadence, 20, 220),
    averageHeartRate: profile.allowPhysiology ? number(item.averageHeartRate, 30, 240) : null,
    calories: profile.allowPhysiology ? number(item.calories, 0, 20000) : null
  };
}

function goalData(item, index, now) {
  if (!object(item)) throw new HttpError(422, "Un objectif ne peut pas être lu.");
  return {
    id: text(item.id, 120) || "goal-" + (index + 1),
    title: text(item.title, 70) || "Objectif vélo", type: choice(item.type, ["distance", "single", "hours", "activities", "event", "free"], "activities"),
    finished: item.finished === true, targetValue: ["event","free"].includes(item.type) ? null : number(item.targetValue, 0.1, 100000, 1), source: item.source === "program" ? "program" : "manual",
    planId: text(item.planId, 120) || null, deadline: dateOnly(item.deadline),
    createdAt: timestamp(item.createdAt) || now.toISOString()
  };
}

function clockMinutes(raw) {
  return number(raw, 0, 360, 0);
}

function clockSeconds(raw) {
  const value = number(raw, 0, 21600, 0);
  return Math.round(value);
}

function legacySession(raw, planId, weekNumber, index, allowOriginal = true) {
  const item = object(raw) ? raw : {};
  const segments = Array.isArray(item.segments) ? item.segments.slice(0, 6).map(rawSegment => {
    const part = Array.isArray(rawSegment)
      ? {name: rawSegment[0], minutes: Number.parseInt(rawSegment[1], 10), instruction: rawSegment[2]} : rawSegment || {};
    return {role: text(part.role, 20), name: text(part.name, 90), minutes: clockMinutes(part.minutes),
      instruction: text(part.instruction, 600), blocks: Array.isArray(part.blocks) ? part.blocks.slice(0, 72).map(block => {
        const seconds = clockSeconds(block?.seconds) || clockSeconds(clockMinutes(block?.minutes) * 60);
        const repetitions=Math.round(number(block?.repetitions,1,20,1)), recoverySeconds=clockSeconds(block?.recoverySeconds);
        const recoveries=recoverySeconds ? repetitions-(block?.recoveryAfterLast === true ? 0 : 1) : 0;
        return {seconds, minutes:(seconds*repetitions + recoverySeconds*Math.max(0,recoveries))/60, title:text(block?.title,120), detail:text(block?.detail,450), effort:text(block?.effort,24),
          repetitions, recoverySeconds,
          recoveryTitle:text(block?.recoveryTitle,90), recoveryDetail:text(block?.recoveryDetail,450), recoveryEffort:text(block?.recoveryEffort,24),
          recoveryAfterLast:block?.recoveryAfterLast === true};
      }) : []};
  }) : [];
  return {
    id: text(item.id, 120) || planId + "-w" + weekNumber + "-s" + (index + 1), planId, weekNumber,
    ...(allowOriginal && object(item.original) ? {original:legacySession(item.original,planId,weekNumber,index,false),adjustment:text(item.adjustment,32)} : {}),
    date:dateOnly(item.date), kind: choice(item.kind, ["ride", "recovery", "event"], "ride"), duration: clockMinutes(item.duration),
    day: text(item.day, 50), title: text(item.title, 90) || "Sortie vélo", short: text(item.short, 180),
    formatId:text(item.formatId,40), mainSummary:text(item.mainSummary,240),
    focus: text(item.focus, 270), intensity: text(item.intensity, 100), desc: text(item.desc, 600),
    goalNote: text(item.goalNote, 600), nutritionNote: text(item.nutritionNote, 350), segments
  };
}

function recoverPlan(raw, now) {
  if (!object(raw)) return null;
  const weeks = raw.weeks || (Array.isArray(raw.sessions) ? [{weekNumber: 1, sessions: raw.sessions}] : []);
  if (!Array.isArray(weeks) || !weeks.length || weeks.length > 16) {
    throw new HttpError(422, "Le programme sauvegardé ne peut pas être importé.");
  }
  const id = text(raw.id || raw.planId, 120) || "import-" + crypto.randomUUID();
  const normalized = weeks.map((week, index) => {
    if (!Array.isArray(week?.sessions) || week.sessions.length > 10) throw new HttpError(422, "Une semaine du programme ne peut pas être importée.");
    const weekNumber = index + 1;
    return {weekNumber, startDate: dateOnly(week.startDate), endDate: dateOnly(week.endDate), focus: text(week.focus, 400), sessions: week.sessions.map((session, i) => legacySession(session, id, weekNumber, i))};
  });
  const startDate = dateOnly(raw.startDate);
  const goalDate = dateOnly(raw.goalDate);
  const type = choice(raw.target?.type, targetTypes, "other");
  const isAdaptive = startDate && normalized.every(week => week.startDate && week.endDate && week.endDate >= week.startDate);
  const settings = isAdaptive ? {
    startDate, capMinutes: number(raw.capMinutes, 30, 210, 60), discipline: choice(raw.discipline, profileDisciplines, "route"),
    referenceMinutes: number(raw.referenceMinutes, 15, 360), referenceDistance: number(raw.referenceDistance, 1, 500), referenceSpeed: number(raw.referenceSpeed, 5, 60),
    target: raw.target && goalDate ? {type, value: targetValue(raw.target.value, type), slots: number(raw.target.slots, 1, 4, 3)} : null
  } : {};
  const aiPersonalization = object(raw.aiPersonalization) ? {
    status: choice(raw.aiPersonalization.status, ["ready", "deferred", "not_configured"], "deferred"),
    message: text(raw.aiPersonalization.message, 500) || undefined,
    model: text(raw.aiPersonalization.model, 70) || undefined,
    personalizedSessions: number(raw.aiPersonalization.personalizedSessions, 0, 500) ?? undefined,
    totalSessions: number(raw.aiPersonalization.totalSessions, 0, 500) ?? undefined,
    feasibility: choice(raw.aiPersonalization.feasibility, ["reachable", "uncertain", "adjust"], "uncertain"),
    feasibilityNote: text(raw.aiPersonalization.feasibilityNote, 500) || undefined
  } : undefined;
  return {
    ...settings, ...(isAdaptive && object(raw.settings) ? {settings:profileData(raw.settings)} : {}), archivedAt:timestamp(raw.archivedAt) || undefined, id, planId: id, createdAt: timestamp(raw.createdAt) || now.toISOString(), title: text(raw.title, 140) || "Programme sauvegardé",
    summary: text(raw.summary, 900), goalDate, goalDayCompleted: raw.goalDayCompleted === true,
    generatedBy: isAdaptive ? (raw.generatedBy === "gemini" ? "gemini" : "structured") : "legacy",
    engineVersion: isAdaptive ? number(raw.engineVersion, 1, 100, 1) : undefined,
    aiModel: text(raw.aiModel, 70) || undefined,
    aiPersonalization, weeks: normalized,
    missed: validSessionIds({weeks: normalized}, raw.missed), moved: validSessionIds({weeks: normalized}, raw.moved),
    schedule: cleanedSchedule({weeks: normalized}, raw.schedule)
  };
}

function cleanedSchedule(plan, submitted) {
  if (!object(submitted) || !plan?.weeks) return {};
  const rideIds = new Set(plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride").map(session => session.id));
  return Object.fromEntries(Object.entries(submitted).filter(([id, date]) => rideIds.has(id) && dateKey(date)));
}

function validSessionIds(plan, list) {
  const ids = new Set(plan.weeks.flatMap(week => week.sessions).filter(s => s.kind === "ride").map(s => s.id));
  return Array.isArray(list) ? [...new Set(list.filter(id => ids.has(id)))] : [];
}

function limitColumn(value, label) {
  const encoded = JSON.stringify(value);
  if (new TextEncoder().encode(encoded).length > 1_750_000) {
    throw new HttpError(422, "La limite de stockage est atteinte pour " + label + ".");
  }
  return encoded;
}

export async function accountRow(db, userId) {
  await db.prepare("INSERT OR IGNORE INTO training_accounts (user_id, updated_at) VALUES (?, ?)").bind(userId, Date.now()).run();
  return db.prepare("SELECT * FROM training_accounts WHERE user_id = ?").bind(userId).first();
}

export function decodeAccount(row, premium = false, now = new Date()) {
  const storedPlan = row.active_plan ? JSON.parse(row.active_plan) : null;
  const completed = JSON.parse(row.activities);
  const profile = profileData(JSON.parse(row.profile), JSON.parse(row.profile), now);
  const schedule=cleanedSchedule(storedPlan,JSON.parse(row.scheduled_sessions || "{}"));
  let plan=refreshProgram(storedPlan,completed,now,schedule), upgradedIds=[];
  if (plan?.startDate && Number(plan.engineVersion || 0) < PROGRAM_ENGINE_VERSION) {
    const upgraded=adaptPlanToProfile(plan,profile,completed,schedule,now);
    if (upgraded.changed) { plan=upgraded.plan; upgradedIds=upgraded.updatedIds; }
  }
  const decoded = {
    profile,
    plan,
    planArchives: JSON.parse(row.archived_plans), completed, goals: JSON.parse(row.goals),
    schedule,
    premium, freePlanUsed: row.free_plan_used === 1
  };
  if (upgradedIds.length) Object.defineProperty(decoded,"engineUpgradeSessionIds",{value:upgradedIds});
  return decoded;
}

const planningProfileFields = [
  "discipline", "level", "frequency", "duration", "ridingPlace", "availability",
  "terrainPreference", "intensityPreference", "equipment", "nutritionEnabled",
  "sessionPreference", "weeklyVolume", "generalGoal", "referenceMinutes",
  "referenceDistance", "referenceSpeed"
];

function planningProfileChanged(previous, next) {
  return planningProfileFields.some(field => JSON.stringify(previous[field] ?? null) !== JSON.stringify(next[field] ?? null));
}

function adaptPlanToProfile(plan, profile, completed, schedule, now) {
  const today = parisDate(now);
  if (!plan?.startDate || !plan.weeks?.some(week => !week.endDate || week.endDate >= today)) return {plan, updatedIds:[], changed:false};
  const settings = {...(plan.settings || {}), ...profile,
    goalMode:plan.target ? "target" : "progress", targetType:plan.target?.type || profile.targetType,
    targetValue:plan.target?.value ?? null, timelineMode:plan.goalDate ? "date" : "weeks",
    deadlineDate:plan.goalDate || "", planWeeks:plan.weeks.length};
  let basis;
  try { basis = createProgram(settings, completed, new Date(plan.startDate + "T12:00:00Z")); }
  catch { return {plan, updatedIds:[], changed:false}; }
  const done = new Set(completed.map(activity => activity.sessionId).filter(Boolean));
  const missed = new Set(plan.missed || []);
  const fixed = (session, week) => week.endDate < today || done.has(session.id) || missed.has(session.id)
    || Boolean(schedule[session.id] && schedule[session.id] < today);
  const updatedIds = [];
  const weeks = plan.weeks.map((week, index) => {
    if (week.endDate < today) return week;
    const oldRides = week.sessions.filter(session => session.kind === "ride");
    const fixedRides = oldRides.filter(session => fixed(session, week));
    const adaptable = oldRides.filter(session => !fixed(session, week));
    const basisWeek = basis.weeks[index];
    const freshRides = (basisWeek?.sessions || []).filter(session => session.kind === "ride").slice(fixedRides.length);
    const replacements = freshRides.map((session, replacementIndex) => {
      const id = adaptable[replacementIndex]?.id || session.id;
      updatedIds.push(id);
      return {...session, id, planId:plan.id, weekNumber:week.weekNumber, original:undefined, adjustment:undefined};
    });
    let replacementIndex = 0;
    const sessions = [];
    for (const session of week.sessions) {
      if (session.kind !== "ride") continue;
      if (fixed(session, week)) sessions.push(session);
      else if (replacements[replacementIndex]) sessions.push(replacements[replacementIndex++]);
    }
    sessions.push(...replacements.slice(replacementIndex));
    sessions.push(...(basisWeek?.sessions || []).filter(session => session.kind === "recovery")
      .map(session => ({...session, planId:plan.id, weekNumber:week.weekNumber})));
    sessions.push(...week.sessions.filter(session => session.kind === "event"));
    return {...week, focus:basisWeek?.focus || week.focus, sessions};
  });
  const updated = {...plan, title:basis.title, summary:basis.summary, discipline:profile.discipline,
    settings:basis.settings, capMinutes:basis.capMinutes, referenceMinutes:basis.referenceMinutes,
    referenceDistance:basis.referenceDistance, referenceSpeed:basis.referenceSpeed, engineVersion:basis.engineVersion, weeks,
    generatedBy:"structured", profileUpdatedAt:now.toISOString(),
    aiPersonalization:{status:"pending", message:"Gemini personnalise les séances recalculées à partir du nouveau profil."}};
  return {plan:refreshProgram(updated, completed, now, schedule), updatedIds, changed:true};
}

export function updateAccount(row, submitted, premium, restore = false, now = new Date()) {
  if (!object(submitted)) throw new HttpError(422, "Les données du compte sont illisibles.");
  const previous = decodeAccount(row, premium, now);
  const profile = profileData(submitted.profile, previous.profile, now);
  if (previous.profile.onboardingComplete && !profile.onboardingComplete) throw new HttpError(422, "Ton profil doit garder un prénom ou un pseudo.");
  if (!Array.isArray(submitted.completed) || !Array.isArray(submitted.goals)
    || submitted.completed.length > 2500 || submitted.goals.length > 100) {
    throw new HttpError(422, "Vérifie le contenu et le volume de ta sauvegarde.");
  }
  const today = parisDate(now);
  const completed = uniqueItems(submitted.completed.map((item, index) => activityData(item, index, profile, today)), 2500);
  const sessionIds = completed.filter(item => item.sessionId).map(item => item.sessionId);
  if (sessionIds.length !== new Set(sessionIds).size) throw new HttpError(422, "Une séance est déjà associée à une autre sortie.");
  if (!restore) {
    const currentIds = new Set(previous.plan?.weeks.flatMap(w=>w.sessions).filter(s=>s.kind==="ride").map(s=>s.id) || []);
    const oldLinks = new Map(previous.completed.map(a=>[a.id,a.sessionId]));
    if (completed.some(a=>a.sessionId && !currentIds.has(a.sessionId) && oldLinks.get(a.id)!==a.sessionId))
      throw new HttpError(422,"Cette séance ne fait pas partie de ton programme actif.");
  }
  const goals = uniqueItems(submitted.goals.map((item, index) => goalData(item, index, now)), 100);
  const manualLimit = Math.max(premium ? 10 : 1, previous.goals.filter(g=>!g.finished).length);
  if (goals.filter(g=>!g.finished).length > manualLimit && !restore) throw new HttpError(403, "Cette offre ne permet pas d’ajouter un autre objectif.");
  let plan = previous.plan;
  let planArchives = previous.planArchives;
  let freePlanUsed = previous.freePlanUsed;
  let schedule = previous.schedule;
  if (restore) {
    if (Object.hasOwn(submitted,"plan")) {
      plan = recoverPlan(submitted.plan,now);
      schedule = cleanedSchedule(plan, submitted.schedule);
      freePlanUsed = freePlanUsed || Boolean(plan);
    }
    if (Array.isArray(submitted.planArchives)) planArchives = submitted.planArchives.map(item=>recoverPlan(item,now)).filter(Boolean);
  }
  if (plan) plan.missed = validSessionIds(plan, plan.missed).filter(id => !sessionIds.includes(id));
  if (plan && submitted.plan?.id === plan.id && typeof submitted.plan.goalDayCompleted === "boolean") {
    plan.goalDayCompleted = submitted.plan.goalDayCompleted;
  }
  const adaptation = !restore && plan && planningProfileChanged(previous.profile, profile)
    ? adaptPlanToProfile(plan, profile, completed, schedule, now) : {plan, updatedIds:[], changed:false};
  plan = adaptation.plan;
  if (adaptation.changed) {
    schedule = cleanedSchedule(plan, schedule);
    plan.missed = validSessionIds(plan, plan.missed).filter(id => !sessionIds.includes(id));
    plan.moved = validSessionIds(plan, plan.moved);
    const total = plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride").length;
    for (const goal of goals) if (goal.source === "program" && goal.planId === plan.id) {
      goal.title = plan.title;
      if (goal.type === "activities") goal.targetValue = total;
    }
  }
  const next = {profile, completed, goals, plan: refreshProgram(plan, completed, now,schedule), planArchives, schedule, freePlanUsed, premium};
  if (adaptation.updatedIds.length) Object.defineProperty(next, "profileUpdatedSessionIds", {value:adaptation.updatedIds});
  return next;
}

function completedCycle(data, now) {
  if (!data.plan) return true;
  const rides = data.plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride");
  const completed = new Set(data.completed.map(activity => activity.sessionId).filter(Boolean));
  if (rides.length && rides.every(session => completed.has(session.id))) return true;
  const lastDay = data.plan.weeks.at(-1)?.endDate;
  return Boolean(lastDay && lastDay < parisDate(now));
}

export function generateAccountPlan(row, submittedProfile, premium, now = new Date()) {
  const data = decodeAccount(row, premium, now);
  if (data.freePlanUsed && !premium && !completedCycle(data, now)) {
    throw new HttpError(403, "Termine ton cycle actuel avant d’en créer un autre, ou passe à Premium pour le remplacer maintenant.");
  }
  if (!data.profile.onboardingComplete) throw new HttpError(403, "Termine ton profil avant de créer un programme.");
  data.profile = profileData({...data.profile, ...submittedProfile, name: data.profile.name, onboardingComplete: true}, data.profile, now, false);
  const p = data.profile;
  if (p.goalMode === "target" && ["distance", "duration", "regularity"].includes(p.targetType) && !p.targetValue) {
    throw new HttpError(422, "Renseigne une valeur valide pour ton objectif.");
  }
  if (p.goalMode === "target" && p.targetType === "other" && !p.targetDescription) {
    throw new HttpError(422, "Décris ton objectif.");
  }
  if (data.plan) data.planArchives = [...data.planArchives, {...data.plan, schedule: data.schedule, archivedAt: now.toISOString()}];
  try {
    data.plan = createProgram(p, data.completed, now);
  } catch (error) {
    if (error instanceof RangeError) throw new HttpError(422, error.message);
    throw error;
  }
  data.freePlanUsed = true;
  data.schedule = {};
  const currentGoal = data.goals.find(goal => goal.source === "program" && !goal.finished);
  const rideCount = data.plan.weeks.flatMap(week => week.sessions).filter(session => session.kind === "ride").length;
  const nextGoal = {
    id: currentGoal?.id || "goal-" + crypto.randomUUID(), title: getObjectiveTitle(p), type: "activities",
    targetValue: rideCount, createdAt: now.toISOString(), deadline: data.plan.goalDate || "",
    planId: data.plan.id, source: "program"
  };
  if (currentGoal) data.goals = data.goals.map(goal => goal.id === currentGoal.id ? nextGoal : goal);
  else if (data.goals.filter(g=>!g.finished).length < (premium ? 10 : 1)) data.goals.push(nextGoal);
  return data;
}

export function reviseAccountTarget(row, submittedValue, premium, now = new Date()) {
  const data = decodeAccount(row, premium, now);
  const target = data.plan?.target;
  if (!target || target.type === "other") throw new HttpError(422, "Ce cycle ne contient pas de cap chiffré modifiable.");
  const value = targetValue(submittedValue, target.type);
  if (!value) throw new HttpError(422, "Indique une valeur valide pour ton nouveau cap.");
  data.profile.targetValue = value;
  data.plan.target = {...target, value};
  if (!data.profile.targetDescription) data.plan.title = getObjectiveTitle(data.profile);
  const event = data.plan.weeks.flatMap(week => week.sessions).find(session => session.kind === "event");
  if (event) event.short = data.plan.title;
  data.goals = data.goals.map(goal => goal.planId === data.plan.id ? {...goal, title: data.plan.title} : goal);
  data.plan = refreshProgram(data.plan, data.completed, now,data.schedule);
  return data;
}

export function updateSchedule(row, input, premium, now = new Date()) {
  const data = decodeAccount(row, premium, now);
  const id = text(input.sessionId, 120);
  const session = data.plan?.weeks.flatMap(week => week.sessions).find(item => item.id === id && item.kind === "ride");
  if (!session) throw new HttpError(404, "Cette séance n’est plus dans ton cycle actif.");
  const schedule = new Map(Object.entries(data.schedule));
  const moved = new Set(data.plan.moved || []);
  if (input.date === null) { schedule.delete(session.id); moved.delete(session.id); }
  else {
    const date = dateKey(input.date);
    const bounds = scheduleBounds(data.plan, parisDate(now));
    if (!date || date < bounds.min || date > bounds.max) throw new HttpError(422, "Choisis une date à venir dans ton cycle.");
    if (data.completed.some(item => item.sessionId === session.id)) throw new HttpError(422, "Cette séance est déjà validée.");
    if (schedule.has(session.id) && schedule.get(session.id) !== date) moved.add(session.id);
    schedule.set(session.id, date);
    data.plan.missed = (data.plan.missed || []).filter(item=>item!==id);
  }
  data.plan.moved = [...moved];
  data.schedule = Object.fromEntries(schedule);
  data.plan=refreshProgram(data.plan,data.completed,now,data.schedule);
  return data;
}

export function reviseAvailability(row, input, premium, now = new Date()) {
  const data = decodeAccount(row, premium, now);
  const plan = data.plan;
  const today = parisDate(now);
  if (!plan?.startDate || !plan.weeks?.some(w=>w.endDate >= today)) throw new HttpError(422,"Ce cycle ne contient plus de semaine à adapter.");
  const frequency = number(input.frequency,1,4), duration = Number(input.duration);
  if (!Number.isInteger(frequency) || ![30,45,60,75,90,120,150,180,210].includes(duration)) throw new HttpError(422,"Vérifie les sorties et la durée disponibles.");
  const settings = {...data.profile, ...(plan.settings || {}), frequency, duration,
    goalMode:plan.target ? "target":"progress", targetType:plan.target?.type || data.profile.targetType, targetValue:plan.target?.value || null,
    timelineMode:plan.goalDate ? "date":"weeks", deadlineDate:plan.goalDate || "", planWeeks:plan.weeks.length};
  const basis = createProgram(settings,data.completed,new Date(plan.startDate+"T12:00:00Z"));
  const done = new Set(data.completed.map(a=>a.sessionId));
  const fixed = (s,w) => w.endDate < today || done.has(s.id) || plan.missed?.includes(s.id) || Boolean(data.schedule[s.id]);
  let before=0, after=0, priorMinutes=0, newMinutes=0;
  const weeks = plan.weeks.map((w,i)=>{
    const old = w.sessions.filter(s=>s.kind==="ride");
    const oldFree = old.filter(s=>!fixed(s,w));
    if (w.endDate < today) return w;
    const kept=old.filter(s=>fixed(s,w));
    const fresh=(basis.weeks[i]?.sessions || []).filter(s=>s.kind==="ride").slice(kept.length);
    before+=oldFree.length; after+=fresh.length;
    priorMinutes+=oldFree.reduce((n,s)=>n+s.duration,0); newMinutes+=fresh.reduce((n,s)=>n+s.duration,0);
    let at=0;
    const replacement=fresh.map((s,j)=>({...s, id:oldFree[j]?.id || s.id, planId:plan.id, original:undefined, adjustment:undefined}));
    const sessions=[];
    for (const s of w.sessions) {
      if (s.kind==="event") continue;
      if (s.kind==="recovery") continue;
      if (fixed(s,w)) sessions.push(s);
      else if (replacement[at]) sessions.push(replacement[at++]);
    }
    sessions.push(...replacement.slice(at),...(basis.weeks[i]?.sessions || []).filter(s=>s.kind==="recovery").map(s=>({...s,planId:plan.id})),...w.sessions.filter(s=>s.kind==="event"));
    return {...w,sessions};
  });
  const summary = {before,after,priorMinutes,newMinutes};
  data.planArchives=[...data.planArchives,{...plan,schedule:data.schedule,archivedAt:now.toISOString()}];
  data.profile={...data.profile,frequency,duration};
  data.plan=refreshProgram({...plan,weeks,settings,capMinutes:basis.capMinutes,target:plan.target?{...plan.target,slots:frequency}:null,
    summary:"Cycle ajusté à "+frequency+" sortie(s) par semaine et "+duration+" minutes disponibles par sortie."},data.completed,now);
  const total=weeks.flatMap(w=>w.sessions).filter(s=>s.kind==="ride").length;
  data.goals=data.goals.map(g=>g.source==="program" && g.planId===plan.id && g.type==="activities"?{...g,targetValue:total}:g);
  return {data,summary};
}

export function updateSessionStatus(row, input, premium, now = new Date()) {
  const data = decodeAccount(row, premium, now);
  const session = data.plan?.weeks.flatMap(week=>week.sessions).find(s=>s.kind==="ride" && s.id===input.sessionId);
  if (!session || typeof input.missed !== "boolean") throw new HttpError(422,"Séance ou statut invalide.");
  if (data.completed.some(a=>a.sessionId===session.id)) throw new HttpError(409,"Modifie d’abord la sortie associée à cette séance.");
  const missed = new Set(data.plan.missed || []);
  if (input.missed) missed.add(session.id); else missed.delete(session.id);
  data.plan.missed = [...missed];
  data.plan = refreshProgram(data.plan, data.completed, now,data.schedule);
  return data;
}

export function accountUpdateStatement(db, row, next) {
  const columns = [
    limitColumn(next.profile, "le profil"), next.plan ? limitColumn(next.plan, "le cycle") : null,
    limitColumn(next.planArchives, "les programmes archivés"), limitColumn(next.completed, "les sorties"),
    limitColumn(next.goals, "les objectifs"), limitColumn(next.schedule || {}, "le calendrier")
  ];
  const encoder = new TextEncoder();
  if (columns.reduce((sum, value) => sum + (value ? encoder.encode(value).length : 0), 0) > 1_750_000) {
    throw new HttpError(422, "La limite de stockage de ton compte est atteinte. Télécharge une sauvegarde avant de retirer des données.");
  }
  return db.prepare(
    "UPDATE training_accounts SET profile=?, active_plan=?, archived_plans=?, activities=?, goals=?, scheduled_sessions=?, free_plan_used=?, revision=revision+1, updated_at=? WHERE user_id=? AND revision=?"
  ).bind(...columns, Number(next.freePlanUsed), Date.now(), row.user_id, row.revision);
}
