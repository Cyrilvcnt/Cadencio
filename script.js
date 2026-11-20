(() => {
  const STORAGE_KEY = "velopulse_local_v7";
  const USERS_KEY = "velopulse_local_users_v7";
  const SESSION_KEY = "velopulse_local_session_v7";

  const PAGE_NAMES = {
    dashboard: "Accueil",
    programme: "Programme",
    builder: "Créer un programme",
    progression: "Progression",
    activites: "Mes activités",
    premium: "Premium",
    profil: "Profil"
  };

  const DAYS = [
    "Lundi",
    "Mardi",
    "Mercredi",
    "Jeudi",
    "Vendredi",
    "Samedi",
    "Dimanche"
  ];

  const DEFAULTS = {
    profile: {
      name: "",
      gender: "",
      discipline: "route",
      onboardingComplete: false,
      level: "occasionnel",
      goal: "endurance",
      generalGoal: "endurance",
      goalMode: "progress",
      targetType: "distance",
      targetDescription: "",
      timelineMode: "weeks",
      planWeeks: 8,
      deadlineDate: "",
      frequency: 3,
      duration: 60,
      availability: "week"
    },
    premium: false,
    goals: [],
    completed: [],
    plan: null
  };

  let currentUser = null;
  let state = loadState();
  let toastTimer = null;
  let loadingTimer = null;
  let modalAction = null;
  let selectedProgramWeek = 1;
  let serverSyncTimer = null;
  let serverSyncBusy = false;
  let serverSyncAgain = false;
  let authMode = "register";
  let dataFileHandle = null;
  let dataFileWriteTimer = null;
  let dataFileWriteQueue = Promise.resolve();
  const DATA_FILE_DB = "velopulse_file_access_v1";

  // ---------------------------------------------------------------------------
  // Stockage et utilitaires
  // ---------------------------------------------------------------------------

  function normaliseStoredState(saved) {
    if (!saved || typeof saved !== "object") return structuredClone(DEFAULTS);
    return {
      ...structuredClone(DEFAULTS),
      ...saved,
      profile: { ...DEFAULTS.profile, ...(saved.profile || {}) },
      goals: Array.isArray(saved.goals) ? saved.goals : [],
      completed: Array.isArray(saved.completed)
        ? saved.completed.map((item, index) => ({ ...item, id: item.id || `activity-${index + 1}` }))
        : [],
      planArchives: Array.isArray(saved.planArchives) ? saved.planArchives : []
    };
  }

  function loadState() {
    return structuredClone(DEFAULTS);
  }

  // En mode sans serveur, les données restent dans ce navigateur.
  // Il ne s'agit pas d'un compte cloud ni d'une authentification publique.
  async function syncAccountData() {
    return true;
  }

  function save() {
    if (!currentUser) return;
    try {
      localStorage.setItem(`${STORAGE_KEY}_${currentUser.id}`, JSON.stringify(state));
      queueDataFileWrite();
    } catch (error) {
      console.error("Impossible d'enregistrer les données locales :", error);
    }
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function clamp(value, minimum, maximum) {
    const number = Number(value);

    if (!Number.isFinite(number)) {
      return minimum;
    }

    return Math.min(maximum, Math.max(minimum, number));
  }

  function toast(message) {
    const element = document.getElementById("toast");
    element.textContent = message;
    element.classList.add("show");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      element.classList.remove("show");
    }, 3000);
  }

  function showModal(title, text, confirmLabel = null, action = null) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-text").textContent = text;

    modalAction = action;

    const confirmButton = document.getElementById("modal-confirm");
    confirmButton.style.display = confirmLabel ? "inline-flex" : "none";
    confirmButton.textContent = confirmLabel || "Confirmer";

    document.getElementById("modal-backdrop").classList.add("show");
  }

  function closeMobileMenu() {
    const shell = document.querySelector(".app-shell");
    const menuButton = document.getElementById("mobile-menu-button");
    if (!shell || !menuButton) return;
    shell.classList.remove("menu-open");
    document.body.classList.remove("mobile-menu-open");
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.setAttribute("aria-label", "Ouvrir le menu");
  }

  const mobileMenuButton = document.getElementById("mobile-menu-button");
  const menuBackdrop = document.getElementById("menu-backdrop");
  const appShell = document.querySelector(".app-shell");

  mobileMenuButton?.addEventListener("click", () => {
    const isOpen = appShell.classList.toggle("menu-open");
    document.body.classList.toggle("mobile-menu-open", isOpen);
    mobileMenuButton.setAttribute("aria-expanded", String(isOpen));
    mobileMenuButton.setAttribute("aria-label", isOpen ? "Fermer le menu" : "Ouvrir le menu");
  });

  menuBackdrop?.addEventListener("click", closeMobileMenu);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMobileMenu();
  });

  function navigate(page) {
    if (!PAGE_NAMES[page]) {
      return;
    }
    closeMobileMenu();

    document.querySelectorAll(".page").forEach(element => {
      element.classList.toggle("active", element.id === `page-${page}`);
    });

    document.querySelectorAll(".nav-item").forEach(element => {
      element.classList.toggle("active", element.dataset.page === page);
    });

    document.getElementById("breadcrumb").textContent = PAGE_NAMES[page];
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderPage(page);
  }

  function weekKey(date = new Date()) {
    const monday = new Date(date);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday.toISOString().slice(0, 10);
  }

  function getAllSessions() {
    if (Array.isArray(state.plan?.weeks)) {
      return state.plan.weeks.flatMap(week => week.sessions || []);
    }

    return Array.isArray(state.plan?.sessions) ? state.plan.sessions : [];
  }

  function getWeekSessions(weekNumber) {
    const week = state.plan?.weeks?.find(item => item.weekNumber === Number(weekNumber));
    return week?.sessions || [];
  }

  function getObjectiveTitle(profile = state.profile) {
    if (profile.goalMode === "target") {
      return profile.targetDescription || "Préparer mon objectif";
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

  function getObjectiveDescription(profile = state.profile) {
    if (profile.goalMode === "target") {
      const typeLabels = {
        distance: "Distance à parcourir",
        event: "Randonnée ou événement",
        duration: "Durée de sortie souhaitée",
        regularity: "Rythme de sorties souhaité",
        other: "Autre objectif"
      };

      const timeline = profile.timelineMode === "date" && profile.deadlineDate
        ? `Échéance : ${new Date(`${profile.deadlineDate}T12:00:00`).toLocaleDateString("fr-FR")}.`
        : `Durée prévue : ${profile.planWeeks} semaines.`;

      return `${typeLabels[profile.targetType] || "Objectif personnel"}. ${timeline}`;
    }

    return `Programme de ${profile.planWeeks} semaines pour ${getObjectiveTitle(profile).toLowerCase()}.`;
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

  // ---------------------------------------------------------------------------
  // Générateur local de secours
  // ---------------------------------------------------------------------------
  // Il permet de tester le site sans serveur IA. Lorsque le serveur est
  // configuré, le formulaire utilise la réponse du modèle à la place.

  function makeDemoPlan(profile) {
    const weekCount = clamp(profile.planWeeks, 2, 16);
    const weeklySlots = clamp(profile.frequency, 1, 7);
    const rideSlots = Math.min(weeklySlots, 4);
    const recoverySlots = weeklySlots - rideSlots;
    const requestedDuration = clamp(profile.duration, 30, 210);
    const maximumDuration = getMaximumRideDuration(profile.level);
    const baseDuration = Math.min(requestedDuration, maximumDuration);

    // Les séances ne sont pas assignées à un jour précis : l'utilisateur
    // les place librement selon sa semaine et ses disponibilités.
    const weeks = [];

    for (let weekNumber = 1; weekNumber <= weekCount; weekNumber += 1) {
      const weeklyProgression = Math.min(15, Math.floor((weekNumber - 1) / 2) * 5);
      const currentDuration = Math.min(
        maximumDuration,
        baseDuration + weeklyProgression
      );

      const sessions = [];

      for (let index = 0; index < weeklySlots; index += 1) {
        const day = "À placer librement";
        const isRecovery = index >= rideSlots;
        const sessionId = `velopulse-w${weekNumber}-s${index + 1}`;

        if (isRecovery) {
          sessions.push({
            id: sessionId,
            weekNumber,
            day,
            kind: "recovery",
            title: "Repos et récupération",
            short: "Laisser le temps au corps de récupérer",
            duration: 0,
            intensity: "Repos",
            desc: "Pas de sortie vélo à effectuer aujourd'hui. Profite de cette journée pour récupérer. Une journée sans entraînement fait partie du programme.",
            goalNote: "La récupération permet de garder un rythme équilibré.",
            segments: []
          });

          continue;
        }

        const rideTypes = [
          {
            title: "Endurance confortable",
            short: "Une sortie facile et régulière",
            description: "Roule à une allure confortable, qui permet de parler en phrases complètes."
          },
          {
            title: "Aisance et souplesse",
            short: "Retrouver de bonnes sensations",
            description: "Garde une allure facile et cherche un pédalage fluide, sans accélération forcée."
          },
          {
            title: "Sortie d'endurance",
            short: "Construire une habitude durable",
            description: "Choisis un parcours adapté et conserve un effort facile à modéré."
          },
          {
            title: "Sortie libre",
            short: "Rouler à ton rythme",
            description: "Profite d'un itinéraire connu et adapté, sans rechercher la vitesse."
          }
        ];

        const rideType = rideTypes[index % rideTypes.length];
        const rideDuration = Math.max(20, currentDuration - (index === 0 ? 0 : 5));
        const warmup = Math.max(5, Math.round(rideDuration * 0.2));
        const cooldown = Math.max(5, Math.round(rideDuration * 0.15));
        const mainPart = Math.max(5, rideDuration - warmup - cooldown);

        sessions.push({
          id: sessionId,
          weekNumber,
          day,
          kind: "ride",
          title: rideType.title,
          short: rideType.short,
          duration: rideDuration,
          intensity: "Facile à modérée",
          desc: rideType.description,
          goalNote: `Semaine ${weekNumber} : privilégie la régularité et les sensations plutôt que la performance.`,
          segments: [
            {
              name: "Mise en route",
              minutes: warmup,
              instruction: "Commence très tranquillement et augmente progressivement le rythme."
            },
            {
              name: "Sortie principale",
              minutes: mainPart,
              instruction: "Reste à une intensité confortable. Tu dois pouvoir parler sans être essoufflé."
            },
            {
              name: "Retour au calme",
              minutes: cooldown,
              instruction: "Ralentis progressivement avant de terminer la sortie."
            }
          ]
        });
      }

      const focus = weekNumber === 1
        ? "Trouver un rythme confortable et prendre ses repères."
        : weekNumber === weekCount
          ? "Consolider les acquis et arriver reposé à la fin du programme."
          : "Faire évoluer le programme progressivement, sans augmenter toutes les séances à la fois.";

      weeks.push({
        weekNumber,
        focus,
        sessions
      });
    }

    let summary = `${weekCount} semaines avec ${rideSlots} sortie${rideSlots > 1 ? "s" : ""} vélo au maximum par semaine.`;

    if (recoverySlots > 0) {
      summary += ` Les ${recoverySlots} autre${recoverySlots > 1 ? "s" : ""} créneau${recoverySlots > 1 ? "x" : ""} sont consacrés au repos.`;
    }

    if (requestedDuration > maximumDuration) {
      summary += " La durée demandée est élevée par rapport au niveau renseigné : le programme de démonstration reste volontairement plus prudent.";
    }

    return {
      id: `plan-${Date.now()}`,
      createdAt: new Date().toISOString(),
      title: getObjectiveTitle(profile),
      summary,
      weeks,
      generatedBy: "demo"
    };
  }

  function normaliseAiPlan(result, profile) {
    const fallback = makeDemoPlan(profile);
    const receivedWeeks = Array.isArray(result?.weeks) ? result.weeks : [];
    const rideSlots = Math.min(Number(profile.frequency), 4);
    const maximumDuration = getMaximumRideDuration(profile.level);

    const weeks = fallback.weeks.map((fallbackWeek, weekIndex) => {
      const receivedWeek = receivedWeeks[weekIndex] || {};
      const receivedSessions = Array.isArray(receivedWeek.sessions)
        ? receivedWeek.sessions
        : [];

      const sessions = fallbackWeek.sessions.map((fallbackSession, sessionIndex) => {
        const received = receivedSessions[sessionIndex];

        if (!received || typeof received !== "object") {
          return fallbackSession;
        }

        const isRecoverySlot = sessionIndex >= rideSlots;
        const kind = isRecoverySlot || received.kind === "recovery"
          ? "recovery"
          : "ride";
        const segments = Array.isArray(received.segments)
          ? received.segments.slice(0, 5).map(segment => ({
              name: String(segment.name || "Étape"),
              minutes: clamp(segment.minutes, 0, 180),
              instruction: String(segment.instruction || "Adapte cette étape à tes sensations.")
            }))
          : fallbackSession.segments;

        return {
          ...fallbackSession,
          day: "À placer librement",
          kind,
          title: String(received.title || fallbackSession.title),
          short: String(received.short || fallbackSession.short),
          duration: kind === "recovery"
            ? 0
            : clamp(received.duration, 20, maximumDuration),
          intensity: kind === "recovery"
            ? "Repos"
            : "Facile à modérée",
          desc: String(received.desc || fallbackSession.desc),
          goalNote: String(received.goalNote || fallbackSession.goalNote),
          segments: kind === "recovery" ? [] : segments
        };
      });

      return {
        weekNumber: weekIndex + 1,
        focus: String(receivedWeek.focus || fallbackWeek.focus),
        sessions
      };
    });

    return {
      id: `plan-${Date.now()}`,
      createdAt: new Date().toISOString(),
      title: String(result?.title || getObjectiveTitle(profile)),
      summary: String(result?.summary || getObjectiveDescription(profile)),
      weeks,
      generatedBy: "ai"
    };
  }

  function addGoalDay(plan, profile) {
    if (!plan || profile.goalMode !== "target" || !Array.isArray(plan.weeks) || !plan.weeks.length) {
      return plan;
    }

    const finalWeek = plan.weeks[plan.weeks.length - 1];
    if (!finalWeek || (finalWeek.sessions || []).some(session => session.kind === "event")) return plan;

    const goalDate = profile.timelineMode === "date" && profile.deadlineDate
      ? profile.deadlineDate
      : (() => {
          const date = new Date(plan.createdAt || Date.now());
          date.setDate(date.getDate() + Number(profile.planWeeks || plan.weeks.length) * 7);
          return formatDateForInput(date);
        })();

    finalWeek.sessions.push({
      id: `goal-day-${plan.id}`,
      weekNumber: finalWeek.weekNumber,
      day: "Jour J",
      kind: "event",
      title: "Jour J — réalisation de ton objectif",
      short: profile.targetDescription || "Ton objectif final",
      duration: 0,
      intensity: "Ton rendez-vous",
      desc: "C'est le moment prévu pour réaliser ton objectif. Garde une organisation confortable, respecte les conditions de sécurité et adapte ton projet à la météo, à ton état de forme et aux conseils de ton encadrement.",
      goalNote: `Date prévue : ${new Date(`${goalDate}T12:00:00`).toLocaleDateString("fr-FR")}. Le but est d'arriver reposé, pas de rattraper des séances manquées.`,
      segments: []
    });
    plan.goalDate = goalDate;
    plan.goalDayCompleted = false;
    plan.summary = `${plan.summary || ""} La dernière étape est ton Jour J : ${new Date(`${goalDate}T12:00:00`).toLocaleDateString("fr-FR")}.`.trim();
    return plan;
  }

  // Migration des programmes créés avec la première version du site.
  function migrateOldPlan() {
    if (state.plan && !Array.isArray(state.plan.weeks)) {
      const oldSessions = Array.isArray(state.plan.sessions)
        ? state.plan.sessions
        : [];

      state.plan.weeks = [{
        weekNumber: 1,
        focus: "Programme précédent conservé. Tu peux créer un nouveau cycle pour profiter de la planification sur plusieurs semaines.",
        sessions: oldSessions.map((session, index) => ({
          ...session,
          id: session.id || `old-session-${index + 1}`,
          weekNumber: 1,
          kind: "ride",
          intensity: "Facile à modérée",
          segments: Array.isArray(session.segments)
            ? session.segments.map(segment => ({
                name: segment[0],
                minutes: Number.parseInt(segment[1], 10) || 0,
                instruction: segment[2]
              }))
            : []
        }))
      }];

      state.plan.title = state.plan.title || getObjectiveTitle(state.profile);
      state.plan.summary = state.plan.summary || "Ancien programme conservé.";
      state.plan.generatedBy = "legacy";
      save();
    }
  }

  migrateOldPlan();


  // ---------------------------------------------------------------------------
  // Affichage des différentes pages
  // ---------------------------------------------------------------------------

  function isDone(session) {
    return state.completed.some(item => item.sessionId === session.id);
  }

  function dateInLastDays(isoDate, days) {
    const date = new Date(isoDate);

    return !Number.isNaN(date.getTime()) &&
      (Date.now() - date.getTime()) / 86400000 < days;
  }

  function recentCompleted(days = 7) {
    return state.completed.filter(item => dateInLastDays(item.date, days));
  }

  function visibleActivities() {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - (state.premium ? 12 : 1));
    return [...state.completed]
      .filter(item => new Date(item.date) >= cutoff)
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  function averageMetric(items, field) {
    const values = items
      .filter(item => item[field] !== null && item[field] !== undefined && item[field] !== "")
      .map(item => ({
        value: Number(item[field]),
        weight: Math.max(1, Number(item.duration) || 1)
      }))
      .filter(item => Number.isFinite(item.value) && item.value >= 0);
    if (!values.length) return null;
    const weightedTotal = values.reduce((total, item) => total + item.value * item.weight, 0);
    const totalWeight = values.reduce((total, item) => total + item.weight, 0);
    return weightedTotal / totalWeight;
  }

  function getTrainingMetrics() {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 12);
    const items = state.completed.filter(item => new Date(item.date) >= cutoff);
    const totalDistance = distanceFrom(items);
    const totalDuration = minutesFrom(items);
    return {
      sampleSize: items.length,
      averageSpeed: totalDuration > 0 ? totalDistance / (totalDuration / 60) : null,
      averageHeartRate: averageMetric(items, "averageHeartRate"),
      averageCadence: averageMetric(items, "averageCadence"),
      averagePower: averageMetric(items, "averagePower"),
      averageElevation: averageMetric(items, "elevationGain"),
      averageCalories: averageMetric(items, "calories")
    };
  }

  function metricText(value, suffix, decimals = 0) {
    return value === null || value === undefined || !Number.isFinite(Number(value))
      ? "—"
      : `${Number(value).toLocaleString("fr-FR", { maximumFractionDigits: decimals })}${suffix}`;
  }

  function goalCurrentValue(goal) {
    const start = goal.createdAt ? new Date(goal.createdAt) : new Date(0);
    const entries = state.completed.filter(item => new Date(item.date) >= start);
    if (goal.type === "distance") return distanceFrom(entries);
    if (goal.type === "hours") return minutesFrom(entries) / 60;
    return entries.length;
  }

  function goalUnit(type) {
    return type === "distance" ? "km" : type === "hours" ? "h" : "sorties";
  }

  function renderGoals() {
    const container = document.getElementById("dashboard-goals");
    if (!container) return;
    const limit = state.premium ? 10 : 1;
    const addButton = document.querySelector("[data-add-goal]");
    if (addButton) {
      addButton.disabled = state.goals.length >= limit;
      addButton.title = addButton.disabled
        ? "Un seul objectif est disponible avec l'offre gratuite."
        : "Ajouter un objectif";
    }

    if (!state.goals.length) {
      container.innerHTML = `<div class="goal-empty">Tu n'as pas encore ajouté d'objectif personnel. ${state.premium ? "Tu peux en suivre plusieurs en parallèle." : "L'offre gratuite permet d'en suivre un."}</div>`;
      return;
    }

    container.innerHTML = state.goals.map(goal => {
      const current = goalCurrentValue(goal);
      const target = Number(goal.targetValue) || 0;
      const progress = target > 0 ? Math.min(100, current / target * 100) : 0;
      const unit = goalUnit(goal.type);
      const currentText = goal.type === "distance"
        ? `${current.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${unit}`
        : goal.type === "hours"
          ? `${current.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${unit}`
          : `${current} ${unit}`;
      const targetText = target > 0 ? `${target.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${unit}` : "Suivi libre";
      const deadline = goal.deadline
        ? ` · Échéance ${new Date(`${goal.deadline}T12:00:00`).toLocaleDateString("fr-FR")}`
        : "";
      return `
        <article class="goal-card">
          <div class="goal-card-head">
            <div><h3>${escapeHtml(goal.title)}</h3><small>${goal.source === "program" ? "Objectif du programme" : "Objectif personnel"}${deadline}</small></div>
            <button class="goal-delete" data-delete-goal="${escapeHtml(goal.id)}" type="button" aria-label="Supprimer cet objectif">Retirer</button>
          </div>
          ${target > 0 ? `<div class="goal-progress-track"><span style="width:${progress}%"></span></div>` : ""}
          <div class="goal-card-footer"><span>${currentText} réalisés</span><strong>${targetText}</strong></div>
        </article>
      `;
    }).join("");
  }

  function syncProgramGoal(profile) {
    const parsedDistance = profile.goalMode === "target" && profile.targetType === "distance"
      ? String(profile.targetDescription || "").match(/(\d+(?:[.,]\d+)?)/)
      : null;
    const sessionTarget = getAllSessions().filter(session => session.kind === "ride").length;
    const goal = {
      id: state.goals.find(item => item.source === "program")?.id || `goal-program-${Date.now()}`,
      title: getObjectiveTitle(profile),
      type: parsedDistance ? "distance" : "activities",
      targetValue: parsedDistance ? Number(parsedDistance[1].replace(",", ".")) : sessionTarget,
      deadline: profile.timelineMode === "date" ? profile.deadlineDate : (state.plan?.goalDate || ""),
      createdAt: state.plan?.createdAt || new Date().toISOString(),
      source: "program"
    };
    const existingIndex = state.goals.findIndex(item => item.source === "program");
    if (existingIndex >= 0) {
      state.goals[existingIndex] = { ...state.goals[existingIndex], ...goal };
    } else if (state.goals.length < (state.premium ? 10 : 1)) {
      state.goals.push(goal);
    }
  }

  function minutesFrom(items) {
    return items.reduce((total, item) => total + (Number(item.duration) || 0), 0);
  }

  function distanceFrom(items) {
    return items.reduce((total, item) => total + (Number(item.distance) || 0), 0);
  }

  function averageSpeed(items) {
    const hours = minutesFrom(items) / 60;
    return hours > 0 ? distanceFrom(items) / hours : null;
  }

  function formatDistance(distance) {
    return `${Number(distance || 0).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`;
  }

  function formatSpeed(speed) {
    return speed === null || !Number.isFinite(speed)
      ? "—"
      : `${speed.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km/h`;
  }

  function renderIdentity() {
    const name = state.profile.name || "Ton prénom";
    const initial = (name.trim()[0] || "V").toUpperCase();

    document.getElementById("side-name").textContent = name;
    document.getElementById("top-name").textContent = name;
    document.getElementById("side-tier-label").textContent = state.premium ? "Premium · aperçu" : "Offre gratuite";
    document.getElementById("side-avatar").textContent = initial;
    document.getElementById("top-avatar").textContent = initial;

    document.getElementById("stat-tier").textContent = state.premium ? "Premium actif" : "Offre gratuite";
    document.getElementById("profile-tier").textContent = state.premium ? "Premium · aperçu" : "Gratuite";
    document.getElementById("profile-email").textContent = currentUser?.email || "—";
    document.getElementById("premium-status").textContent = state.premium
      ? "Aperçu Premium activé sur ton compte de démonstration."
      : "";
    document.getElementById("free-ad-banner").hidden = state.premium;
    const sidePremiumPanel = document.querySelector(".side-premium");
    if (sidePremiumPanel) sidePremiumPanel.hidden = state.premium;


  }

  function renderDashboard() {
    const recent = recentCompleted();
    const weekSessions = getWeekSessions(selectedProgramWeek || 1).filter(session => session.kind === "ride");
    const upcoming = weekSessions.slice(0, 4);

    document.getElementById("stat-sessions").textContent = recent.length;
    document.getElementById("stat-distance").textContent = formatDistance(distanceFrom(recent));
    document.getElementById("stat-minutes").textContent = `${minutesFrom(recent)} min`;
    document.getElementById("stat-planned").textContent = weekSessions.length;
    document.getElementById("stat-speed").textContent = formatSpeed(averageSpeed(recent));
    document.getElementById("stat-plan").textContent = state.plan ? "Actif" : "À créer";

    const mainAction = document.getElementById("dashboard-main-action");
    const heroTitle = document.getElementById("dashboard-hero-title");
    if (state.plan) {
      mainAction.dataset.page = "programme";
      mainAction.innerHTML = `Voir mon programme
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 5l7 7-7 7"></path></svg>`;
      heroTitle.textContent = `Ton programme est prêt${state.profile.name ? `, ${state.profile.name}` : ""}.`;
    } else {
      mainAction.dataset.page = "builder";
      mainAction.innerHTML = `Créer mon entraînement
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 5l7 7-7 7"></path></svg>`;
      heroTitle.textContent = "Chaque sortie te fait avancer.";
    }

    const list = document.getElementById("dashboard-sessions");
    if (!upcoming.length) {
      list.innerHTML = `<div class="empty-note">Aucune séance dans ton programme pour le moment. Tu peux en créer une depuis l'onglet Créer.</div>`;
    } else {
      list.innerHTML = upcoming.map((session, index) => {
        const done = isDone(session);
        return `
          <div class="session-row ${done ? "completed" : ""}">
            <div class="session-day"><b>${done ? "✓" : String(index + 1).padStart(2, "0")}</b><small>${session.duration} min</small></div>
            <div class="session-info"><strong>${escapeHtml(session.title)}</strong><small>${escapeHtml(session.short)}</small></div>
            ${done
              ? `<span class="status-pill done">Validée</span>`
              : `<button class="btn outline small" data-complete="${escapeHtml(session.id)}" type="button">Valider</button>`}
          </div>
        `;
      }).join("");
    }

    const recentActivities = visibleActivities().slice(0, 3);
    document.getElementById("dashboard-activity-range").textContent = state.premium
      ? "Tes sorties des 12 derniers mois"
      : "Tes sorties du dernier mois";
    const recentContainer = document.getElementById("dashboard-recent-activities");
    if (!recentActivities.length) {
      recentContainer.innerHTML = `<div class="empty-note">Tes sorties récentes apparaîtront ici après leur enregistrement.</div>`;
    } else {
      recentContainer.innerHTML = recentActivities.map(item => `
        <div class="recent-activity-mini">
          <div class="recent-activity-dot">✓</div>
          <div class="session-info"><strong>${escapeHtml(item.title)}</strong><small>${new Date(item.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} · ${formatDistance(item.distance)} · ${formatSpeed(item.averageSpeed)}</small></div>
        </div>
      `).join("");
    }
    renderGoals();
  }

  function renderProgramme() {
    const weeks = Array.isArray(state.plan?.weeks) ? state.plan.weeks : [];
    const weekSelect = document.getElementById("programme-week-select");
    if (!state.plan || !weeks.length) {
      document.getElementById("programme-objective-title").textContent = "Ton premier programme t'attend";
      document.getElementById("programme-objective-summary").textContent = "Définis ton cap, ton rythme et tes disponibilités pour construire un cycle adapté.";
      document.getElementById("goal-progress").hidden = true;
      document.getElementById("programme-duration-chip").textContent = "Aucun cycle actif";
      document.getElementById("programme-frequency-chip").textContent = "À personnaliser";
      document.getElementById("programme-level-chip").textContent = "Profil prêt";
      document.getElementById("programme-source-chip").textContent = "Pas encore créé";
      document.getElementById("programme-summary").textContent = "Ton programme apparaîtra ici une fois créé.";
      document.getElementById("programme-week-focus").textContent = "Commence par choisir un objectif et le rythme qui te convient.";
      weekSelect.innerHTML = "";
      weekSelect.disabled = true;
      document.getElementById("programme-list").innerHTML = `<div class="programme-empty"><div class="programme-empty-mark">↗</div><h3>Pas encore de programme</h3><p>Quelques informations suffisent pour préparer tes prochaines semaines. Les séances seront à placer librement selon tes disponibilités.</p><button class="btn" type="button" data-page="builder">Créer mon programme</button></div>`;
      return;
    }
    weekSelect.disabled = false;
    const weekNumbers = weeks.map(week => week.weekNumber);

    if (!weekNumbers.includes(selectedProgramWeek)) selectedProgramWeek = weekNumbers[0] || 1;
    weekSelect.innerHTML = weeks.map(week => `<option value="${week.weekNumber}">Semaine ${week.weekNumber}</option>`).join("");
    weekSelect.value = String(selectedProgramWeek);

    const selectedWeek = weeks.find(week => week.weekNumber === selectedProgramWeek) || weeks[0];
    if (!selectedWeek) return;
    const ridingSessions = selectedWeek.sessions.filter(session => session.kind === "ride");
    const recoverySessions = selectedWeek.sessions.filter(session => session.kind === "recovery");
    const goalDaySessions = selectedWeek.sessions.filter(session => session.kind === "event");

    document.getElementById("programme-objective-title").textContent = state.plan.title || getObjectiveTitle();
    document.getElementById("programme-objective-summary").textContent = state.plan.summary || getObjectiveDescription();

    const goalProgress = document.getElementById("goal-progress");
    if (state.profile.goalMode === "target") {
      const allRides = getAllSessions().filter(session => session.kind === "ride");
      const completedRides = allRides.filter(session => isDone(session)).length;
      const percentage = allRides.length ? Math.min(100, completedRides / allRides.length * 100) : 0;
      const goalDateLabel = state.plan.goalDate
        ? ` · Jour J ${new Date(`${state.plan.goalDate}T12:00:00`).toLocaleDateString("fr-FR")}`
        : "";
      goalProgress.hidden = false;
      document.getElementById("goal-progress-label").textContent = `${completedRides} / ${allRides.length} séances · ${Math.round(percentage)} %${goalDateLabel}`;
      document.getElementById("goal-progress-bar").style.width = `${percentage}%`;
    } else {
      goalProgress.hidden = true;
      document.getElementById("goal-progress-bar").style.width = "0%";
    }

    document.getElementById("programme-duration-chip").textContent = `${weeks.length} semaines`;
    document.getElementById("programme-frequency-chip").textContent = `${ridingSessions.length} sortie${ridingSessions.length > 1 ? "s" : ""} / semaine`;
    const levelLabels = { debutant: "Débutant", occasionnel: "De temps en temps", regulier: "Régulier", tres_regulier: "Très régulier" };
    document.getElementById("programme-level-chip").textContent = levelLabels[state.profile.level] || "Niveau personnalisé";
    document.getElementById("programme-source-chip").textContent = state.plan.generatedBy === "ai" ? "Créé avec l'IA" : "Programme de démonstration";
    document.getElementById("programme-summary").textContent = `${ridingSessions.length} sortie${ridingSessions.length > 1 ? "s" : ""} à placer librement${recoverySessions.length ? ` · ${recoverySessions.length} créneau${recoverySessions.length > 1 ? "x" : ""} de récupération` : ""}`;
    document.getElementById("programme-week-focus").textContent = `Objectif de la semaine ${selectedWeek.weekNumber} : ${selectedWeek.focus}`;

    let rideNumber = 0;
    const container = document.getElementById("programme-list");
    if (!selectedWeek.sessions.length) {
      container.innerHTML = `<div class="empty-note">Aucune séance n'est disponible pour cette semaine.</div>`;
      return;
    }

    container.innerHTML = selectedWeek.sessions.map((session, index) => {
      const done = session.kind === "event" ? Boolean(state.plan.goalDayCompleted) : isDone(session);
      const completedEntry = state.completed.find(item => item.sessionId === session.id);
      const recovery = session.kind === "recovery";
      const eventDay = session.kind === "event";
      if (!recovery && !eventDay) rideNumber += 1;
      const label = eventDay ? "Jour J" : recovery ? "Récupération" : `Sortie ${rideNumber}`;
      const segmentsHtml = eventDay
        ? "Prends le temps de vérifier ton organisation et les conditions avant de partir. Le jour J doit rester adapté à ton état de forme."
        : recovery
          ? "Ce créneau est prévu pour récupérer. Aucune sortie vélo n'est nécessaire."
          : (session.segments || []).map(segment => `<strong>${escapeHtml(segment.name)} · ${segment.minutes} min</strong> — ${escapeHtml(segment.instruction)}`).join("<br>");
      return `
        <article class="session-card ${recovery ? "recovery-card" : ""} ${eventDay ? "goal-day-card" : ""} ${done ? "completed" : ""}">
          <div class="session-number">${done ? "✓" : String(index + 1).padStart(2, "0")}</div>
          <div>
            ${eventDay ? '<span class="goal-day-badge">ÉTAPE FINALE</span>' : ""}
            <h3>${escapeHtml(session.title)}</h3>
            <p>${escapeHtml(session.desc)}</p>
            <div class="chips">
              <span class="chip">${label}</span>
              <span class="chip">${recovery ? "Repos" : eventDay ? "Objectif final" : `${session.duration} min`}</span>
              <span class="chip">${escapeHtml(session.intensity || "Effort facile")}</span>
            </div>
            <div class="notice" style="margin:9px 0 0">${escapeHtml(session.goalNote || "")}</div>
            <div class="session-detail" id="detail-${escapeHtml(session.id)}">
              <strong>${eventDay ? "Ton Jour J" : recovery ? "Récupération" : "Déroulé conseillé"}</strong><br>${segmentsHtml}
            </div>
            ${done && eventDay ? '<div class="completed-summary">Objectif marqué comme réalisé. Bravo pour le chemin parcouru !</div>' : ""}
            ${done && completedEntry ? `<div class="completed-summary">Sortie validée : ${formatDistance(completedEntry.distance)} · ${completedEntry.duration} min · ${formatSpeed(completedEntry.averageSpeed)}</div>` : ""}
          </div>
          <div class="session-actions">
            <span class="status-pill ${done ? "done" : ""}">${eventDay ? done ? "Réalisé" : "À venir" : recovery ? "Repos prévu" : done ? "Validée" : "À faire"}</span>
            <button class="detail-toggle" data-detail="${escapeHtml(session.id)}" type="button">Détails ↓</button>
            ${eventDay ? `<button class="btn small ${done ? "secondary" : "outline"}" data-mark-goal-day type="button">${done ? "Annuler la validation" : "J'ai réalisé mon objectif"}</button>` : recovery ? "" : `<button class="btn small ${done ? "secondary" : "outline"}" data-complete="${escapeHtml(session.id)}" type="button">${done ? "Modifier la sortie" : "Valider / enregistrer"}</button>`}
          </div>
        </article>
      `;
    }).join("");
    document.getElementById("stat-planned").textContent = getWeekSessions(selectedProgramWeek || 1).filter(session => session.kind === "ride").length;
  }

  function renderProgress() {
    const weeks = [];

    for (let index = 3; index >= 0; index -= 1) {
      const start = new Date();
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - index * 7);
      start.setHours(0, 0, 0, 0);

      const end = new Date(start);
      end.setDate(end.getDate() + 7);

      const entries = state.completed.filter(item => {
        const date = new Date(item.date);
        return date >= start && date < end;
      });

      weeks.push({
        label: start.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }),
        minutes: minutesFrom(entries),
        count: entries.length
      });
    }

    const maximum = Math.max(60, ...weeks.map(week => week.minutes));

    document.getElementById("progress-chart").innerHTML = weeks.map(week => `
      <div class="chart-col">
        <strong>${week.minutes} min</strong>
        <div class="bar-track">
          <div class="bar-fill" style="height:${Math.max(2, week.minutes / maximum * 100)}%"></div>
        </div>
        <small>${week.label}</small>
      </div>
    `).join("");

    const recent = recentCompleted();

    document.getElementById("progress-summary").innerHTML = `
      <div class="summary-line">
        <span>Séances validées</span>
        <strong>${recent.length}</strong>
      </div>
      <div class="summary-line">
        <span>Distance parcourue</span>
        <strong>${formatDistance(distanceFrom(recent))}</strong>
      </div>
      <div class="summary-line">
        <span>Temps à vélo</span>
        <strong>${minutesFrom(recent)} min</strong>
      </div>
      <div class="summary-line">
        <span>Vitesse moyenne</span>
        <strong>${formatSpeed(averageSpeed(recent))}</strong>
      </div>
      <div class="summary-line">
        <span>Durée moyenne</span>
        <strong>${recent.length ? Math.round(minutesFrom(recent) / recent.length) : 0} min</strong>
      </div>
    `;

    document.getElementById("history-empty").style.display =
      state.completed.length ? "none" : "block";
    document.getElementById("history-count").textContent =
      `${state.completed.length} activité${state.completed.length > 1 ? "s" : ""}`;

    document.getElementById("chart-range").textContent = state.premium
      ? "4 dernières semaines"
      : "Aperçu 4 semaines";
  }

  function activityCardMarkup(item) {
    const dateLabel = new Date(item.date).toLocaleDateString("fr-FR", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
    const extras = [
      [item.averageHeartRate, " bpm", "FC moyenne"],
      [item.averageCadence, " tr/min", "Cadence moyenne"],
      [item.elevationGain, " m", "Dénivelé positif"],
      [item.averagePower, " W", "Puissance moyenne"],
      [item.calories, " kcal", "Calories indiquées"]
    ].filter(([value]) => value !== null && value !== undefined && value !== "");
    return `
      <article class="activity-card">
        <div class="activity-card-top">
          <div class="activity-card-title">
            <h3>${escapeHtml(item.title || "Sortie vélo")}</h3>
            <p>${escapeHtml(dateLabel)}${item.sessionId ? " · Séance du programme" : " · Sortie libre"}</p>
          </div>
          <span class="activity-date-badge">✓ Enregistrée</span>
        </div>
        <div class="activity-primary-metrics">
          <div class="activity-primary-metric"><strong>${formatDistance(item.distance)}</strong><span>Distance</span></div>
          <div class="activity-primary-metric"><strong>${Number(item.duration) || 0} min</strong><span>Temps réalisé</span></div>
          <div class="activity-primary-metric"><strong>${formatSpeed(item.averageSpeed)}</strong><span>Vitesse moyenne</span></div>
        </div>
        ${extras.length ? `<div class="activity-secondary-metrics">${extras.map(([value, suffix, label]) => `<div class="activity-secondary-metric"><strong>${metricText(Number(value), suffix)}</strong><span>${label}</span></div>`).join("")}</div>` : `<div class="empty-note">Aucune mesure complémentaire renseignée pour cette sortie.</div>`}
        <div class="activity-card-footer">
          <span class="activity-feeling">${escapeHtml(feelingLabel(item.feeling))}</span>
          <button class="btn outline small" data-edit-activity="${escapeHtml(item.id)}" type="button">Modifier la sortie</button>
        </div>
        ${item.notes ? `<p class="activity-card-notes">${escapeHtml(item.notes)}</p>` : ""}
      </article>
    `;
  }

  function renderActivities() {
    const visible = visibleActivities();
    const list = document.getElementById("activities-list");
    const rangeNote = state.premium ? "Historique visible : 12 derniers mois avec Premium." : "Historique visible : 1 mois avec l'offre gratuite.";
    document.getElementById("activities-period-note").textContent = rangeNote;
    document.getElementById("activities-count").textContent = `${visible.length} activité${visible.length > 1 ? "s" : ""}`;
    list.innerHTML = visible.length
      ? visible.map(activityCardMarkup).join("")
      : `<div class="empty-note">Aucune sortie sur cette période. Ajoute une activité ou enregistre une séance de ton programme.</div>`;

    const older = state.completed.filter(item => {
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - (state.premium ? 12 : 1));
      return new Date(item.date) < cutoff;
    }).length;
    const locked = document.getElementById("activities-locked-note");
    locked.hidden = !older;
    locked.textContent = state.premium
      ? `${older} activité(s) plus ancienne(s) que 12 mois restent conservées sur cet appareil, mais ne figurent pas dans cette vue.`
      : `${older} activité(s) plus ancienne(s) que 1 mois sont conservées sur cet appareil. L'aperçu Premium permet de consulter jusqu'à 12 mois d'historique.`;
  }

  function renderPremiumMetrics() {
    const summary = getTrainingMetrics();
    const metrics = [
      [summary.averagePower, " W", "Puissance moyenne", 0],
      [summary.averageHeartRate, " bpm", "FC moyenne", 0],
      [summary.averageCadence, " tr/min", "Cadence moyenne", 0],
      [summary.averageSpeed, " km/h", "Vitesse calculée", 1],
      [summary.averageElevation, " m", "Dénivelé moyen", 0]
    ];
    document.getElementById("premium-metrics-summary").innerHTML = metrics.map(([value, suffix, label, decimals]) => `
      <div class="premium-metric"><strong>${state.premium ? (value === null ? "—" : metricText(value, suffix, decimals)) : "Premium"}</strong><span>${label}</span></div>
    `).join("");

    const now = Date.now();
    const currentStart = now - 30 * 86400000;
    const previousStart = now - 60 * 86400000;
    const current = state.completed.filter(item => {
      const timestamp = new Date(item.date).getTime();
      return timestamp >= currentStart && timestamp <= now;
    });
    const previous = state.completed.filter(item => {
      const timestamp = new Date(item.date).getTime();
      return timestamp >= previousStart && timestamp < currentStart;
    });
    const comparison = [
      [current.length, previous.length, "Sorties enregistrées", ""],
      [distanceFrom(current), distanceFrom(previous), "Distance consignée", " km"],
      [minutesFrom(current) / 60, minutesFrom(previous) / 60, "Temps à vélo", " h"]
    ];
    document.getElementById("premium-monthly-report").innerHTML = comparison.map(([value, oldValue, label, suffix]) => {
      if (!state.premium) {
        return `<div class="premium-metric"><strong>Premium</strong><span>${label}</span></div>`;
      }
      const difference = Number(value) - Number(oldValue);
      const formatted = Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
      const previousFormatted = Number(oldValue).toLocaleString("fr-FR", { maximumFractionDigits: 1 });
      const comparisonLabel = oldValue === 0
        ? (value > 0 ? "Nouveau" : "Aucune sortie")
        : `${difference > 0 ? "+" : ""}${difference.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}${suffix} vs période précédente`;
      return `<div class="premium-metric"><strong>${formatted}${suffix}</strong><span>${label}</span><small style="display:block;margin-top:6px;color:#66816e;font-size:9px">Avant : ${previousFormatted}${suffix} · ${comparisonLabel}</small></div>`;
    }).join("");

    const note = document.getElementById("premium-metrics-note");
    if (!state.premium) {
      note.textContent = "Les mesures peuvent être enregistrées dans toutes les formules. Active l'aperçu Premium pour consulter leurs moyennes sur 12 mois.";
    } else if (!summary.sampleSize) {
      note.textContent = "Aucune activité n'est encore disponible pour calculer des moyennes. Ajoute tes sorties et renseigne les mesures fournies par ton compteur.";
    } else {
      note.textContent = `${summary.sampleSize} activité(s) des 12 derniers mois prises en compte. Les moyennes utilisent les durées réelles comme pondération lorsqu'une mesure est disponible.`;
    }
    document.getElementById("premium-monthly-note").textContent = state.premium
      ? "Comparaison des 30 derniers jours avec les 30 jours précédents. Ces chiffres décrivent ton historique et ne constituent pas une consigne d'entraînement."
      : "Le bilan détaillé et les comparaisons de périodes sont disponibles dans l'aperçu Premium. L'offre gratuite conserve les statistiques essentielles.";
  }

  function openGoalModal() {
    if (!state.premium && state.goals.length >= 1) {
      showModal("Un seul objectif avec l'offre gratuite", "Tu peux suivre un objectif à la fois avec l'offre gratuite. L'aperçu Premium permet d'en ajouter plusieurs en parallèle.");
      return;
    }
    if (state.goals.length >= 10) {
      toast("Tu as atteint la limite de 10 objectifs dans cette démonstration.");
      return;
    }
    document.getElementById("goal-title").value = "";
    document.getElementById("goal-type").value = "distance";
    document.getElementById("goal-target").value = "";
    document.getElementById("goal-deadline").value = "";
    document.getElementById("goal-modal-backdrop").classList.add("show");
    document.getElementById("goal-title").focus();
  }

  function saveGoalFromForm(event) {
    event.preventDefault();
    if (!state.premium && state.goals.length >= 1) {
      toast("Un seul objectif est disponible dans l'offre gratuite.");
      closeGoalModal();
      return;
    }
    const title = document.getElementById("goal-title").value.trim();
    const type = document.getElementById("goal-type").value;
    const targetValue = Number(document.getElementById("goal-target").value);
    const deadline = document.getElementById("goal-deadline").value;
    if (!title || !Number.isFinite(targetValue) || targetValue <= 0 || targetValue > 100000) {
      toast("Vérifie le nom et la valeur de ton objectif.");
      return;
    }
    if (deadline && new Date(`${deadline}T12:00:00`) < new Date(new Date().toDateString())) {
      toast("Choisis une échéance future ou laisse ce champ vide.");
      return;
    }
    state.goals.push({
      id: `goal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      type,
      targetValue,
      deadline,
      createdAt: new Date().toISOString(),
      source: "manual"
    });
    save();
    closeGoalModal();
    renderGoals();
    toast("Objectif ajouté.");
  }

  function closeGoalModal() {
    document.getElementById("goal-modal-backdrop").classList.remove("show");
  }

  function renderProfile() {
    const profile = state.profile;
    if (dataFileHandle) {
      updateDataFileStatus(`Fichier mémorisé : ${dataFileHandle.name}.`, "connected");
    }

    document.getElementById("first-name").value = profile.name || "";
    document.getElementById("profile-gender").value = profile.gender || "";
    document.getElementById("profile-discipline").value = profile.discipline || "route";
    document.getElementById("profile-level").value = profile.level;
    document.getElementById("profile-goal").value = profile.generalGoal || profile.goal;
    document.getElementById("profile-frequency").value = String(profile.frequency);
    document.getElementById("profile-duration-select").value = String(profile.duration);
    document.getElementById("profile-availability").value = profile.availability || "flex";
    document.getElementById("profile-frequency-summary").textContent = profile.frequency;
    document.getElementById("profile-duration-summary").textContent =
      profile.duration >= 210 ? "Plus de 3 h" : `${profile.duration} min`;

    document.getElementById("level").value = profile.level;
    document.getElementById("general-goal").value = profile.generalGoal || "endurance";
    document.getElementById("frequency").value = String(profile.frequency);
    document.getElementById("duration").value = String(profile.duration);
    document.getElementById("availability").value = profile.availability || "week";

    document.getElementById("general-weeks").value = String(profile.planWeeks || 8);
    document.getElementById("target-weeks").value = String(profile.planWeeks || 8);
    document.getElementById("target-type").value = profile.targetType || "distance";
    document.getElementById("target-description").value = profile.targetDescription || "";
    document.getElementById("target-date").value = profile.deadlineDate || "";

    const goalMode = profile.goalMode || "progress";
    document.querySelector(`input[name="goal-mode"][value="${goalMode}"]`).checked = true;
    document.querySelector(`input[name="timeline-mode"][value="${profile.timelineMode || "weeks"}"]`).checked = true;

    syncGoalMode();
    syncTimelineMode();
  }

  function renderPage(page) {
    if (page === "dashboard") renderDashboard();
    if (page === "programme") renderProgramme();
    if (page === "progression") renderProgress();
    if (page === "activites") renderActivities();
    if (page === "profil") renderProfile();
    if (page === "premium") { renderIdentity(); renderPremiumMetrics(); }
  }

  function renderAll() {
    renderIdentity();
    renderDashboard();
    renderProgramme();
    renderProgress();
    renderActivities();
    renderPremiumMetrics();
    renderProfile();
  }

  // ---------------------------------------------------------------------------
  // Affichage des options conditionnelles du formulaire
  // ---------------------------------------------------------------------------

  function syncGoalMode() {
    const mode = document.querySelector('input[name="goal-mode"]:checked').value;
    const progressOptions = document.getElementById("progress-options");
    const targetOptions = document.getElementById("target-options");

    progressOptions.hidden = mode !== "progress";
    targetOptions.hidden = mode !== "target";

    document.querySelectorAll(".choice-card").forEach(card => {
      const input = card.querySelector('input[name="goal-mode"]');
      card.classList.toggle("active", input.checked);
    });
  }

  function syncTimelineMode() {
    const mode = document.querySelector('input[name="timeline-mode"]:checked').value;

    document.getElementById("target-weeks-option").hidden = mode !== "weeks";
    document.getElementById("target-date-option").hidden = mode !== "date";
  }

  function collectProfile() {
    const goalMode = document.querySelector('input[name="goal-mode"]:checked').value;
    const timelineMode = document.querySelector('input[name="timeline-mode"]:checked').value;
    const profile = {
      ...state.profile,
      discipline: state.profile.discipline || "route",
      level: document.getElementById("level").value,
      goalMode,
      generalGoal: document.getElementById("general-goal").value,
      targetType: document.getElementById("target-type").value,
      targetDescription: document.getElementById("target-description").value.trim(),
      timelineMode,
      frequency: Number(document.getElementById("frequency").value),
      duration: Number(document.getElementById("duration").value),
      availability: document.getElementById("availability").value,
      deadlineDate: document.getElementById("target-date").value
    };

    if (goalMode === "progress") {
      profile.planWeeks = Number(document.getElementById("general-weeks").value);
      profile.goal = profile.generalGoal;
    } else {
      if (!profile.targetDescription) {
        toast("Décris d'abord l'objectif que tu souhaites préparer.");
        return null;
      }

      if (timelineMode === "weeks") {
        profile.planWeeks = Number(document.getElementById("target-weeks").value);
      } else {
        if (!profile.deadlineDate) {
          toast("Choisis une date pour ton objectif.");
          return null;
        }

        const targetDate = new Date(`${profile.deadlineDate}T12:00:00`);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        if (Number.isNaN(targetDate.getTime()) || targetDate <= today) {
          toast("La date doit être située dans le futur.");
          return null;
        }

        const weeksUntilTarget = Math.ceil(
          (targetDate.getTime() - today.getTime()) / (7 * 86400000)
        );

        if (weeksUntilTarget < 2) {
          toast("Prévois au moins deux semaines pour construire un programme progressif.");
          return null;
        }

        if (weeksUntilTarget > 16) {
          toast("Pour l'instant, choisis une échéance dans les 16 prochaines semaines.");
          return null;
        }

        profile.planWeeks = weeksUntilTarget;
      }

      profile.goal = profile.targetType;
    }

    profile.planWeeks = clamp(profile.planWeeks, 2, 16);
    profile.frequency = clamp(profile.frequency, 1, 7);
    profile.duration = clamp(profile.duration, 30, 210);

    return profile;
  }

  // ---------------------------------------------------------------------------
  // Animation puis appel au serveur IA
  // ---------------------------------------------------------------------------

  function setLoading(active) {
    const overlay = document.getElementById("loading-overlay");
    const message = document.getElementById("loading-message");

    overlay.classList.toggle("show", active);
    overlay.setAttribute("aria-busy", active ? "true" : "false");

    clearInterval(loadingTimer);

    if (!active) {
      return;
    }

    const messages = [
      "Analyse de ton expérience et de tes disponibilités...",
      "Organisation des sorties et des temps de récupération...",
      "Construction de ton programme semaine par semaine...",
      "Vérification de la progression et des durées..."
    ];

    let messageIndex = 0;
    message.textContent = messages[messageIndex];

    loadingTimer = setInterval(() => {
      messageIndex = (messageIndex + 1) % messages.length;
      message.textContent = messages[messageIndex];
    }, 1150);
  }

  async function generateProgram(profile) {
    const loadingStartedAt = Date.now();
    setLoading(true);
    let usedAI = false;
    let errorMessage = "";

    try {
      const { gender, ...trainingProfile } = profile;
      const requestProfile = {
        ...trainingProfile,
        trainingMetrics: state.premium ? getTrainingMetrics() : null,
        recentFeelings: state.completed.slice(-6).reverse()
          .map(activity => activity.feeling)
          .filter(Boolean)
      };
      const response = await fetch("/api/generate-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestProfile)
      });

      const responseData = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(responseData.error || `Erreur du serveur (${response.status}).`);
      }

      state.plan = addGoalDay(normaliseAiPlan(responseData.plan || responseData, profile), profile);
      usedAI = true;
    } catch (error) {
      console.warn("Génération IA indisponible, utilisation du mode démo :", error);
      errorMessage = error.message || "Le serveur IA n'est pas accessible.";
      state.plan = addGoalDay(makeDemoPlan(profile), profile);
    } finally {
      const elapsed = Date.now() - loadingStartedAt;
      const minimumVisibleTime = 1450;
      const remaining = Math.max(0, minimumVisibleTime - elapsed);
      if (remaining > 0) {
        await new Promise(resolve => setTimeout(resolve, remaining));
      }
      setLoading(false);
    }

    state.profile = profile;
    syncProgramGoal(profile);
    selectedProgramWeek = 1;
    save();
    renderAll();
    navigate("programme");

    if (usedAI) {
      toast("Ton programme personnalisé par l'IA est prêt.");
    } else {
      showModal(
        "Programme de démonstration",
        `Le programme a été construit localement. Pour utiliser l'IA, le site doit être publié avec la fonction cloud VéloPulse et une clé Gemini configurée côté serveur. Le site fonctionne sans Node.js ; en ouvrant simplement index.html, le générateur de démonstration reste disponible. Détail : ${errorMessage}`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Sorties réelles : saisie manuelle, validation et ressenti
  // ---------------------------------------------------------------------------

  let editingActivityId = null;

  function feelingLabel(value) {
    const labels = {
      facile: "Très facile",
      confortable: "Confortable",
      difficile: "Plus difficile que prévu",
      fatigue: "Fatigué(e)"
    };
    return labels[value] || "Ressenti non renseigné";
  }

  function openActivityModal(session = null, activity = null) {
    editingActivityId = activity?.id || null;
    const sessionSelect = document.getElementById("activity-session");
    const currentSessionId = activity?.sessionId || session?.id || "";
    const allSessions = getAllSessions();
    const availableSessions = allSessions.filter(item =>
      item.kind !== "recovery" && (!isDone(item) || item.id === currentSessionId)
    );

    sessionSelect.innerHTML = '<option value="">Sortie libre, non liée au programme</option>' +
      availableSessions.map(item => {
        const weekIndex = allSessions.filter(candidate => candidate.weekNumber === item.weekNumber && candidate.kind !== "recovery").findIndex(candidate => candidate.id === item.id) + 1;
        return `<option value="${escapeHtml(item.id)}">S${item.weekNumber || 1} · Sortie ${weekIndex || 1} · ${escapeHtml(item.title)}</option>`;
      }).join("");
    sessionSelect.value = currentSessionId;

    document.getElementById("activity-modal-title").textContent = activity
      ? "Modifier une sortie"
      : session ? "Valider une séance" : "Ajouter une sortie";
    document.getElementById("activity-modal-intro").textContent = session
      ? "Ajoute les données réellement réalisées pour valider cette séance."
      : "Renseigne les données de ta sortie. Les mesures complémentaires sont facultatives.";
    document.getElementById("activity-title").value = activity?.title || session?.title || "Sortie vélo";
    document.getElementById("activity-date").value = activity?.date
      ? formatDateForInput(new Date(activity.date))
      : formatDateForInput(new Date());
    document.getElementById("activity-distance").value = activity?.distance ?? "";
    const duration = Number(activity?.duration ?? session?.duration ?? 60);
    document.getElementById("activity-hours").value = Math.floor(duration / 60);
    document.getElementById("activity-minutes").value = duration % 60;
    document.getElementById("activity-feeling").value = activity?.feeling || "confortable";
    document.getElementById("activity-bpm").value = activity?.averageHeartRate ?? "";
    document.getElementById("activity-cadence").value = activity?.averageCadence ?? "";
    document.getElementById("activity-elevation").value = activity?.elevationGain ?? "";
    document.getElementById("activity-power").value = activity?.averagePower ?? "";
    document.getElementById("activity-calories").value = activity?.calories ?? "";
    document.getElementById("activity-notes").value = activity?.notes || "";
    updateActivitySpeedPreview();
    document.getElementById("activity-modal-backdrop").classList.add("show");
    document.getElementById("activity-distance").focus();
  }

  function updateActivitySpeedPreview() {
    const distance = Number(document.getElementById("activity-distance").value);
    const hours = Number(document.getElementById("activity-hours").value || 0);
    const minutes = Number(document.getElementById("activity-minutes").value || 0);
    const duration = hours * 60 + minutes;
    const preview = document.getElementById("activity-speed-preview");

    if (!Number.isFinite(distance) || distance <= 0 || duration <= 0) {
      preview.textContent = "Vitesse moyenne estimée : —";
      return;
    }

    preview.textContent = `Vitesse moyenne estimée : ${formatSpeed(distance / (duration / 60))}`;
  }

  function hideActivityModal() {
    document.getElementById("activity-modal-backdrop").classList.remove("show");
    editingActivityId = null;
  }

  function adjustNextSessionAfterFeedback(sessionId, feeling) {
    if (!state.plan?.weeks) return "";
    if (!['difficile', 'fatigue'].includes(feeling)) return "";

    const sessions = state.plan.weeks.flatMap(week => week.sessions || []);
    const currentIndex = sessionId
      ? sessions.findIndex(item => item.id === sessionId)
      : -1;
    const candidates = currentIndex >= 0
      ? sessions.slice(currentIndex + 1)
      : sessions;
    const nextSession = candidates.find(item =>
      item.kind === "ride" && !isDone(item)
    );
    if (!nextSession) return "";

    if (feeling === "fatigue") {
      nextSession.kind = "recovery";
      nextSession.title = "Récupération supplémentaire";
      nextSession.short = "Une journée allégée après ton ressenti";
      nextSession.duration = 0;
      nextSession.intensity = "Repos";
      nextSession.desc = "Ton ressenti indique que tu as besoin de récupérer. Remplace cette sortie par du repos. Reprends uniquement lorsque tu te sens bien.";
      nextSession.goalNote = "Ajustement automatique à partir de ton retour. Si la fatigue persiste, demande conseil à un adulte ou à ton encadrant.";
      nextSession.segments = [];
      return "La prochaine sortie a été remplacée par une journée de récupération.";
    }

    const previousDuration = Number(nextSession.duration) || 0;
    const reducedDuration = Math.max(20, Math.round(previousDuration * 0.85));
    const ratio = reducedDuration / Math.max(1, previousDuration);
    nextSession.duration = reducedDuration;
    nextSession.intensity = "Facile";
    nextSession.desc = `${nextSession.desc} Durée allégée après ton retour sur la sortie précédente.`;
    nextSession.goalNote = "Séance adaptée : privilégie le confort et ne cherche pas à compenser.";
    nextSession.segments = (nextSession.segments || []).map(segment => ({
      ...segment,
      minutes: Math.max(1, Math.round((Number(segment.minutes) || 0) * ratio))
    }));
    return `La durée de ta prochaine sortie a été allégée (${previousDuration} → ${reducedDuration} min).`;
  }

  function saveActivityFromForm(event) {
    event.preventDefault();
    const distance = Number(document.getElementById("activity-distance").value);
    const hours = Number(document.getElementById("activity-hours").value || 0);
    const minutes = Number(document.getElementById("activity-minutes").value || 0);
    const duration = hours * 60 + minutes;
    const dateValue = document.getElementById("activity-date").value;

    if (!Number.isFinite(distance) || distance <= 0 || distance > 1000) {
      toast("Indique une distance valide en kilomètres.");
      return;
    }
    if (!Number.isFinite(duration) || duration <= 0 || duration > 1440 ||
        !Number.isInteger(hours) || !Number.isInteger(minutes) ||
        hours < 0 || hours > 24 || minutes < 0 || minutes > 59) {
      toast("Vérifie les heures et les minutes de ta sortie.");
      return;
    }
    if (!dateValue || dateValue > formatDateForInput(new Date())) {
      toast("Choisis une date valide qui n'est pas dans le futur.");
      return;
    }

    const optionalFields = [
      ["activity-bpm", "averageHeartRate", 30, 240, "fréquence cardiaque"],
      ["activity-cadence", "averageCadence", 20, 220, "cadence"],
      ["activity-elevation", "elevationGain", 0, 30000, "dénivelé"],
      ["activity-power", "averagePower", 0, 2500, "puissance"],
      ["activity-calories", "calories", 0, 20000, "calories"]
    ];
    const optionalMetrics = {};
    for (const [inputId, property, minimum, maximum, label] of optionalFields) {
      const rawValue = document.getElementById(inputId).value.trim();
      if (rawValue === "") {
        optionalMetrics[property] = null;
        continue;
      }
      const value = Number(rawValue);
      if (!Number.isFinite(value) || value < minimum || value > maximum) {
        toast(`Vérifie la valeur du champ ${label}.`);
        return;
      }
      optionalMetrics[property] = value;
    }

    const sessionId = document.getElementById("activity-session").value || null;
    const feeling = document.getElementById("activity-feeling").value;
    if (sessionId && state.completed.some(item => item.sessionId === sessionId && item.id !== editingActivityId)) {
      toast("Cette séance est déjà enregistrée. Modifie sa sortie depuis l'espace Activités.");
      return;
    }

    const activity = {
      id: editingActivityId || `activity-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sessionId,
      title: document.getElementById("activity-title").value.trim() || "Sortie vélo",
      date: new Date(`${dateValue}T12:00:00`).toISOString(),
      distance: Math.round(distance * 10) / 10,
      duration,
      averageSpeed: Math.round((distance / (duration / 60)) * 10) / 10,
      feeling,
      notes: document.getElementById("activity-notes").value.trim(),
      ...optionalMetrics
    };

    const existingIndex = state.completed.findIndex(item => item.id === editingActivityId);
    const isEditingExistingActivity = existingIndex >= 0;
    if (isEditingExistingActivity) state.completed[existingIndex] = activity;
    else state.completed.push(activity);

    const adjustment = isEditingExistingActivity
      ? "Sortie modifiée. Ton historique a été actualisé."
      : adjustNextSessionAfterFeedback(sessionId, feeling);
    save();
    hideActivityModal();
    renderAll();
    toast(adjustment || "Sortie enregistrée. Tes statistiques sont à jour.");
  }

  // ---------------------------------------------------------------------------
  // Événements
  // ---------------------------------------------------------------------------

  function showAuthPanel(panelName) {
    document.getElementById("auth-account-panel").hidden = panelName !== "account";
    document.getElementById("auth-onboarding-panel").hidden = panelName !== "onboarding";
    document.getElementById("auth-quickstart-panel").hidden = panelName !== "quickstart";
  }

  function setAuthMode(mode) {
    authMode = mode;
    const isRegister = mode === "register";
    document.getElementById("auth-title").textContent = isRegister ? "Crée ton compte" : "Content de te revoir.";
    document.getElementById("auth-intro").textContent = isRegister
      ? "Crée ton espace local avec ton adresse e-mail et un mot de passe. Tes données resteront sur ce navigateur."
      : "Retrouve les programmes et les sorties enregistrés sur ce navigateur.";
    document.getElementById("auth-submit").textContent = isRegister ? "Créer mon compte" : "Se connecter";
    document.getElementById("auth-switch-label").textContent = isRegister ? "Tu as déjà un compte ?" : "Pas encore de compte ?";
    document.getElementById("auth-switch-button").textContent = isRegister ? "Se connecter" : "Créer un compte";
    document.getElementById("auth-password").autocomplete = isRegister ? "new-password" : "current-password";
    document.getElementById("auth-error").textContent = "";
    document.getElementById("auth-password").value = "";
    document.getElementById("auth-password").minLength = isRegister ? 10 : 1;
    showAuthPanel("account");
  }

  function showApp() {
    document.getElementById("auth-screen").classList.remove("visible");
    document.body.classList.add("app-ready");
    renderAll();
    save();
  }

  async function loadAccountState(user, savedData) {
    currentUser = user;
    state = normaliseStoredState(savedData);
    queueDataFileWrite();
    if (state.plan) migrateOldPlan();
    if (!state.profile.name || !state.profile.onboardingComplete) {
      document.getElementById("onboarding-name").value = state.profile.name || "";
      document.getElementById("onboarding-gender").value = state.profile.gender || "";
      document.getElementById("onboarding-discipline").value = state.profile.discipline || "route";
      document.getElementById("onboarding-level").value = state.profile.level || "occasionnel";
      document.getElementById("onboarding-frequency").value = String(state.profile.frequency || 3);
      document.getElementById("onboarding-duration").value = String(state.profile.duration || 60);
      document.getElementById("onboarding-availability").value = state.profile.availability || "flex";
      document.getElementById("onboarding-goal").value = state.profile.generalGoal || "endurance";
      document.getElementById("auth-screen").classList.add("visible");
      document.body.classList.remove("app-ready");
      showAuthPanel("onboarding");
      return;
    }
    showApp();
  }

  function readLocalUsers() {
    try {
      const users = JSON.parse(localStorage.getItem(USERS_KEY) || "{}");
      return users && typeof users === "object" && !Array.isArray(users) ? users : {};
    } catch {
      return {};
    }
  }

  // Le fichier JSON regroupe tous les comptes de ce navigateur, sans les mots de passe
  // ni leurs empreintes cryptographiques. Les données restent aussi dans localStorage.
  function buildAllAccountsDataFile() {
    const users = Object.values(readLocalUsers());
    const accounts = users.map(user => {
      let accountState = null;
      if (currentUser && currentUser.id === user.id) {
        accountState = state;
      } else {
        try {
          const stored = localStorage.getItem(localUserDataKey(user.id));
          accountState = stored ? JSON.parse(stored) : structuredClone(DEFAULTS);
        } catch {
          accountState = structuredClone(DEFAULTS);
        }
      }
      return {
        id: user.id,
        email: user.email,
        data: normaliseStoredState(accountState)
      };
    });
    return {
      app: "VéloPulse",
      formatVersion: 1,
      updatedAt: new Date().toISOString(),
      information: "Sauvegarde locale des profils et activités. Les mots de passe et empreintes de mots de passe ne sont pas inclus.",
      accounts
    };
  }

  function updateDataFileStatus(message, status = "warning") {
    document.querySelectorAll("[data-data-file-status]").forEach(element => {
      element.textContent = message;
      element.dataset.state = status;
    });
  }

  function openDataFileDatabase() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("Le stockage des autorisations n'est pas disponible.")); return; }
      const request = indexedDB.open(DATA_FILE_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("handles")) request.result.createObjectStore("handles");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Impossible d'ouvrir le stockage local."));
    });
  }

  async function storeDataFileHandle(handle) {
    const db = await openDataFileDatabase();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("handles", "readwrite");
      transaction.objectStore("handles").put(handle, "main-data-file");
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }

  async function restoreDataFileHandle() {
    try {
      const db = await openDataFileDatabase();
      const handle = await new Promise((resolve, reject) => {
        const request = db.transaction("handles", "readonly").objectStore("handles").get("main-data-file");
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
      db.close();
      if (!handle) return;
      dataFileHandle = handle;
      const permission = await handle.queryPermission({ mode: "readwrite" });
      if (permission === "granted") {
        updateDataFileStatus(`Fichier relié : ${handle.name}. Mise à jour automatique activée.`, "connected");
        queueDataFileWrite();
      } else {
        updateDataFileStatus(`Fichier mémorisé : ${handle.name}. Clique sur « Choisir / reconnecter » pour autoriser à nouveau son accès.`, "warning");
      }
    } catch (error) {
      console.warn("Restauration du fichier de données impossible :", error);
    }
  }

  async function writeDataFileNow() {
    if (!dataFileHandle) return false;
    const permission = await dataFileHandle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted") {
      updateDataFileStatus(`Autorisation nécessaire pour ${dataFileHandle.name}. Clique sur « Choisir / reconnecter le fichier ».`, "warning");
      return false;
    }
    const writable = await dataFileHandle.createWritable();
    await writable.write(JSON.stringify(buildAllAccountsDataFile(), null, 2));
    await writable.close();
    updateDataFileStatus(`Fichier relié : ${dataFileHandle.name}. Dernière mise à jour : ${new Date().toLocaleTimeString("fr-FR")}.`, "connected");
    return true;
  }

  function queueDataFileWrite() {
    if (!dataFileHandle) return;
    clearTimeout(dataFileWriteTimer);
    dataFileWriteTimer = setTimeout(() => {
      dataFileWriteQueue = dataFileWriteQueue
        .then(() => writeDataFileNow())
        .catch(error => {
          console.error("Écriture du fichier de données impossible :", error);
          updateDataFileStatus("La mise à jour du fichier a échoué. Reconnecte-le depuis ton profil.", "warning");
        });
    }, 350);
  }

  async function connectDataFile() {
    if (dataFileHandle) {
      try {
        let permission = await dataFileHandle.queryPermission({ mode: "readwrite" });
        if (permission !== "granted") permission = await dataFileHandle.requestPermission({ mode: "readwrite" });
        if (permission === "granted") {
          await writeDataFileNow();
          toast("Fichier de données reconnecté.");
          return;
        }
      } catch (error) {
        console.warn("Réautorisation du fichier impossible :", error);
      }
    }

    if (typeof window.showSaveFilePicker !== "function") {
      updateDataFileStatus("Ton navigateur ne permet pas la mise à jour directe d'un fichier. Utilise « Télécharger une copie » après tes modifications.", "warning");
      downloadAllAccountsData();
      return;
    }

    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: "velopulse-donnees.json",
        types: [{ description: "Fichier de données VéloPulse", accept: { "application/json": [".json"] } }]
      });
      dataFileHandle = handle;
      await storeDataFileHandle(handle);
      await writeDataFileNow();
      toast("Fichier de données connecté.");
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error("Connexion du fichier impossible :", error);
        updateDataFileStatus("Impossible de relier ce fichier. Tu peux toujours télécharger une copie JSON.", "warning");
      }
    }
  }

  function downloadAllAccountsData() {
    const payload = buildAllAccountsDataFile();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `velopulse-comptes-${formatDateForInput(new Date())}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Fichier JSON téléchargé.");
  }

  document.addEventListener("click", event => {
    const connectButton = event.target.closest("[data-connect-data-file]");
    if (connectButton) { connectDataFile(); return; }
    const downloadButton = event.target.closest("[data-download-all-data]");
    if (downloadButton) { downloadAllAccountsData(); return; }
  });

  function toBase64(bytes) {
    let binary = "";
    bytes.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  }

  function fromBase64(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  }

  async function hashLocalPassword(password, saltBase64) {
    if (!window.crypto?.subtle) {
      throw new Error("Le navigateur ne permet pas le stockage local sécurisé. Ouvre le site avec un navigateur récent.");
    }
    const salt = saltBase64 ? fromBase64(saltBase64) : window.crypto.getRandomValues(new Uint8Array(16));
    const material = await window.crypto.subtle.importKey(
      "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
    );
    const bits = await window.crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: 180000, hash: "SHA-256" },
      material,
      256
    );
    return { salt: toBase64(salt), hash: toBase64(new Uint8Array(bits)) };
  }

  function localUserDataKey(userId) {
    return `${STORAGE_KEY}_${userId}`;
  }

  async function createLocalAccount(email, password) {
    const normalizedEmail = email.trim().toLowerCase();
    const users = readLocalUsers();
    if (users[normalizedEmail]) throw new Error("Un compte local existe déjà avec cette adresse e-mail. Connecte-toi.");
    if (password.length < 10) throw new Error("Choisis un mot de passe d'au moins 10 caractères.");
    const credentials = await hashLocalPassword(password);
    const user = { id: `local-${window.crypto.randomUUID()}`, email: normalizedEmail, ...credentials };
    users[normalizedEmail] = user;
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
    localStorage.setItem(SESSION_KEY, user.id);
    return { id: user.id, email: user.email };
  }

  async function loginLocalAccount(email, password) {
    const normalizedEmail = email.trim().toLowerCase();
    const users = readLocalUsers();
    const storedUser = users[normalizedEmail];
    if (!storedUser) throw new Error("Aucun compte local trouvé avec cette adresse e-mail sur ce navigateur.");
    const credentials = await hashLocalPassword(password, storedUser.salt);
    if (credentials.hash !== storedUser.hash) throw new Error("Mot de passe incorrect.");
    localStorage.setItem(SESSION_KEY, storedUser.id);
    return { id: storedUser.id, email: storedUser.email };
  }

  async function initialiseAccount() {
    const sessionId = localStorage.getItem(SESSION_KEY);
    const users = readLocalUsers();
    const storedUser = Object.values(users).find(user => user.id === sessionId);
    if (storedUser) {
      const savedData = localStorage.getItem(localUserDataKey(storedUser.id));
      await loadAccountState(
        { id: storedUser.id, email: storedUser.email },
        savedData ? JSON.parse(savedData) : null
      );
      return;
    }
    setAuthMode("register");
    document.getElementById("auth-screen").classList.add("visible");
  }

  document.getElementById("auth-switch-button").addEventListener("click", () => {
    setAuthMode(authMode === "register" ? "login" : "register");
  });

  document.getElementById("auth-form").addEventListener("submit", async event => {
    event.preventDefault();
    const email = document.getElementById("auth-email").value.trim();
    const password = document.getElementById("auth-password").value;
    const errorElement = document.getElementById("auth-error");
    const submitButton = document.getElementById("auth-submit");
    errorElement.textContent = "";
    submitButton.disabled = true;
    submitButton.textContent = authMode === "register" ? "Création du compte…" : "Connexion…";

    try {
      const user = authMode === "register"
        ? await createLocalAccount(email, password)
        : await loginLocalAccount(email, password);
      const savedData = localStorage.getItem(localUserDataKey(user.id));
      await loadAccountState(user, savedData ? JSON.parse(savedData) : null);
    } catch (error) {
      errorElement.textContent = error.message || "Impossible d'ouvrir ce compte local.";
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = authMode === "register" ? "Créer mon compte" : "Se connecter";
    }
  });

  document.getElementById("onboarding-form").addEventListener("submit", async event => {
    event.preventDefault();
    const name = document.getElementById("onboarding-name").value.trim();
    if (!name) {
      document.getElementById("onboarding-error").textContent = "Ajoute ton prénom ou ton pseudo pour continuer.";
      return;
    }
    state.profile = {
      ...state.profile,
      name,
      gender: document.getElementById("onboarding-gender").value,
      discipline: document.getElementById("onboarding-discipline").value,
      level: document.getElementById("onboarding-level").value,
      frequency: Number(document.getElementById("onboarding-frequency").value),
      duration: Number(document.getElementById("onboarding-duration").value),
      availability: document.getElementById("onboarding-availability").value,
      generalGoal: document.getElementById("onboarding-goal").value,
      goal: document.getElementById("onboarding-goal").value,
      onboardingComplete: true
    };
    save();
    await syncAccountData();
    document.getElementById("quickstart-title").textContent = `Bienvenue ${name} !`;
    showAuthPanel("quickstart");
  });

  document.querySelectorAll("[data-start]").forEach(button => {
    button.addEventListener("click", () => {
      const action = button.dataset.start;
      document.getElementById("auth-screen").classList.remove("visible");
      document.body.classList.add("app-ready");
      renderAll();
      if (action === "goal") {
        navigate("dashboard");
        openGoalModal();
      } else if (action === "plan") {
        navigate("builder");
      } else {
        navigate("dashboard");
      }
      save();
    });
  });

  document.getElementById("logout-button").addEventListener("click", () => {
    localStorage.removeItem(SESSION_KEY);
    currentUser = null;
    state = structuredClone(DEFAULTS);
    document.body.classList.remove("app-ready");
    document.getElementById("auth-screen").classList.add("visible");
    document.getElementById("auth-email").value = "";
    setAuthMode("login");
  });

  document.addEventListener("click", event => {
    const pageButton = event.target.closest("[data-page]");

    if (pageButton) {
      navigate(pageButton.dataset.page);
      return;
    }

    const detailButton = event.target.closest("[data-detail]");

    if (detailButton) {
      const detail = document.getElementById(`detail-${detailButton.dataset.detail}`);

      if (!detail) return;

      detail.classList.toggle("open");
      detailButton.textContent = detail.classList.contains("open")
        ? "Masquer les détails ↑"
        : "Détails ↓";
      return;
    }

    const addGoalButton = event.target.closest("[data-add-goal]");
    if (addGoalButton) {
      openGoalModal();
      return;
    }

    const deleteGoalButton = event.target.closest("[data-delete-goal]");
    if (deleteGoalButton) {
      state.goals = state.goals.filter(item => item.id !== deleteGoalButton.dataset.deleteGoal);
      save();
      renderGoals();
      toast("Objectif retiré.");
      return;
    }

    const addActivityButton = event.target.closest("[data-add-activity]");
    if (addActivityButton) {
      openActivityModal();
      return;
    }

    const stravaInfoButton = event.target.closest("[data-strava-info]");
    if (stravaInfoButton) {
      showModal(
        "Connexion Strava : à préparer",
        "La connexion directe nécessite une application Strava enregistrée et le respect de ses conditions. La politique API Strava publiée en 2026 interdit notamment d'envoyer les données issues de son API dans le contexte d'une IA pour les analyser. Pour l'instant, ouvre ta sortie dans Strava puis recopie toi-même la distance et le temps dans Ajouter une sortie : VéloPulse calculera la vitesse moyenne et enregistrera ton ressenti, sans synchronisation automatique."
      );
      return;
    }

    const editActivityButton = event.target.closest("[data-edit-activity]");
    if (editActivityButton) {
      const activity = state.completed.find(item => item.id === editActivityButton.dataset.editActivity);
      if (activity) openActivityModal(null, activity);
      return;
    }

    const goalDayButton = event.target.closest("[data-mark-goal-day]");
    if (goalDayButton && state.plan) {
      state.plan.goalDayCompleted = !state.plan.goalDayCompleted;
      save();
      renderProgramme();
      renderIdentity();
      toast(state.plan.goalDayCompleted ? "Ton objectif est marqué comme réalisé." : "Validation du Jour J annulée.");
      return;
    }

    const completeButton = event.target.closest("[data-complete]");
    if (completeButton) {
      const session = getAllSessions().find(item => item.id === completeButton.dataset.complete);
      if (session) {
        const activity = state.completed.find(item => item.sessionId === session.id);
        openActivityModal(session, activity || null);
      }
    }
  });

  document.getElementById("activity-form").addEventListener("submit", saveActivityFromForm);
  document.getElementById("goal-form").addEventListener("submit", saveGoalFromForm);
  document.getElementById("goal-cancel").addEventListener("click", closeGoalModal);
  document.getElementById("goal-modal-backdrop").addEventListener("click", event => {
    if (event.target.id === "goal-modal-backdrop") closeGoalModal();
  });
  ["activity-distance", "activity-hours", "activity-minutes"].forEach(id => {
    document.getElementById(id).addEventListener("input", updateActivitySpeedPreview);
  });
  document.getElementById("activity-cancel").addEventListener("click", hideActivityModal);
  document.getElementById("activity-modal-backdrop").addEventListener("click", event => {
    if (event.target.id === "activity-modal-backdrop") hideActivityModal();
  });

  document.getElementById("builder-form").addEventListener("submit", async event => {
    event.preventDefault();

    const profile = collectProfile();

    if (!profile) {
      return;
    }

    await generateProgram(profile);
  });

  document.querySelectorAll('input[name="goal-mode"]').forEach(input => {
    input.addEventListener("change", syncGoalMode);
  });

  document.querySelectorAll('input[name="timeline-mode"]').forEach(input => {
    input.addEventListener("change", syncTimelineMode);
  });

  document.getElementById("programme-week-select").addEventListener("change", event => {
    selectedProgramWeek = Number(event.target.value);
    renderProgramme();
  });

  document.getElementById("profile-form").addEventListener("submit", event => {
    event.preventDefault();

    const name = document.getElementById("first-name").value.trim();
    if (!name) {
      toast("Renseigne ton prénom ou ton pseudo.");
      return;
    }
    state.profile.name = name;
    state.profile.gender = document.getElementById("profile-gender").value;
    state.profile.discipline = document.getElementById("profile-discipline").value;
    state.profile.level = document.getElementById("profile-level").value;
    state.profile.generalGoal = document.getElementById("profile-goal").value;
    state.profile.goal = state.profile.generalGoal;
    state.profile.frequency = Number(document.getElementById("profile-frequency").value);
    state.profile.duration = Number(document.getElementById("profile-duration-select").value);
    state.profile.availability = document.getElementById("profile-availability").value;
    state.profile.onboardingComplete = true;

    save();
    renderAll();
    toast("Ton profil a été mis à jour.");
  });

  document.getElementById("activate-premium").addEventListener("click", () => {
    if (state.premium) {
      showModal(
        "Premium déjà activé",
        "Tu utilises actuellement l'aperçu Premium sur cet appareil. Aucun paiement ni abonnement réel n'est associé à cette activation."
      );
      return;
    }

    showModal(
      "Activer l'aperçu Premium ?",
      "Cette action débloque les fonctions Premium dans cette démonstration uniquement. Aucun paiement ne sera effectué et aucune donnée bancaire ne sera demandée.",
      "Activer",
      () => {
        state.premium = true;
        save();
        renderAll();
        toast("Aperçu Premium activé !");
      }
    );
  });

  document.getElementById("modal-close").addEventListener("click", () => {
    document.getElementById("modal-backdrop").classList.remove("show");
    modalAction = null;
  });

  document.getElementById("modal-confirm").addEventListener("click", () => {
    document.getElementById("modal-backdrop").classList.remove("show");
    const action = modalAction;
    modalAction = null;

    if (action) {
      action();
    }
  });

  document.getElementById("modal-backdrop").addEventListener("click", event => {
    if (event.target.id === "modal-backdrop") {
      document.getElementById("modal-backdrop").classList.remove("show");
      modalAction = null;
    }
  });

  document.getElementById("premium-hero-button").addEventListener("click", () => {
    document.querySelector(".pricing-card").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  });

  document.getElementById("help-button").addEventListener("click", () => {
    showModal(
      "Bienvenue sur VéloPulse",
      "Crée un programme depuis l'onglet Créer : les sorties sont à placer librement, sans jour imposé. Valide une séance ou ajoute une sortie depuis l'accueil ou le menu Activités. Tu peux renseigner la distance, le temps, le ressenti et des mesures facultatives. Les activités détaillées sont regroupées dans leur propre espace. Les données restent enregistrées dans ce navigateur. Elles ne sont pas synchronisées en ligne."
    );
  });

  document.getElementById("export-program").addEventListener("click", () => {
    if (!state.plan?.weeks?.length) {
      showModal("Aucun programme à exporter", "Crée d'abord ton programme depuis l'onglet Créer.");
      return;
    }
    if (!state.premium) {
      showModal(
        "Export Premium",
        "L'export du programme est inclus dans Premium. Tu peux continuer à consulter et suivre ton programme avec l'offre gratuite. Active l'aperçu Premium depuis la page dédiée pour tester cette fonction."
      );
      return;
    }

    const lines = [
      "VÉLOPULSE — MON PROGRAMME",
      `Objectif : ${getObjectiveTitle()}`,
      state.plan.summary,
      ""
    ];

    state.plan.weeks.forEach(week => {
      lines.push(`SEMAINE ${week.weekNumber} — ${week.focus}`);

      week.sessions.forEach(session => {
        lines.push(
          `${session.title} (${session.kind === "recovery" ? "repos" : `${session.duration} min`}) — à placer librement`,
          session.desc
        );

        session.segments.forEach(segment => {
          lines.push(`- ${segment.name} (${segment.minutes} min) : ${segment.instruction}`);
        });

        lines.push("");
      });
    });

    const blob = new Blob([lines.join("\n")], {
      type: "text/plain;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "velopulse-mon-programme.txt";
    link.click();
    URL.revokeObjectURL(url);
    toast("Programme exporté.");
  });

  document.getElementById("export-history").addEventListener("click", () => {
    if (!state.premium) {
      showModal(
        "Fonctionnalité Premium",
        "L'export CSV de l'historique est inclus dans Premium. Tes sorties restent accessibles dans l'offre gratuite sur cet appareil. Active l'aperçu Premium depuis la page dédiée pour tester cette fonctionnalité."
      );
      return;
    }

    const rows = [
      ["Date", "Séance", "Distance (km)", "Durée (min)", "Vitesse moyenne (km/h)", "FC moyenne (bpm)", "Cadence moyenne (tr/min)", "Dénivelé positif (m)", "Puissance moyenne (W)", "Calories (kcal)", "Ressenti"],
      ...state.completed.map(item => [
        new Date(item.date).toLocaleDateString("fr-FR"),
        item.title,
        item.distance ?? "",
        item.duration ?? "",
        item.averageSpeed ?? "",
        item.averageHeartRate ?? "",
        item.averageCadence ?? "",
        item.elevationGain ?? "",
        item.averagePower ?? "",
        item.calories ?? "",
        feelingLabel(item.feeling)
      ])
    ];

    const csv = "\uFEFF" + rows.map(row =>
      row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(";")
    ).join("\n");

    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "velopulse-historique.csv";
    link.click();
    URL.revokeObjectURL(url);
    toast("Historique exporté.");
  });

  document.getElementById("backup-export").addEventListener("click", () => {
    const payload = {
      app: "VéloPulse",
      version: 7,
      exportedAt: new Date().toISOString(),
      data: state
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `velopulse-sauvegarde-${formatDateForInput(new Date())}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast("Sauvegarde téléchargée.");
  });

  document.getElementById("backup-import-trigger").addEventListener("click", () => {
    document.getElementById("backup-import-file").click();
  });

  document.getElementById("backup-import-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const importedState = payload?.data || payload;
      if (!importedState || typeof importedState !== "object" || !importedState.profile || !Array.isArray(importedState.completed)) {
        throw new Error("Ce fichier ne ressemble pas à une sauvegarde VéloPulse valide.");
      }
      showModal(
        "Restaurer cette sauvegarde ?",
        "Le profil, le programme, les objectifs et l'historique actuels de ce compte seront remplacés par ceux du fichier sélectionné.",
        "Restaurer",
        () => {
          state = normaliseStoredState(importedState);
          save();
          renderAll();
          toast("Sauvegarde restaurée.");
        }
      );
    } catch (error) {
      showModal("Import impossible", error.message || "Le fichier sélectionné n'a pas pu être lu.");
    } finally {
      event.target.value = "";
    }
  });

  document.getElementById("reset-data").addEventListener("click", () => {
    showModal(
      "Réinitialiser les données ?",
      "Cette action effacera le profil, le programme et l'historique de ce compte sur ce navigateur. Cette opération ne peut pas être annulée.",
      "Réinitialiser",
      () => {
        state = structuredClone(DEFAULTS);
        state.profile.onboardingComplete = true;
        state.profile.name = currentUser ? (state.profile.name || "") : "";
        selectedProgramWeek = 1;
        save();
        renderAll();
        toast("Données réinitialisées.");
      }
    );
  });

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------

  function formatDateForInput(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  const earliestTargetDate = new Date();
  earliestTargetDate.setDate(earliestTargetDate.getDate() + 14);

  const targetDateInput = document.getElementById("target-date");
  targetDateInput.min = formatDateForInput(earliestTargetDate);

  if (!targetDateInput.value) {
    targetDateInput.value = formatDateForInput(earliestTargetDate);
  }

  restoreDataFileHandle().finally(() => initialiseAccount());
})();
