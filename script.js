import {installOnboarding} from "./onboarding.js?v=19";
import {renderWeek, renderArchives, installStrava} from "./rider-ui.js?v=19";
import {feedbackText, getObjectiveTitle as objectiveTitle, parisDate, refreshProgram} from "./training.js?v=19";
import {getCampaign} from "./marketing.js?v=19";
import {createPremiumWorkspace} from "./premium-ui.js?v=21";
import {scheduledDate} from "./premium-model.js?v=19";
import {escapeHtml, renderWorkout, workoutMainSummary} from "./workout.js?v=20";

(() => {
  const STORAGE_KEY = "cadencio_local_v7";
  const USERS_KEY = "cadencio_local_users_v7";

  const PAGE_NAMES = {
    dashboard: "Tableau de bord",
    calendrier: "Calendrier",
    objectifs: "Mes objectifs",
    programme: "Programme",
    builder: "Créer un programme",
    progression: "Progression",
    activites: "Mes activités",
    premium: "Premium",
    profil: "Profil"
  };

  const DEFAULTS = {
    profile: {
      name: "",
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
      availability: "week",
      terrainPreference: "mixed",
      intensityPreference: "balanced",
      equipment: [],
      nutritionEnabled: false,
      sessionPreference: "varied",
      weeklyVolume: null
    },
    premium: false,
    goals: [],
    completed: [],
    plan: null
  };

  let currentUser = null;
  let state = structuredClone(DEFAULTS);
  let toastTimer = null;
  let modalAction = null;
  let modalReturnFocus = null;
  let selectedProgramWeek = 1;
  let revision = 0;
  let editCount = 0;
  let savedCount = 0;
  let saveTimer;
  let pendingSync;
  let syncConflict = false;
  let savingPlan = false;
  let authConfig = {mode: "email", ready: false};
  let billingMode = "off";
  let premiumPreview = false;
  let previewAvailable = false;
  let editingGoalId = null;
  let focusedSessionId = "";
  let coachAvailable = false;
  let coachConnection = "unknown";
  let coachStatusLoaded = false;
  let sponsor = null;
  let adsense = null;
  let adsenseScriptPromise = null;
  let importCandidate = null;

  function normaliseStoredState(saved) {
    const data = saved && typeof saved === "object" ? saved : {};
    const storedProfile = {...DEFAULTS.profile, ...(data.profile || {})};
    storedProfile.equipment = Array.isArray(storedProfile.equipment)
      ? storedProfile.equipment : storedProfile.equipment && storedProfile.equipment !== "none" ? [storedProfile.equipment] : [];
    return {
      ...structuredClone(DEFAULTS), ...data,
      profile: storedProfile,
      goals: Array.isArray(data.goals) ? data.goals : [],
      completed: Array.isArray(data.completed) ? data.completed : [],
      planArchives: Array.isArray(data.planArchives) ? data.planArchives : [],
      schedule: data.schedule && typeof data.schedule === "object" && !Array.isArray(data.schedule) ? data.schedule : {}
    };
  }

  async function api(path, method = "GET", body = undefined) {
    const options = {method, cache: "no-store"};
    if (body !== undefined) {
      options.headers = {"Content-Type": "application/json"};
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || "Le serveur Cadencio est momentanément indisponible.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function acceptAccount(result, replaceState = true) {
    currentUser = result.user;
    revision = result.revision;
    billingMode = result.billingMode;
    premiumPreview = Boolean(result.premiumPreview);
    previewAvailable = Boolean(result.previewAvailable);
    coachAvailable = result.coachAvailable;
    sponsor = result.sponsor;
    adsense = result.adsense;
    if (replaceState) state = normaliseStoredState(result.data);
  }

  function setSyncError(error = null) {
    syncConflict = error?.status === 409;
    document.getElementById("sync-error").hidden = !error;
    document.getElementById("sync-error-text").textContent = error
      ? (syncConflict ? "Ce compte a été modifié ailleurs. Télécharge une sauvegarde de tes modifications si tu veux les garder, puis recharge les données du compte."
        : "L’enregistrement a échoué. " + error.message) : "";
    document.getElementById("retry-sync").textContent = syncConflict ? "Recharger mes données" : "Réessayer";
  }

  function save() {
    if (!currentUser) return;
    editCount += 1;
    clearTimeout(saveTimer);
    if (!syncConflict) saveTimer = setTimeout(syncAccountData, 160);
  }

  async function syncAccountData() {
    clearTimeout(saveTimer);
    if (pendingSync) return pendingSync;
    if (syncConflict) return false;
    pendingSync = (async () => {
      try {
        while (savedCount < editCount) {
          const captured = editCount;
          const data = {...state, plan: state.plan ? {id: state.plan.id, goalDayCompleted: Boolean(state.plan.goalDayCompleted)} : null};
          delete data.planArchives;
          delete data.schedule;
          const result = await api("/api/account", "PUT", {revision, data, campaign: getCampaign()});
          acceptAccount(result, captured === editCount);
          savedCount = captured;
        }
        setSyncError();
        return true;
      } catch (error) {
        setSyncError(error);
        toast(error.status === 409 ? "Ce compte a été modifié sur un autre appareil." : error.message);
        return false;
      }
    })();
    try { return await pendingSync; }
    finally { pendingSync = null; }
  }

  window.addEventListener("beforeunload", event => {
    if (editCount === savedCount) return;
    event.preventDefault();
    event.returnValue = "";
  });

  document.getElementById("retry-sync").addEventListener("click", () => {
    if (!syncConflict) {
      syncAccountData();
      return;
    }
    showModal("Recharger les données du compte ?", "Tes modifications en attente seront remplacées par la version enregistrée.", "Recharger", async () => {
      try {
        acceptAccount(await api("/api/account"));
        savedCount = editCount;
        setSyncError();
        renderAll();
      } catch (error) { toast(error.message); }
    });
  });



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

  function openOverlay(id, focusId) {
    modalReturnFocus = document.activeElement;
    document.getElementById(id).classList.add("show");
    for (const layer of document.querySelectorAll(".app-shell, .auth-screen")) layer.inert = true;
    document.getElementById(focusId).focus();
  }

  function closeOverlay(id) {
    document.getElementById(id).classList.remove("show");
    for (const layer of document.querySelectorAll(".app-shell, .auth-screen")) layer.inert = false;
    if (modalReturnFocus?.isConnected) modalReturnFocus.focus();
    modalReturnFocus = null;
    queueMicrotask(initializeActiveAdsenseZone);
  }

  function showModal(title, text, confirmLabel = null, action = null) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-text").textContent = text;

    modalAction = action;

    const confirmButton = document.getElementById("modal-confirm");
    confirmButton.style.display = confirmLabel ? "inline-flex" : "none";
    confirmButton.textContent = confirmLabel || "Confirmer";

    openOverlay("modal-backdrop", "modal-close");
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
    if (event.key === "Tab") {
      const scope=document.querySelector(".modal-backdrop.show") || (appShell.classList.contains("menu-open") && document.getElementById("main-sidebar"));
      if (scope) {
        const focusable=[...scope.querySelectorAll("a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary")].filter(el=>el.getClientRects().length);
        if (focusable.length && event.shiftKey && (document.activeElement===focusable[0] || !scope.contains(document.activeElement))) {event.preventDefault();focusable.at(-1).focus();}
        else if (focusable.length && !event.shiftKey && (document.activeElement===focusable.at(-1) || !scope.contains(document.activeElement))) {event.preventDefault();focusable[0].focus();}
      }
      return;
    }
    if (event.key !== "Escape") return;
    const modal = document.querySelector(".modal-backdrop.show");
    if (modal?.id === "activity-modal-backdrop") hideActivityModal();
    else if (modal?.id === "goal-modal-backdrop") closeGoalModal();
    else if (modal) { modalAction = null; closeOverlay(modal.id); }
    else if (appShell.classList.contains("menu-open")) {closeMobileMenu(); mobileMenuButton.focus();}
  });

  function canCreateProgram() {
    if (!state.freePlanUsed || state.premium || !state.plan) return true;
    const rides = getAllSessions().filter(session => session.kind === "ride");
    const finishedByRides = rides.length > 0 && rides.every(session => isDone(session));
    const lastDay = state.plan.weeks?.at(-1)?.endDate;
    return finishedByRides || Boolean(lastDay && lastDay < parisDate());
  }

  function showProgramCreationPaywall() {
    showModal(
      "Termine ce cycle ou passe à Premium",
      "Avec l’offre gratuite, le programme actif doit être terminé avant d’en créer un autre. Premium permet de le remplacer immédiatement et de demander à Gemini de modifier les séances futures. Ton historique reste conservé.",
      "Découvrir Premium",
      () => navigate("premium")
    );
  }

  function updateProgramCreationAccess() {
    const allowed = canCreateProgram();
    document.querySelectorAll('[data-page="builder"]').forEach(button => {
      // Le clic reste possible pour afficher le message Premium ; la navigation
      // vers le formulaire est ensuite bloquée dans navigate().
      button.disabled = false;
      button.setAttribute("aria-disabled", String(!allowed));
      button.classList.toggle("is-locked", !allowed);
      button.title = allowed
        ? state.freePlanUsed ? "Créer le programme suivant" : "Créer ton premier programme"
        : "Termine le cycle actuel ou passe à Premium";
    });
    const submitButton = document.querySelector('#builder-form button[type="submit"]');
    if (submitButton) {
      submitButton.disabled = !allowed;
      submitButton.setAttribute("aria-disabled", String(!allowed));
      submitButton.title = allowed ? "Générer le programme" : "Termine le cycle actuel ou passe à Premium";
    }
    const helper = document.getElementById("builder-access-note");
    if (helper) helper.hidden = allowed;
  }

  function navigate(page, fromHistory = false) {
    if (!Object.hasOwn(PAGE_NAMES, page)) {
      return;
    }
    if (page === "builder" && !canCreateProgram()) {
      closeMobileMenu();
      showProgramCreationPaywall();
      return;
    }
    closeMobileMenu();

    document.querySelectorAll(".page").forEach(element => {
      element.classList.toggle("active", element.id === `page-${page}`);
    });

    document.querySelectorAll(".nav-item").forEach(element => {
      const current = element.dataset.page === page;
      element.classList.toggle("active", current);
      if (current) element.setAttribute("aria-current", "page");
      else element.removeAttribute("aria-current");
    });

    document.getElementById("breadcrumb").textContent = PAGE_NAMES[page];
    if (document.body.classList.contains("app-ready") && location.hash !== "#"+page && !fromHistory) {
      history[location.hash?"pushState":"replaceState"](null, "", location.pathname + location.search + "#" + page);
    }
    window.scrollTo({top: 0});
    renderPage(page);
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
    return objectiveTitle(profile);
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

  // ---------------------------------------------------------------------------
  // Affichage des différentes pages
  // ---------------------------------------------------------------------------

  function isDone(session) {
    return state.completed.some(item => item.sessionId === session.id);
  }

  function dateInLastDays(isoDate, days) {
    const date = new Date(isoDate);
    const now = Date.now();

    return !Number.isNaN(date.getTime()) &&
      date.getTime() <= now + 86_400_000 && (now - date.getTime()) / 86400000 < days;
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
    return {
      sampleSize: items.length,
      averageSpeed: averageSpeed(items),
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
    // Un objectif lié au programme ne doit compter que les séances de ce cycle.
    // Cela évite que les sorties d'un ancien programme gonflent le nouveau.
    if (goal.source === "program" && goal.planId && state.plan?.id === goal.planId) {
      const sessionIds = new Set(
        getAllSessions()
          .filter(session => session.kind === "ride")
          .map(session => session.id)
      );
      const linkedEntries = state.completed.filter(item => item.sessionId && sessionIds.has(item.sessionId));
      if (goal.type === "distance") return distanceFrom(linkedEntries);
      if (goal.type === "hours") return minutesFrom(linkedEntries) / 60;
      return getAllSessions().filter(session => session.kind === "ride" && isDone(session)).length;
    }

    // La saisie d'une sortie ne contient pas d'heure précise, seulement une date.
    // On compare donc les jours calendaires pour inclure les activités faites
    // le jour même de la création de l'objectif.
    const start = goal.createdAt ? new Date(goal.createdAt) : new Date(0);
    start.setHours(0, 0, 0, 0);
    const entries = state.completed.filter(item => {
      const activityDate = new Date(item.date);
      if (Number.isNaN(activityDate.getTime())) return false;
      activityDate.setHours(0, 0, 0, 0);
      return activityDate >= start && (!goal.deadline || formatDateForInput(activityDate) <= goal.deadline);
    });
    if (goal.type === "single") return Math.max(0,...entries.map(i=>Number(i.distance)||0));
    if (goal.type === "distance") return distanceFrom(entries);
    if (goal.type === "hours") return minutesFrom(entries) / 60;
    return entries.length;
  }

  function renderGoals() {
    const all = document.getElementById("all-goals");
    const overview = document.getElementById("dashboard-goals");
    const add = document.querySelector("#page-objectifs [data-add-goal]");
    const active = state.goals.filter(goal=>!goal.finished);
    add.disabled = active.length >= (state.premium ? 10 : 1) || state.goals.length >= 100;
    add.title = add.disabled ? "Termine un objectif pour en créer un autre." : "";
    const format = (n)=>Number(n).toLocaleString("fr-FR",{maximumFractionDigits:1});
    const cards = state.goals.map(goal=>{
      const linked=goal.source==="program" ? [state.plan,...state.planArchives].find(p=>p?.id===goal.planId) : null;
      const cap=linked?.target;
      const metric=cap?Boolean(cap.value):!["event","free"].includes(goal.type);
      let current=goalCurrentValue(goal), target=Number(goal.targetValue);
      let unit=["distance","single"].includes(goal.type)?"km":goal.type==="hours"?"h":"sorties";
      if (cap?.value) {
        target=cap.value;
        const rides=state.completed.filter(a=>{
          const d=parisDate(new Date(a.date));
          return d>=linked.startDate && d<=linked.goalDate && (!a.discipline || a.discipline===linked.discipline);
        });
        if (cap.type==="regularity") {
          unit="sorties / semaine";current=Math.max(0,...linked.weeks.filter(w=>Date.parse(w.endDate)-Date.parse(w.startDate)===6*86400000).map(w=>rides.filter(a=>{const d=parisDate(new Date(a.date));return d>=w.startDate && d<=w.endDate;}).length));
        } else {
          unit=cap.type==="duration"?"min":"km";
          current=Math.max(0,...rides.filter(a=>cap.type!=="event" || a.terrain!=="indoor").map(a=>Number(unit==="min"?a.duration:a.distance)||0));
        }
      }
      const percentage=metric && target ? Math.min(100, Math.round(current/target*100)) : 0;
      const status=goal.finished || linked?.goalDayCompleted?"Terminé":metric && current>=target?"Cible atteinte":goal.deadline && goal.deadline<parisDate()?"Échéance passée":"En cours";
      const id=escapeHtml(goal.id);
      const info=cap?.value ? (cap.type==="regularity"?"Meilleure semaine du cycle":cap.type==="duration"?"Plus longue durée du cycle":"Plus longue sortie du cycle") : goal.source==="program"?"Séances de ce programme":goal.type==="single"?"Plus longue sortie":goal.type==="distance"?"Distance cumulée":goal.type==="event"?"Événement":goal.type==="free"?"Suivi libre":"Depuis la création";
      const progress=metric?`<div class="goal-progress-track" role="progressbar" aria-label="Progression de l’objectif" aria-valuenow="${percentage}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percentage}%"></span></div><p>${format(current)} / ${format(target)} ${unit}</p>`:"";
      const base=`<div class="goal-card-head"><div><h3>${escapeHtml(goal.title)}</h3><small>${info}${goal.deadline?" · "+shortDay(goal.deadline):""}</small></div><span class="status-tag">${status}</span></div>${progress}`;
      return {goal,base,full:`<article class="goal-card">${base}<div class="goal-actions"><button class="btn outline small" data-edit-goal="${id}">Modifier</button><button class="btn plain small" data-finish-goal="${id}">${goal.finished?"Rouvrir":"Terminer"}</button><button class="btn plain small" data-delete-goal="${id}">Supprimer</button></div></article>`};
    });
    all.innerHTML=cards.length ? cards.map(card=>card.full).join("") : '<p class="empty-note">Choisis un objectif pour suivre ton avancée à partir de tes sorties.</p>';
    const main=cards.find(card=>!card.goal.finished) || cards[0];
    overview.innerHTML=main ? '<article class="goal-card">'+main.base+'</article>' : '<p class="empty-note">Quelle sortie te ferait plaisir ? <button type="button" class="text-link" data-add-goal>Choisir mon premier objectif</button></p>';
  }

  function minutesFrom(items) {
    return items.reduce((total, item) => total + (Number(item.duration) || 0), 0);
  }

  function formatHours(minutes) {
    const value = Number(minutes) || 0;
    if (value >= 210) return "3 h et plus";
    const hours = Math.floor(value / 60);
    const rest = value % 60;
    return `${hours} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`;
  }

  function distanceFrom(items) {
    return items.reduce((total, item) => total + (Number(item.distance) || 0), 0);
  }

  function averageSpeed(items) {
    const measured = items.filter(item=>item.distance!=null && item.distance>0);
    const hours = minutesFrom(measured) / 60;
    return hours > 0 ? distanceFrom(measured) / hours : null;
  }

  function formatDistance(distance) {
    if (distance === null || distance === undefined) return "—";
    return `${Number(distance || 0).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`;
  }

  function formatSpeed(speed) {
    return speed === null || !Number.isFinite(speed)
      ? "—"
      : `${speed.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km/h`;
  }

  function loadAdsenseScript() {
    if (adsenseScriptPromise) return adsenseScriptPromise;
    adsenseScriptPromise = new Promise((resolve, reject) => {
      const loader = document.createElement("script");
      loader.async = true;
      loader.crossOrigin = "anonymous";
      loader.dataset.cadencioAdsense = "true";
      loader.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(adsense.client);
      loader.addEventListener("load", resolve, {once:true});
      loader.addEventListener("error", reject, {once:true});
      document.head.append(loader);
    });
    return adsenseScriptPromise;
  }

  function canRequestAd(container) {
    return adsense && !sponsor && !state.premium && !document.hidden
      && document.body.classList.contains("app-ready")
      && container.closest(".page.active") && !container.closest("[hidden], [inert]")
      && !document.querySelector("dialog[open]");
  }

  async function initializeAdsenseZone(container) {
    if (container.dataset.adsenseState || !canRequestAd(container)) return;
    container.dataset.adsenseState = "loading";
    try {
      await loadAdsenseScript();
      // Pendant le chargement, le cycliste peut changer de page ou filtrer la dernière sortie.
      if (!canRequestAd(container)) {
        delete container.dataset.adsenseState;
        return;
      }
      const advertisement = document.createElement("ins");
      advertisement.className = "adsbygoogle";
      advertisement.style.display = "block";
      advertisement.dataset.adClient = adsense.client;
      advertisement.dataset.adSlot = adsense.slot;
      advertisement.dataset.adFormat = "auto";
      advertisement.dataset.fullWidthResponsive = "true";
      container.replaceChildren(advertisement);
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      container.dataset.adsenseState = "ready";
    } catch {
      container.dataset.adsenseState = "error";
      container.replaceChildren();
      container.hidden = true;
      const banner = container.closest("[data-ad-placement]");
      const fallback = banner.querySelector("#ad-placeholder");
      if (fallback) fallback.hidden = Boolean(sponsor) || state.premium;
      else banner.hidden = true;
    }
  }

  function renderPageAdvertisement(page, hasContent) {
    const banner = document.querySelector(`[data-ad-placement="${page}"]`);
    const zone = banner.querySelector("[data-adsense-zone]");
    const useGoogle = Boolean(adsense) && !sponsor && zone.dataset.adsenseState !== "error";
    const dashboard = page === "dashboard";
    banner.hidden = !hasContent || state.premium || (!dashboard && !useGoogle);
    zone.hidden = !useGoogle;
    if (dashboard) {
      document.getElementById("sponsor-ad").hidden = !sponsor;
      document.getElementById("ad-placeholder").hidden = Boolean(sponsor) || useGoogle;
      if (sponsor && !state.premium && hasContent) {
        document.getElementById("sponsor-name").textContent = sponsor.name;
        document.getElementById("sponsor-description").textContent = sponsor.description;
        document.getElementById("sponsor-link").href = sponsor.url;
      }
    }
    if (!banner.hidden && useGoogle) void initializeAdsenseZone(zone);
  }

  function initializeActiveAdsenseZone() {
    const zone = document.querySelector(".page.active [data-adsense-zone]");
    if (zone) void initializeAdsenseZone(zone);
  }
  document.addEventListener("visibilitychange", initializeActiveAdsenseZone);
  document.addEventListener("close", initializeActiveAdsenseZone, true);

  function renderIdentity() {
    const name = state.profile.name || "Ton prénom";
    const initial = (name.trim()[0] || "V").toUpperCase();
    document.body.classList.toggle("premium-theme", Boolean(state.premium));

    document.getElementById("side-name").textContent = name;
    document.getElementById("top-name").textContent = name;
    document.getElementById("side-tier-label").textContent = state.premium ? (premiumPreview ? "Aperçu Premium" : "Premium") : "Offre gratuite";
    document.getElementById("side-avatar").textContent = initial;
    document.getElementById("top-avatar").textContent = initial;

    document.getElementById("profile-tier").textContent = state.premium ? (premiumPreview ? "Aperçu Premium" : "Premium") : "Gratuite";
    document.getElementById("profile-email").textContent = currentUser?.email || "—";
    document.getElementById("preview-controls").hidden = !previewAvailable;
    document.getElementById("toggle-preview").textContent = premiumPreview ? "Quitter l’aperçu" : "Essayer les outils pendant 1 h";
    document.getElementById("preview-copy").textContent = premiumPreview ? "Tu testes les outils gratuitement. Quitte l’aperçu pour retrouver l’accès gratuit." : "Ton compte est gratuit. Cet essai privé se termine à la déconnexion ou au bout d’une heure.";
    const status = document.getElementById("premium-status");
    status.hidden = !state.premium;
    status.textContent = premiumPreview ? "Aperçu Premium actif"
      : state.premium ? (billingMode === "test" ? "Abonnement de test actif" : "Abonnement Premium actif") : "";
    document.getElementById("premium-intro").hidden = state.premium;
    document.getElementById("premium-workspace").hidden = !state.premium;
    const checkout = document.getElementById("activate-premium");
    checkout.disabled = billingMode === "off" || state.premium;
    checkout.textContent = state.premium ? "Premium actif" : billingMode === "test"
      ? "Tester le paiement Stripe" : billingMode === "live" ? "Voir l’offre sur Stripe" : "Abonnements à venir";
    document.getElementById("manage-billing").hidden = billingMode === "off";
    document.getElementById("premium-example-price").hidden = billingMode === "live";
    document.getElementById("billing-notice").textContent = billingMode === "test"
      ? "Mode test Stripe. Utilise uniquement des moyens de paiement de test." : billingMode === "live"
        ? "Le prix et les conditions sont affichés sur Stripe avant la validation." : "Tarif envisagé. Les abonnements ne sont pas encore ouverts.";
    const sidePremiumPanel = document.querySelector(".side-premium");
    if (sidePremiumPanel) sidePremiumPanel.hidden = state.premium;
    const dashboardPremium = document.getElementById("dashboard-premium-callout");
    if (dashboardPremium) dashboardPremium.hidden = state.premium;
    updateProgramCreationAccess();
  }

  function renderDashboard() {
    renderWeek(state);
    const recent = recentCompleted();
    const today = parisDate();
    const liveWeeks = state.plan?.weeks?.filter(week => !week.endDate || week.endDate >= today) || [];
    const upcoming = getAllSessions().filter(session => session.kind === "ride" && !isDone(session) && !state.plan?.missed?.includes(session.id) && (scheduledDate(state.schedule,session.id) ? state.schedule[session.id] >= today : liveWeeks.some(w=>w.weekNumber===session.weekNumber)))
      .map(session => ({session, date: scheduledDate(state.schedule, session.id)}))
      .sort((a, b) => (a.date >= today ? a.date : "9999").localeCompare(b.date >= today ? b.date : "9999")).slice(0, 3);
    const next = upcoming[0];
    document.getElementById("dashboard-greeting").textContent = state.profile.name ? "Bonjour, " + state.profile.name : "Mon espace vélo";
    document.getElementById("dashboard-date").textContent = new Intl.DateTimeFormat("fr-FR", {
      weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris"
    }).format(new Date());
    document.getElementById("stat-sessions").textContent = recent.length;
    document.getElementById("stat-distance").textContent = formatDistance(distanceFrom(recent));
    document.getElementById("stat-minutes").textContent = minutesFrom(recent) + " min";
    document.getElementById("stat-speed").textContent = formatSpeed(averageSpeed(recent));

    const allRides = getAllSessions().filter(session => session.kind === "ride" || session.originalKind === "ride");
    const validated = allRides.filter(isDone).length;
    const percent = allRides.length ? Math.round(100 * validated / allRides.length) : 0;
    document.getElementById("dashboard-program-progress").hidden = !allRides.length;
    document.getElementById("dashboard-program-progress-label").textContent = `${validated} sur ${allRides.length} séances validées`;
    document.getElementById("dashboard-program-progress-percent").textContent = percent + " %";
    const bar = document.getElementById("dashboard-program-progress-bar");
    bar.style.width = percent + "%";
    bar.parentElement.setAttribute("aria-valuenow", String(percent));

    const action = document.getElementById("dashboard-main-action");
    const heroTitle = document.getElementById("dashboard-hero-title");
    const heroLabel = document.getElementById("dashboard-hero-label");
    const heroDescription = document.getElementById("dashboard-hero-description");
    delete action.dataset.openSession;
    action.dataset.page = state.plan ? "programme" : "builder";
    action.textContent = state.plan ? "Voir mon programme" : "Créer mon programme";
    if (next) {
      const {session, date} = next;
      heroLabel.textContent = date === today ? "Ta séance du jour" : date ? "Ta prochaine séance" : "Ta prochaine séance à placer";
      heroTitle.textContent = session.title;
      heroDescription.textContent = [session.duration + " min", session.intensity, date >= today ? shortDay(date) : "Semaine " + session.weekNumber, session.short || session.focus].filter(Boolean).join(" · ");
      delete action.dataset.page;
      action.dataset.openSession = session.id;
      action.textContent = "Voir la séance";
    } else {
      heroLabel.textContent = state.plan ? "Ton cycle" : "Ton premier cycle";
      heroTitle.textContent = state.plan?.title || "Prépare ton prochain cap.";
      heroDescription.textContent = state.plan
        ? "Consulte tes séances et les repères de ton cycle."
        : "Un programme construit autour de tes objectifs et de tes créneaux.";
    }
    document.getElementById("dashboard-sessions").innerHTML = upcoming.length ? upcoming.map(({session, date}) => `
      <div class="session-row">
        <div class="session-day" aria-hidden="true">${session.duration}<small>min</small></div>
        <div class="session-info"><strong>${escapeHtml(session.title)}</strong><small>${date >= today ? escapeHtml(shortDay(date)) : "Semaine " + session.weekNumber}</small></div>
        <button class="btn outline small" type="button" data-open-session="${escapeHtml(session.id)}">Voir</button>
      </div>`).join("") : `<div class="empty-note">${state.plan ? "Aucune séance restante dans les semaines à venir." : "Crée un programme pour retrouver ici tes prochaines sorties."}</div>`;
    const activities = visibleActivities().slice(0, 3);
    document.getElementById("dashboard-activity-range").textContent = state.premium ? "Sur les 12 derniers mois" : "Sur le dernier mois";
    document.getElementById("dashboard-recent-activities").innerHTML = activities.length
      ? activities.map(item => `<div class="recent-activity-mini"><div class="recent-activity-dot" aria-hidden="true">✓</div><div class="session-info"><strong>${escapeHtml(item.title)}</strong><small>${shortDay(parisDate(new Date(item.date)))} · ${formatDistance(item.distance)} · ${formatSpeed(item.averageSpeed)}</small></div></div>`).join("")
      : '<div class="empty-note">Tes sorties apparaîtront ici après leur enregistrement.</div>';
    renderGoals();
    renderPageAdvertisement("dashboard", allRides.length > 0 || activities.length > 0);
  }



  function renderCoach() {
    const plan = state.plan;
    const panel = document.getElementById("programme-coach");
    const readiness = plan?.readiness;
    const quick = document.getElementById("readiness-quick");
    quick.hidden = !readiness;
    if (readiness) {
      quick.textContent = readiness.title;
      quick.dataset.status = readiness.status;
    }
    panel.hidden = !plan;
    if (panel.hidden) return;
    const feedback = plan.feedback || {signal: "pending"};
    document.getElementById("feedback-description").textContent = feedback.signal === "pending"
      ? "Cadencio utilise tes sensations, ta vitesse sur des sorties comparables et ton profil pour ajuster les prochaines séances."
      : feedbackText(feedback.signal);
    const speed = document.getElementById("feedback-speed");
    speed.hidden = !feedback.comparison;
    if (feedback.comparison) {
      const {percent, baseline, count} = feedback.comparison;
      const delta = new Intl.NumberFormat("fr-FR", {signDisplay: "exceptZero"}).format(percent);
      speed.textContent = `${delta} % par rapport à ${formatSpeed(baseline)}, sur ${count} sorties comparables.`;
    }
    const change = document.getElementById("feedback-change");
    change.hidden = !feedback.adjusted;
    if (feedback.adjusted) {
      const {before, after} = feedback.adjusted;
      change.textContent = before === after ? `Prochaine sortie maintenue à ${after} min en endurance facile.`
        : `Prochaine sortie de ${before} à ${after} min.`;
    }
    const card = document.getElementById("readiness-card");
    card.hidden = !plan.readiness;
    if (plan.readiness) {
      card.dataset.status = plan.readiness.status;
      document.getElementById("readiness-title").textContent = plan.readiness.title;
      document.getElementById("readiness-detail").textContent = plan.readiness.text;
      document.getElementById("revise-target").hidden = !plan.target || plan.target.type === "other";
    }
    document.getElementById("coach-premium-lock").hidden = state.premium;
    document.getElementById("coach-button").hidden = !state.premium || coachConnection !== "connected";
    document.getElementById("coach-button").textContent = "Obtenir mon bilan Gemini approfondi";
    document.getElementById("coach-chat").hidden = !state.premium;
    document.getElementById("coach-chat-form").hidden = !state.premium || coachConnection !== "connected";
    if (state.premium && !coachStatusLoaded) void loadCoachStatus();
  }

  function paintCoachStatus(result = null) {
    const connection = document.getElementById("coach-connection");
    const text = document.getElementById("coach-connection-text");
    connection.dataset.state = result?.connected ? "connected" : result ? "error" : "checking";
    text.textContent = result?.message || "Vérification de la connexion Gemini…";
    document.getElementById("coach-test").hidden = !result || result.connected;
  }

  async function loadCoachStatus(force = false) {
    if (coachStatusLoaded && !force) return;
    coachStatusLoaded = true;
    coachConnection = "checking";
    paintCoachStatus();
    try {
      const result = await api("/api/coach/status");
      coachConnection = result.connected ? "connected" : "error";
      coachAvailable = result.configured;
      paintCoachStatus(result);
    } catch (error) {
      coachConnection = "error";
      paintCoachStatus({connected: false, message: error.message});
    }
    document.getElementById("coach-button").hidden = !state.premium || coachConnection !== "connected";
    document.getElementById("coach-chat-form").hidden = !state.premium || coachConnection !== "connected";
  }

  function renderProgramme() {
    renderArchives(state);
    document.getElementById("availability-editor").hidden = !(state.plan?.startDate && state.plan.weeks.some(w=>w.endDate>=parisDate()));
    document.getElementById("cycle-slots").value = Math.min(4,state.profile.frequency);
    document.getElementById("cycle-minutes").value = state.profile.duration;
    renderCoach();
    const weeks = Array.isArray(state.plan?.weeks) ? state.plan.weeks : [];
    const weekSelect = document.getElementById("programme-week-select");
    if (!state.plan || !weeks.length) {
      document.getElementById("programme-objective-title").textContent = "Ton premier programme t'attend";
      document.getElementById("programme-objective-summary").textContent = "Définis ton cap, ton rythme et tes disponibilités pour construire un cycle adapté.";
      document.getElementById("programme-ai-source").hidden = true;
      document.getElementById("goal-progress").hidden = true;
      document.getElementById("programme-duration-chip").textContent = "Aucun cycle actif";
      document.getElementById("programme-frequency-chip").textContent = "À personnaliser";
      document.getElementById("programme-level-chip").textContent = "Profil prêt";
      document.getElementById("programme-summary").textContent = "Ton programme apparaîtra ici une fois créé.";
      document.getElementById("programme-week-focus").textContent = "Commence par choisir un objectif et le rythme qui te convient.";
      weekSelect.innerHTML = "";
      weekSelect.disabled = true;
      document.getElementById("programme-list").innerHTML = `<div class="programme-empty"><h3>Pas encore de programme</h3><p>Choisis un objectif, tes créneaux et le temps que tu peux consacrer à tes sorties.</p><button class="btn" type="button" data-page="builder">Créer mon programme</button></div>`;
      renderPageAdvertisement("programme", false);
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
    document.getElementById("programme-objective-summary").textContent = state.plan.goalDate
      ? "Échéance le " + shortDay(state.plan.goalDate)
      : state.plan.summary || (state.plan.generatedBy === "legacy" ? getObjectiveDescription() : "Place tes séances selon tes créneaux.");
    document.getElementById("programme-ai-source").hidden = state.plan.generatedBy !== "gemini";

    const goalProgress = document.getElementById("goal-progress");
    if (state.plan.goalDate) {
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

    document.getElementById("programme-duration-chip").textContent = `${weeks.length} semaine${weeks.length > 1 ? "s" : ""}`;
    document.getElementById("programme-frequency-chip").textContent = `${ridingSessions.length} sortie${ridingSessions.length > 1 ? "s" : ""} / semaine`;
    const levelLabels = { debutant: "Débutant", occasionnel: "De temps en temps", regulier: "Régulier", tres_regulier: "Très régulier" };
    document.getElementById("programme-level-chip").textContent = levelLabels[state.profile.level] || "Niveau personnalisé";
    document.getElementById("programme-summary").textContent = `${ridingSessions.length} sortie${ridingSessions.length > 1 ? "s" : ""} à placer librement${recoverySessions.length ? ` · ${recoverySessions.length} créneau${recoverySessions.length > 1 ? "x" : ""} de récupération` : ""}`;
    const dates = selectedWeek.startDate && selectedWeek.endDate
      ? `Du ${shortDay(selectedWeek.startDate)} au ${shortDay(selectedWeek.endDate)} · ` : "";
    document.getElementById("programme-week-focus").textContent = dates + selectedWeek.focus;

    let rideNumber = 0;
    const container = document.getElementById("programme-list");
    const revealUntil = new Date(Date.parse(parisDate() + "T00:00:00Z") + 7 * 86_400_000).toISOString().slice(0, 10);
    const progressivelyLocked = !state.premium && selectedWeek.weekNumber > 1
      && Boolean(selectedWeek.startDate && selectedWeek.startDate > revealUntil);
    renderPageAdvertisement("programme", !progressivelyLocked && selectedWeek.sessions.length > 0);
    if (progressivelyLocked) {
      const unlockDay = new Date(Date.parse(selectedWeek.startDate + "T00:00:00Z") - 7 * 86_400_000).toISOString().slice(0, 10);
      container.innerHTML = `<div class="programme-week-lock"><span class="ai-badge">Semaine planifiée</span><h3>Cette semaine se dévoilera le ${escapeHtml(shortDay(unlockDay))}</h3><p>Ton programme gratuit avance semaine après semaine. Premium affiche immédiatement tout le cycle et permet de demander des modifications à Gemini.</p><button class="btn outline small" type="button" data-page="premium">Voir l’accès complet</button></div>`;
      return;
    }
    if (!selectedWeek.sessions.length) {
      container.innerHTML = `<div class="empty-note">Aucune séance n'est disponible pour cette semaine.</div>`;
      return;
    }

    const guide = ridingSessions.length ? `<details class="programme-effort-guide">
      <summary>Comprendre l’effort sur 10</summary>
      <p><strong>2/10</strong> Très facile, conversation normale.</p>
      <p><strong>3 à 4/10</strong> Facile, tu peux parler en phrases complètes.</p>
      <p><strong>5/10</strong> Soutenu et contrôlé, tu peux dire une courte phrase.</p>
      <p>Règle ton effort selon tes sensations et les conditions de la sortie.</p>
      </details>` : "";
    const view = String(state.plan.id) + "/" + selectedWeek.weekNumber;
    const previouslyOpen = container.querySelector("details.session-card[open]")?.dataset.sessionId;
    const openId = focusedSessionId || (container.dataset.view === view ? previouslyOpen
      : (ridingSessions.find(session => !isDone(session)) || selectedWeek.sessions[0])?.id);
    container.dataset.view = view;
    focusedSessionId = "";
    container.innerHTML = guide + selectedWeek.sessions.map(session => {
      const recovery = session.kind === "recovery";
      const eventDay = session.kind === "event";
      const done = eventDay ? Boolean(state.plan.goalDayCompleted) : isDone(session);
      const completed = state.completed.find(item => item.sessionId === session.id);
      const date = scheduledDate(state.schedule, session.id);
      const role = eventDay ? "Jour J" : recovery ? "Repos prévu" : "Sortie " + (++rideNumber);
      const missed = state.plan.missed?.includes(session.id);
      const stateLabel = done ? "Réalisée" : missed ? "Non réalisée" : state.plan.moved?.includes(session.id) ? "Déplacée" : session.adjustment ? "Séance ajustée" : recovery || eventDay ? "" : "Prévue";
      const summary = [role, stateLabel, date ? shortDay(date) : "", !recovery && !eventDay ? session.intensity : ""].filter(Boolean).join(" · ");
      const mainSummary = !recovery && !eventDay ? workoutMainSummary(session) : "";
      const workout = !recovery && !eventDay ? renderWorkout(session, {showTotal: false}) : "";
      let actions = "";
      if (eventDay) {
        actions = `<button class="btn outline small" data-mark-goal-day type="button">${done ? "Annuler la validation" : "Marquer l’objectif réalisé"}</button>`;
      } else if (!recovery) {
        actions = `<button class="btn small" data-complete="${escapeHtml(session.id)}" type="button">${done ? "Modifier la sortie" : "Marquer comme réalisée"}</button>`;
        if (!done && visibleActivities().some(a=>!a.sessionId)) actions += `<button class="btn outline small" data-link-existing="${escapeHtml(session.id)}">Associer une sortie existante</button>`;
        if (!done) actions += `<button class="btn outline small" data-plan-date data-session-id="${escapeHtml(session.id)}" type="button">${date ? "Déplacer la séance" : "Planifier"}</button>`;
        if (!done) actions += `<button class="btn plain small" data-missed="${escapeHtml(session.id)}">${missed?"Remettre au programme":"Indiquer non réalisée"}</button>`;
      }
      return `<details class="session-card${recovery ? " recovery-card" : ""}${eventDay ? " goal-day-card" : ""}${done ? " completed" : ""}" data-session-id="${escapeHtml(session.id)}" name="programme-sessions"${session.id === openId ? " open" : ""}>
        <summary class="session-header">
          <span class="session-heading"><strong>${escapeHtml(session.title)}</strong><small>${escapeHtml(summary)}</small>${mainSummary ? `<small class="session-main-summary">${escapeHtml(mainSummary)}</small>` : ""}</span>
          <span class="session-duration">${recovery ? "Repos" : eventDay ? "Objectif" : session.duration + " min"}</span>
        </summary>
        <div class="session-body">
          <p>${escapeHtml(session.focus || session.desc || session.short || "")}</p>
          ${workout}
          ${session.nutritionNote ? `<p class="session-nutrition"><strong>Ravitaillement</strong> · ${escapeHtml(session.nutritionNote)}</p>` : ""}
          ${completed ? `<div class="completed-summary">Sortie enregistrée · ${formatDistance(completed.distance)} · ${completed.duration} min · ${formatSpeed(completed.averageSpeed)}</div>` : ""}
          ${eventDay && session.goalNote ? `<p class="notice">${escapeHtml(session.goalNote)}</p>` : ""}
          ${actions ? `<div class="session-actions">${actions}</div>` : ""}
        </div>
      </details>`;
    }).join("");
  }

  function renderProgress() {
    const weeks = [];

    const chartWeeks=Number(document.getElementById("progress-window").value);
    for (let index = chartWeeks-1; index >= 0; index -= 1) {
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
          <div class="bar-fill" style="height:${week.minutes / maximum * 100}%"></div>
        </div>
        <small>${week.label}</small>
      </div>
    `).join("");

    const chart=document.getElementById("progress-chart");
    const hasRides = weeks.some(week => week.count > 0);
    chart.classList.toggle("no-data", !hasRides);
    if (!hasRides) chart.innerHTML='<p class="empty-note">Aucune sortie enregistrée sur cette période. <button type="button" class="text-link" data-add-activity>Ajouter une sortie</button></p>';
    const recent = recentCompleted();

    document.getElementById("progress-summary").innerHTML = `
      <div class="summary-line">
        <span>Sorties enregistrées</span><strong>${recent.length}</strong></div><div class="summary-line"><span>Séances liées au programme</span>
        <strong>${recent.filter(a=>a.sessionId).length}</strong>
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

    document.getElementById("chart-range").textContent = chartWeeks + " semaines · minutes";
    renderPageAdvertisement("progression", hasRides);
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
            <p>${escapeHtml(dateLabel)}${item.sessionId ? " · Séance du programme" : " · Sortie libre"} · ${escapeHtml(({route:"Route",vtt:"VTT",gravel:"Gravel",urbain:"Urbain",loisir:"Loisir"})[item.discipline] || "Vélo")}</p>
          </div>
          <span class="activity-date-badge">✓ Enregistrée</span>
        </div>
        <div class="activity-primary-metrics">
          <div class="activity-primary-metric"><strong>${formatDistance(item.distance)}</strong><span>Distance</span></div>
          <div class="activity-primary-metric"><strong>${Number(item.duration) || 0} min</strong><span>Temps réalisé</span></div>
          <div class="activity-primary-metric"><strong>${formatSpeed(item.averageSpeed)}</strong><span>Vitesse moyenne</span></div>
        </div>
        <details class="activity-details"><summary>Détails de la sortie</summary>
        ${extras.length ? `<div class="activity-secondary-metrics">${extras.map(([value, suffix, label]) => `<div class="activity-secondary-metric"><strong>${metricText(Number(value), suffix)}</strong><span>${label}</span></div>`).join("")}</div>` : `<div class="empty-note">Aucune mesure complémentaire renseignée pour cette sortie.</div>`}
        ${item.notes ? `<p class="activity-card-notes">${escapeHtml(item.notes)}</p>` : ""}</details>
        <div class="activity-card-footer">
          <span class="activity-feeling">${escapeHtml(feelingLabel(item.feeling))} · ${escapeHtml(breathingLabel(item.breathing))}</span>
          <div class="activity-actions"><button class="btn outline small" data-edit-activity="${escapeHtml(item.id)}" type="button">Modifier</button><button class="btn plain small" data-delete-activity="${escapeHtml(item.id)}" type="button">Supprimer</button></div>
        </div>
      </article>
    `;
  }

  function renderActivities() {
    const query=document.getElementById("activities-filter").value.trim().toLocaleLowerCase("fr");
    const visible = visibleActivities().filter(a=>[a.title,a.discipline,a.notes].join(" ").toLocaleLowerCase("fr").includes(query));
    const list = document.getElementById("activities-list");
    const rangeNote = state.premium ? "Historique visible : 12 derniers mois avec Premium." : "Historique visible : 1 mois avec l'offre gratuite.";
    document.getElementById("activities-period-note").textContent = rangeNote;
    document.getElementById("activities-count").textContent = `${visible.length} activité${visible.length > 1 ? "s" : ""}`;
    list.innerHTML = visible.length
      ? visible.map(activityCardMarkup).join("")
      : query ? `<div class="empty-note">Aucune sortie ne correspond à cette recherche.</div>` : `<div class="empty-note">Aucune sortie pour cette période. <button class="text-link" data-add-activity>Ajouter ma première sortie</button></div>`;

    const older = state.completed.filter(item => {
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - (state.premium ? 12 : 1));
      return new Date(item.date) < cutoff;
    }).length;
    const locked = document.getElementById("activities-locked-note");
    locked.hidden = !older;
    locked.textContent = state.premium
      ? `${older} activité(s) plus ancienne(s) que 12 mois restent conservées dans ton compte et restent disponibles dans ta sauvegarde.`
      : `${older} activité(s) plus ancienne(s) que 1 mois sont conservées dans ton compte. Premium affiche jusqu’à 12 mois d’historique.`;
    renderPageAdvertisement("activites", visible.length > 0);
  }

  function renderPremiumMetrics() {
    const summary = getTrainingMetrics();
    const metrics = [
      [summary.averagePower, " W", "Puissance moyenne", 0],
      [summary.averageHeartRate, " bpm", "Fréquence cardiaque", 0],
      [summary.averageCadence, " tr/min", "Cadence moyenne", 0],
      [summary.averageSpeed, " km/h", "Vitesse moyenne", 1],
      [summary.averageElevation, " m", "Dénivelé moyen", 0]
    ];
    document.getElementById("premium-metrics-summary").innerHTML = metrics.map(([value, suffix, label, decimals]) =>
      `<div class="premium-metric"><strong>${metricText(value, suffix, decimals)}</strong><span>${label}</span></div>`
    ).join("");
    document.getElementById("premium-metrics-note").textContent = summary.sampleSize
      ? `${summary.sampleSize} sorties sur la période. Les moyennes pondèrent les mesures par le temps de sortie.`
      : "Ajoute une sortie pour voir les moyennes de ton compte.";
  }

  function syncGoalField() {
    const target=document.getElementById("goal-target");
    const optional=["event","free"].includes(document.getElementById("goal-type").value);
    target.required=!optional;
    target.disabled=optional;
    target.closest(".field").hidden=optional;
  }
  function openGoalModal(goal = null) {
    if (!goal && state.goals.filter(g=>!g.finished).length >= (state.premium?10:1)) {
      showModal("Objectifs en cours", "Termine un objectif pour en ajouter un autre. Tu peux consulter et modifier ceux de ton compte à tout moment.");
      return;
    }
    editingGoalId=goal?.id || null;
    document.getElementById("goal-modal-title").textContent=goal?"Modifier mon objectif":"Ajouter un objectif";
    document.getElementById("goal-title").value=goal?.title || "";
    document.getElementById("goal-type").value=goal?.type || "distance";
    document.getElementById("goal-type").disabled=goal?.source==="program";
    document.getElementById("goal-target").value=goal?.targetValue || "";
    document.getElementById("goal-deadline").value=goal?.deadline || "";
    syncGoalField();
    const activeCap=goal?.source==="program" && goal.planId===state.plan?.id && state.plan.target;
    document.getElementById("linked-goal-tip").hidden=!activeCap;
    if (activeCap) { const target=document.getElementById("goal-target");target.closest(".field").hidden=true;target.disabled=true; }
    openOverlay("goal-modal-backdrop","goal-title");
  }
  async function saveGoalFromForm(event) {
    event.preventDefault();
    const title=document.getElementById("goal-title").value.trim();
    const type=document.getElementById("goal-type").value;
    const targetValue=["event","free"].includes(type)?null:Number(document.getElementById("goal-target").value);
    const deadline=document.getElementById("goal-deadline").value;
    if (!title || (targetValue!==null && (!(targetValue>0) || targetValue>100000 || (type==="activities" && !Number.isInteger(targetValue))))) {toast("Vérifie le nom de ton objectif et sa cible.");return;}
    const existing=state.goals.find(g=>g.id===editingGoalId);
    if (deadline && deadline<parisDate() && deadline!==existing?.deadline) {toast("Choisis une échéance à venir.");return;}
    const updated={...(existing || {id:"goal-"+crypto.randomUUID(),source:"manual",createdAt:new Date().toISOString()}),title,type,targetValue,deadline};
    if (existing) state.goals=state.goals.map(g=>g.id===existing.id?updated:g); else state.goals.push(updated);
    save(); closeGoalModal(); renderGoals();
    if (await syncAccountData()) toast(existing?"Objectif modifié.":"Objectif ajouté.");
  }

  function closeGoalModal() {
    closeOverlay("goal-modal-backdrop");
  }

  function renderProfile() {
    const profile = state.profile;
    document.getElementById("profile-place").value = profile.ridingPlace || "both";
    document.getElementById("profile-reference").value = profile.referenceMinutes ?? "";
    document.getElementById("profile-reference-distance").value = profile.referenceDistance ?? "";
    document.getElementById("profile-speed").value = profile.referenceSpeed ?? "";
    document.getElementById("profile-terrain").value = profile.terrainPreference || "mixed";
    document.getElementById("profile-intensity").value = profile.intensityPreference || "balanced";
    const equipment = Array.isArray(profile.equipment) ? profile.equipment : profile.equipment && profile.equipment !== "none" ? [profile.equipment] : [];
    document.querySelectorAll('[name="profile-equipment"]').forEach(input => { input.checked = equipment.includes(input.value); });
    document.getElementById("profile-nutrition").checked = Boolean(profile.nutritionEnabled);
    document.getElementById("profile-session-preference").value = profile.sessionPreference || "varied";
    document.getElementById("profile-weekly-volume").value = profile.weeklyVolume ?? "";
    document.getElementById("storage-explained").textContent = authConfig.local ? "Sur cet ordinateur, le serveur enregistre ton compte et ton carnet dans la base SQLite .local-data/cadencio.sqlite. Effacer les cookies ferme ta session. Reconnecte-toi sur le même serveur pour retrouver tes sorties." : "Ton carnet est conservé dans la base en ligne D1. Le même compte sur ce site retrouve les mêmes données sur un autre appareil. Effacer les cookies te déconnecte.";
    document.getElementById("first-name").value = profile.name || "";
    document.getElementById("profile-physio").checked = Boolean(profile.allowPhysiology);
    document.getElementById("legacy-import-box").hidden = !importCandidate;
    document.getElementById("profile-discipline").value = profile.discipline || "route";
    document.getElementById("profile-level").value = profile.level;
    document.getElementById("profile-goal").value = profile.generalGoal || profile.goal;
    document.getElementById("profile-frequency").value = String(profile.frequency);
    document.getElementById("profile-duration-select").value = String(profile.duration);
    document.getElementById("profile-availability").value = profile.availability || "flex";
    document.getElementById("profile-frequency-summary").textContent = profile.frequency;
    document.getElementById("profile-duration-summary").textContent = formatHours(profile.duration);
    const profileLabels = {
      terrain: {mixed:"Mixte",flat:"Plat",rolling:"Vallonné",hilly:"Montagneux"},
      intensity: {progressive:"Très progressif",balanced:"Équilibré",dynamic:"Plus dynamique"},
      equipment: {cadence:"Cadence","heart-rate":"Fréquence cardiaque",power:"Puissance","home-trainer":"Home trainer"},
      sessions: {varied:"Variées",endurance:"Longues et régulières",short:"Courtes et rythmées",technique:"Techniques"}
    };
    document.getElementById("training-profile-summary").innerHTML = [
      ["Terrain", profileLabels.terrain[profile.terrainPreference || "mixed"]],
      ["Progression", profileLabels.intensity[profile.intensityPreference || "balanced"]],
      ["Séances préférées", profileLabels.sessions[profile.sessionPreference || "varied"]],
      ["Capteurs", equipment.length ? equipment.map(item => profileLabels.equipment[item]).filter(Boolean).join(", ") : "Sans capteur"],
      ["Ravitaillement", profile.nutritionEnabled ? "Rappels sur les sorties longues" : "Sans rappel"],
      ["Plus longue sortie", [profile.referenceDistance && profile.referenceDistance + " km", profile.referenceMinutes && profile.referenceMinutes + " min"].filter(Boolean).join(" · ") || "À préciser"],
      ["Volume actuel", profile.weeklyVolume ? profile.weeklyVolume + " min / semaine" : "À préciser"]
    ].map(([label,value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");

    document.getElementById("level").value = profile.level;
    document.getElementById("general-goal").value = profile.generalGoal || "endurance";
    document.getElementById("frequency").value = String(profile.frequency);
    document.getElementById("duration").value = String(profile.duration);
    document.getElementById("availability").value = profile.availability || "week";

    for (const id of ["general-weeks", "target-weeks"]) {
      const select = document.getElementById(id);
      const value = String(profile.planWeeks);
      select.value = [...select.options].some(option => option.value === value) ? value : "8";
    }
    document.getElementById("target-type").value = profile.targetType || "distance";
    document.getElementById("target-description").value = profile.targetDescription || "";
    document.getElementById("target-value").value = profile.targetValue ?? "";
    document.getElementById("reference-minutes").value = profile.referenceMinutes ?? "";
    document.getElementById("reference-distance").value = profile.referenceDistance ?? "";
    document.getElementById("reference-speed").value = profile.referenceSpeed ?? "";
    document.getElementById("target-date").value = profile.deadlineDate || "";

    const goalMode = profile.goalMode || "progress";
    document.querySelector(`input[name="goal-mode"][value="${goalMode}"]`).checked = true;
    document.querySelector(`input[name="timeline-mode"][value="${profile.timelineMode || "weeks"}"]`).checked = true;

    syncGoalMode();
  }

  function renderPage(page) {
    if (page === "dashboard") renderDashboard();
    if (page === "programme") renderProgramme();
    if (page === "progression") renderProgress();
    if (page === "activites") renderActivities();
    if (page === "objectifs") renderGoals();
    if (page === "calendrier") premiumWorkspace.calendar();
    if (page === "profil") {renderProfile(); void loadStrava();}
    if (page === "premium") {
      renderIdentity();
      renderPremiumMetrics();
      premiumWorkspace.render();
    }
  }

  function renderAll() {
    renderIdentity();
    updateProgramCreationAccess();
    renderDashboard();
    renderProgramme();
    renderProgress();
    renderActivities();
    renderPremiumMetrics();
    premiumWorkspace.render();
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
    syncTargetType();
    syncTimelineMode();

    document.querySelectorAll(".choice-card").forEach(card => {
      const input = card.querySelector('input[name="goal-mode"]');
      card.classList.toggle("active", input.checked);
    });
  }

  function syncTargetType() {
    const type = document.getElementById("target-type").value;
    const field = document.getElementById("target-value-field");
    const input = document.getElementById("target-value");
    const targetMode = document.getElementById("goal-mode-target").checked;
    const settings = {
      distance: ["Distance visée en km", 1, 500, "0.1", 80],
      event: ["Distance de l’événement en km (facultatif)", 1, 500, "0.1", 80],
      duration: ["Durée de sortie visée en minutes", 15, 600, 1, 90],
      regularity: ["Nombre de sorties visé par semaine", 1, 7, 1, 3]
    };
    field.hidden = !settings[type];
    input.disabled = !targetMode || !settings[type];
    input.required = targetMode && ["distance", "duration", "regularity"].includes(type);
    if (settings[type]) {
      const [label, min, max, step, sample] = settings[type];
      document.getElementById("target-value-label").textContent = label;
      Object.assign(input, {min, max, step, placeholder: String(sample)});
    }
  }

  function syncTimelineMode() {
    const mode = document.querySelector('input[name="timeline-mode"]:checked').value;

    document.getElementById("target-weeks-option").hidden = mode !== "weeks";
    document.getElementById("target-date-option").hidden = mode !== "date";
    const dateInput = document.getElementById("target-date");
    dateInput.disabled = mode !== "date" || !document.getElementById("goal-mode-target").checked;
    dateInput.required = !dateInput.disabled;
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
      targetValue: Number(document.getElementById("target-value").value) || null,
      referenceMinutes: Number(document.getElementById("reference-minutes").value) || null,
      referenceDistance: Number(document.getElementById("reference-distance").value) || null,
      referenceSpeed: Number(document.getElementById("reference-speed").value) || null,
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
      if (profile.targetType === "other" && !profile.targetDescription) {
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

        const days = (Date.parse(profile.deadlineDate) - Date.parse(parisDate())) / 86_400_000;
        const weeksUntilTarget = Math.ceil(days / 7);
        if (!Number.isFinite(days) || days < 1 || days > 112) {
          toast("Choisis une échéance entre demain et les 16 prochaines semaines.");
          return null;
        }
        profile.planWeeks = weeksUntilTarget;
      }

      profile.goal = profile.targetType;
    }

    profile.planWeeks = clamp(profile.planWeeks, 1, 16);
    profile.frequency = clamp(profile.frequency, 1, 7);
    profile.duration = clamp(profile.duration, 30, 210);

    return profile;
  }

  // ---------------------------------------------------------------------------
  // Génération du programme structuré
  // ---------------------------------------------------------------------------

  function setLoading(active) {
    const overlay = document.getElementById("loading-overlay");
    overlay.classList.toggle("show", active);
    overlay.setAttribute("aria-busy", String(active));
    document.getElementById("loading-message").textContent = "Cadencio construit un programme progressif, puis Gemini affine les consignes…";
  }

  async function generateProgram(profile, destination="programme") {
    if (!canCreateProgram() || savingPlan) return;
    savingPlan = true;
    setLoading(true);
    try {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications en attente avant de créer un programme.");
      acceptAccount(await api("/api/plan", "POST", {revision, profile}));
      selectedProgramWeek = 1;
      renderAll();
      navigate(destination);
      toast(state.plan?.generatedBy === "gemini"
        ? "Ton programme personnalisé avec Gemini est prêt."
        : `Ton programme est prêt. ${state.plan?.aiPersonalization?.message || "Gemini sera retenté lors d’un prochain cycle."}`);
    } catch (error) { toast(error.message); }
    finally {
      savingPlan = false;
      setLoading(false);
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

  function breathingLabel(value) {
    return ({facile: "Respiration facile", controlee: "Respiration contrôlée", marquee: "Respiration difficile", inhabituelle: "Respiration inhabituelle"})[value] || "Respiration non renseignée";
  }

  function openActivityModal(session = null, activity = null) {
    editingActivityId = activity?.id || null;
    const sessionSelect = document.getElementById("activity-session");
    const currentSessionId = activity?.sessionId || session?.id || "";
    const allSessions = getAllSessions();
    const availableSessions = allSessions.filter(item =>
      item.kind === "ride" && (!isDone(item) || item.id === currentSessionId)
    );

    sessionSelect.innerHTML = '<option value="">Sortie libre, non liée au programme</option>' +
      availableSessions.map(item => {
        const weekIndex = allSessions.filter(candidate => candidate.weekNumber === item.weekNumber && candidate.kind !== "recovery").findIndex(candidate => candidate.id === item.id) + 1;
        return `<option value="${escapeHtml(item.id)}">S${item.weekNumber || 1} · Sortie ${weekIndex || 1} · ${escapeHtml(item.title)}</option>`;
      }).join("");
    if (currentSessionId && !availableSessions.some(item=>item.id===currentSessionId)) {
      sessionSelect.add(new Option("Séance du programme archivé",currentSessionId));
    }
    sessionSelect.value = currentSessionId;
    document.getElementById("activity-discipline").value=activity?.discipline || state.profile.discipline;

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
    document.getElementById("activity-breathing").value = activity?.breathing || "controlee";
    document.getElementById("activity-extra").open = Boolean(activity && [
      activity.averageHeartRate, activity.averageCadence, activity.elevationGain, activity.averagePower, activity.calories
    ].some(value => value != null));
    document.getElementById("activity-terrain").value = activity?.terrain || (state.profile.ridingPlace==="indoor"?"indoor":"unknown");
    document.getElementById("activity-conditions").value = activity?.conditions || "unknown";
    document.querySelectorAll("[data-physio]").forEach(field => { field.hidden = !state.profile.allowPhysiology; });
    document.getElementById("activity-bpm").value = activity?.averageHeartRate ?? "";
    document.getElementById("activity-cadence").value = activity?.averageCadence ?? "";
    document.getElementById("activity-elevation").value = activity?.elevationGain ?? "";
    document.getElementById("activity-power").value = activity?.averagePower ?? "";
    document.getElementById("activity-calories").value = activity?.calories ?? "";
    document.getElementById("activity-notes").value = activity?.notes || "";
    updateActivitySpeedPreview();
    openOverlay("activity-modal-backdrop", "activity-distance");
  }

  function updateActivitySpeedPreview() {
    const distance = Number(document.getElementById("activity-distance").value);
    const hours = Number(document.getElementById("activity-hours").value || 0);
    const minutes = Number(document.getElementById("activity-minutes").value || 0);
    const duration = hours * 60 + minutes;
    const preview = document.getElementById("activity-speed-preview");

    if (!Number.isFinite(distance) || distance <= 0 || duration <= 0) {
      preview.textContent = "Vitesse moyenne calculée sur le temps renseigné · —";
      return;
    }

    preview.textContent = `Vitesse moyenne calculée sur le temps renseigné · ${formatSpeed(distance / (duration / 60))}`;
  }

  function hideActivityModal() {
    closeOverlay("activity-modal-backdrop");
    editingActivityId = null;
  }

  async function saveActivityFromForm(event) {
    event.preventDefault();
    const rawDistance = document.getElementById("activity-distance").value;
    const distance = rawDistance === "" ? null : Number(rawDistance);
    const hours = Number(document.getElementById("activity-hours").value || 0);
    const minutes = Number(document.getElementById("activity-minutes").value || 0);
    const duration = hours * 60 + minutes;
    const dateValue = document.getElementById("activity-date").value;

    if (distance !== null && (!Number.isFinite(distance) || distance <= 0 || distance > 1000)) {
      toast("Indique une distance valide en kilomètres.");
      return;
    }
    if (!Number.isFinite(duration) || duration <= 0 || duration > 1440 ||
        !Number.isInteger(hours) || !Number.isInteger(minutes) ||
        hours < 0 || hours > 24 || minutes < 0 || minutes > 59) {
      toast("Vérifie les heures et les minutes de ta sortie.");
      return;
    }
    if (distance * 60 / duration > 120) {
      toast("Vérifie la distance et le temps indiqués.");
      return;
    }
    if (!dateValue || dateValue > parisDate()) {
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
      const rawValue = document.getElementById(inputId).closest("[hidden]") ? "" : document.getElementById(inputId).value.trim();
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
      id: editingActivityId || `activity-${crypto.randomUUID()}`,
      createdAt: state.completed.find(item => item.id === editingActivityId)?.createdAt || new Date().toISOString(),
      discipline: document.getElementById("activity-discipline").value,
      terrain: document.getElementById("activity-terrain").value,
      conditions: document.getElementById("activity-conditions").value,
      sessionId,
      title: document.getElementById("activity-title").value.trim() || "Sortie vélo",
      date: new Date(`${dateValue}T12:00:00Z`).toISOString(),
      distance: distance===null?null:Math.round(distance * 10) / 10,
      duration,
      averageSpeed: distance===null?null:Math.round((distance / (duration / 60)) * 10) / 10,
      feeling,
      breathing: document.getElementById("activity-breathing").value,
      notes: document.getElementById("activity-notes").value.trim(),
      ...optionalMetrics
    };

    const existingIndex = state.completed.findIndex(item => item.id === editingActivityId);
    const isEditingExistingActivity = existingIndex >= 0;
    if (isEditingExistingActivity) state.completed[existingIndex] = activity;
    else state.completed.push(activity);

    state.plan = refreshProgram(state.plan, state.completed, new Date(),state.schedule);
    save();
    hideActivityModal();
    renderAll();
    if (await syncAccountData()) toast(isEditingExistingActivity ? "Sortie modifiée." : "Sortie enregistrée.");
  }

  // ---------------------------------------------------------------------------
  // Événements
  // ---------------------------------------------------------------------------

  function showAuthPanel(panelName) {
    document.getElementById("auth-account-panel").hidden = panelName !== "account";
    document.getElementById("auth-onboarding-panel").hidden = panelName !== "onboarding";
    document.getElementById("auth-quickstart-panel").hidden = panelName !== "quickstart";
  }

  function renderAuth() {
    const register = location.pathname === "/inscription";
    const sites = authConfig.mode === "sites";
    document.getElementById("auth-title").textContent = sites ? "Ton espace Cadencio privé" : register ? "Créer mon compte" : "Me connecter";
    document.getElementById("auth-intro").textContent = sites
      ? "Cet aperçu utilise ton identité ChatGPT. Sur la version autonome, Cadencio envoie un lien de connexion à ton adresse e-mail."
      : "Entre ton adresse e-mail. Nous t’envoyons un lien sécurisé valable 15 minutes. Si tu es nouveau, ton compte sera créé après confirmation.";
    document.getElementById("auth-submit").textContent="Recevoir mon lien sécurisé";
    document.getElementById("auth-submit").disabled=!authConfig.ready;
    document.getElementById("auth-error").dataset.state = "error";
    document.getElementById("auth-error").textContent = !authConfig.ready ? "La connexion par e-mail est momentanément indisponible." : "";
    document.getElementById("auth-form").hidden = sites;
    document.getElementById("sites-sign-in").hidden = !sites;
    document.getElementById("local-auth-link").hidden = true;
    showAuthPanel("account");
  }

  function showApp() {
    document.getElementById("auth-screen").classList.remove("visible");
    document.querySelector(".app-shell").hidden = false;
    document.body.classList.add("app-ready");
    if (location.pathname !== "/mon-espace") history.replaceState(null, "", "/mon-espace" + location.hash);
    const requested = location.hash.slice(1);
    navigate(Object.hasOwn(PAGE_NAMES, requested) ? requested : "dashboard");
    renderAll();
  }

  function findLegacyState(email) {
    try {
      const users = JSON.parse(localStorage.getItem(USERS_KEY) || "{}");
      const user = users[email.toLowerCase()];
      if (user?.email?.toLowerCase() !== email.toLowerCase() || !user.id) return null;
      const legacy = JSON.parse(localStorage.getItem(STORAGE_KEY + "_" + user.id));
      return legacy && typeof legacy.profile === "object" && Array.isArray(legacy.completed) ? legacy : null;
    } catch { return null; }
  }

  async function initialiseAccount() {
    try {
      authConfig = await api("/api/config");
      renderAuth();
      const result = await api("/api/account");
      acceptAccount(result);
      importCandidate = findLegacyState(currentUser.email);
      const week = state.plan?.weeks?.find(item => item.endDate >= parisDate());
      selectedProgramWeek = week?.weekNumber || 1;
      if (state.profile.onboardingComplete) {
        showApp();
        const payment = new URLSearchParams(location.search).get("paiement");
        const strava=new URLSearchParams(location.search).get("strava");
        if(strava) toast(strava==="connected"?"Strava est connecté.":strava==="refused"?"Autorisation Strava refusée.":"Connexion Strava impossible. Réessaie depuis ton profil.");
        if (payment === "retour") {
          toast(state.premium ? "Ton abonnement est actif." : "Vérification de ton abonnement par Stripe en cours.");
          if (!state.premium) {
            for (let attempt = 0; attempt < 5; attempt += 1) {
              await new Promise(resolve => setTimeout(resolve, 1800));
              const verified = await api("/api/account");
              if (verified.data.premium && savedCount === editCount) {
                acceptAccount(verified);
                renderAll();
                toast("Ton abonnement est actif.");
                break;
              }
            }
          }
        }
        if (payment === "annule") toast("La session Stripe a été fermée.");
        return;
      }
      showAuthPanel("onboarding");
      if (importCandidate) document.getElementById("onboarding-import").hidden = false;
    } catch (error) {
      renderAuth();
      if (error.status !== 401) document.getElementById("auth-error").textContent = error.message;
    }
  }

  document.getElementById("auth-form").addEventListener("submit", async event => {
    event.preventDefault();
    const email = document.getElementById("auth-email").value.trim();
    const status = document.getElementById("auth-error");
    const submit = document.getElementById("auth-submit");
    const localLink = document.getElementById("local-auth-link");
    status.textContent = "";
    localLink.hidden = true;
    submit.disabled = true;
    try {
      const result = await api("/api/auth/link", "POST", {email});
      status.dataset.state = "success";
      status.textContent = result.localLink ? "Lien de connexion créé pour cet essai local." : "Vérifie ta boîte mail. Le lien est valable 15 minutes.";
      if (result.localLink) {
        const url = new URL(result.localLink);
        if (url.origin !== location.origin) throw new Error("Le lien de test ne correspond pas à ce site.");
        localLink.href = url.href;
        localLink.hidden = false;
      }
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = error.message;
    } finally { submit.disabled = false; }
  });

  installOnboarding(async (profile,create)=>{
    state.profile={...state.profile,...profile};
    save();
    if (!await syncAccountData()) throw new Error("Le profil n’a pas pu être enregistré. Réessaie.");
    showApp();
    if (create) await generateProgram(state.profile,"dashboard");
    else navigate("dashboard");
  });

  document.getElementById("logout-button").addEventListener("click", async () => {
    if (!await syncAccountData()) {
      toast("Enregistre d’abord tes modifications en attente.");
      return;
    }
    if (authConfig.mode === "sites") {
      try { await api("/api/auth/logout","POST"); location.assign("/signout-with-chatgpt?return_to=%2F"); } catch (e) { toast(e.message); }
      return;
    }
    try { await api("/api/auth/logout", "POST"); location.assign("/"); }
    catch (error) { toast(error.message); }
  });

  document.addEventListener("click", event => {
    const workoutButton = event.target.closest("[data-open-session]");
    if (workoutButton) {
      const session = getAllSessions().find(item => item.id === workoutButton.dataset.openSession);
      if (session) {
        selectedProgramWeek = Number(session.weekNumber) || 1;
        focusedSessionId = session.id;
        navigate("programme");
        document.querySelector("#programme-list .session-card[open]")?.scrollIntoView?.({block: "nearest"});
      }
      return;
    }
    const premiumTool = event.target.closest("[data-premium-open]");
    if (premiumTool && state.premium) {
      navigate("premium");
      premiumWorkspace.open(premiumTool.dataset.premiumOpen, premiumTool.dataset.sessionId);
      document.querySelector(".premium-tabs [aria-selected=true]")?.focus();
      return;
    }
    const pageButton = event.target.closest("[data-page]");

    if (pageButton) {
      pageButton.closest(".programme-options")?.removeAttribute("open");
      navigate(pageButton.dataset.page);
      return;
    }

    const addGoalButton = event.target.closest("[data-add-goal]");
    if (addGoalButton) {
      openGoalModal();
      return;
    }

    const deleteGoalButton = event.target.closest("[data-delete-goal]");
    if (deleteGoalButton) {
      showModal("Supprimer cet objectif ?", "Son suivi sera retiré de ton carnet. Les sorties associées restent dans l’historique.", "Supprimer", async ()=>{
        state.goals=state.goals.filter(item=>item.id!==deleteGoalButton.dataset.deleteGoal);
        save(); renderGoals(); if(await syncAccountData()) toast("Objectif supprimé.");
      });
      return;
    }

    const addActivityButton = event.target.closest("[data-add-activity]");
    if (addActivityButton) {
      openActivityModal();
      return;
    }

    const deleteActivityButton = event.target.closest("[data-delete-activity]");
    if (deleteActivityButton) {
      showModal("Supprimer cette sortie ?", "Tes statistiques et l’ajustement du programme seront recalculés.", "Supprimer", async () => {
        state.completed = state.completed.filter(item => item.id !== deleteActivityButton.dataset.deleteActivity);
        state.plan = refreshProgram(state.plan, state.completed, new Date(),state.schedule);
        save();
        renderAll();
        if (await syncAccountData()) toast("Sortie supprimée.");
      });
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
    if (!canCreateProgram()) {
      showProgramCreationPaywall();
      return;
    }

    const profile = collectProfile();

    if (!profile) {
      return;
    }

    if (state.plan) {
      const old=state.plan;
      showModal("Remplacer le programme actif ?", "Le cycle « "+old.title+" » sera archivé avec ses séances. Le nouveau prévoit "+Math.min(4,profile.frequency)+" sortie(s) par semaine, jusqu’à "+formatHours(profile.duration)+", pour "+getObjectiveTitle(profile)+".","Archiver et créer",()=>generateProgram(profile));
    } else await generateProgram(profile);
  });

  document.querySelectorAll('input[name="goal-mode"]').forEach(input => {
    input.addEventListener("change", syncGoalMode);
  });

  document.querySelectorAll('input[name="timeline-mode"]').forEach(input => {
    input.addEventListener("change", syncTimelineMode);
  });

  document.getElementById("target-type").addEventListener("change", syncTargetType);

  document.getElementById("readiness-quick").addEventListener("click", () => {
    document.getElementById("programme-coach").scrollIntoView({block: "start"});
    const edit = document.getElementById("revise-target");
    if (!edit.hidden) edit.focus({preventScroll: true});
  });

  document.getElementById("programme-week-select").addEventListener("change", event => {
    selectedProgramWeek = Number(event.target.value);
    renderProgramme();
  });

  let confirmedPhysiologyRemoval=false;
  document.getElementById("profile-form").addEventListener("submit", async event => {
    event.preventDefault();

    const name = document.getElementById("first-name").value.trim();
    if (!name) {
      toast("Renseigne ton prénom ou ton pseudo.");
      return;
    }
    if (!confirmedPhysiologyRemoval && state.profile.allowPhysiology && !document.getElementById("profile-physio").checked && state.completed.some(a=>a.averageHeartRate!=null || a.calories!=null)) {
      showModal("Retirer les mesures physiologiques ?", "Les fréquences cardiaques et les calories déjà enregistrées seront retirées de tes sorties.", "Retirer les mesures", ()=>{
        confirmedPhysiologyRemoval=true;
        document.getElementById("profile-form").requestSubmit();
      });
      return;
    }
    confirmedPhysiologyRemoval=false;
    state.profile.ridingPlace=document.getElementById("profile-place").value;
    state.profile.referenceMinutes=Number(document.getElementById("profile-reference").value) || null;
    state.profile.referenceDistance=Number(document.getElementById("profile-reference-distance").value) || null;
    state.profile.referenceSpeed=Number(document.getElementById("profile-speed").value) || null;
    state.profile.terrainPreference=document.getElementById("profile-terrain").value;
    state.profile.intensityPreference=document.getElementById("profile-intensity").value;
    state.profile.equipment=[...document.querySelectorAll('[name="profile-equipment"]:checked')].map(input => input.value);
    state.profile.nutritionEnabled=document.getElementById("profile-nutrition").checked;
    state.profile.sessionPreference=document.getElementById("profile-session-preference").value;
    state.profile.weeklyVolume=Number(document.getElementById("profile-weekly-volume").value) || null;
    state.profile.name = name;
    state.profile.allowPhysiology = document.getElementById("profile-physio").checked;
    if (!state.profile.allowPhysiology) {
      state.completed = state.completed.map(item => ({...item, averageHeartRate: null, calories: null}));
    }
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
    if (await syncAccountData()) toast(state.plan ? "Ton profil et tes séances futures ont été mis à jour." : "Ton profil a été mis à jour.");
  });

  async function openBilling(action) {
    try {
      const result = await api("/api/billing/" + action, "POST");
      location.assign(result.url);
    } catch (error) { toast(error.message); }
  }

  document.getElementById("activate-premium").addEventListener("click", () => openBilling("checkout"));
  document.getElementById("manage-billing").addEventListener("click", () => openBilling("portal"));
  const targetDialog = document.getElementById("target-dialog");
  document.getElementById("revise-target").addEventListener("click", () => {
    const target = state.plan?.target;
    if (!target) return;
    const limits = {
      distance: ["Distance visée en km", 1, 500, 0.1],
      event: ["Distance de l’événement en km", 1, 500, 0.1],
      duration: ["Durée visée en minutes", 15, 600, 1],
      regularity: ["Nombre de sorties par semaine", 1, 7, 1]
    };
    const [label, min, max, step] = limits[target.type];
    document.getElementById("new-target-label").textContent = label;
    Object.assign(document.getElementById("new-target"), {min, max, step, value: target.value ?? ""});
    document.getElementById("target-error").textContent = "";
    targetDialog.showModal();
  });
  document.getElementById("target-cancel").addEventListener("click", () => targetDialog.close());
  document.getElementById("target-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications en attente.");
      const value = Number(document.getElementById("new-target").value);
      acceptAccount(await api("/api/plan", "PATCH", {revision, value}));
      targetDialog.close();
      renderAll();
      toast("Cap ajusté.");
    } catch (error) { document.getElementById("target-error").textContent = error.message; }
    finally { button.disabled = false; }
  });
  document.getElementById("coach-button").addEventListener("click", async event => {
    const button = event.currentTarget;
    const advice = document.getElementById("coach-advice");
    button.disabled = true;
    advice.hidden = false;
    advice.textContent = "Lecture du programme…";
    try {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications avant de demander un conseil.");
      const result = await api("/api/coach", "POST");
      advice.textContent = (result.source === "gemini" ? "Conseil personnalisé par Gemini · " : "Conseil Cadencio · ") + result.advice;
    } catch (error) { advice.textContent = error.message; }
    finally { button.disabled = false; }
  });
  document.getElementById("coach-test").addEventListener("click", () => {
    coachStatusLoaded = false;
    void loadCoachStatus(true);
  });

  document.getElementById("coach-chat-form").addEventListener("submit", async event => {
    event.preventDefault();
    const input = document.getElementById("coach-question");
    const question = input.value.trim();
    if (!question) return;
    const button = event.currentTarget.querySelector("button");
    const messages = document.getElementById("coach-messages");
    const append = (role, text) => {
      const bubble = document.createElement("div");
      bubble.className = "coach-message " + role;
      bubble.textContent = text;
      messages.append(bubble);
      messages.scrollTop = messages.scrollHeight;
      return bubble;
    };
    append("user", question);
    input.value = "";
    button.disabled = true;
    input.disabled = true;
    const pending = append("assistant pending", "Gemini analyse ton programme…");
    try {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications avant de poser ta question.");
      const result = await api("/api/coach/chat", "POST", {question, revision});
      if (result.account) {
        acceptAccount(result.account);
        renderAll();
      }
      pending.classList.remove("pending");
      pending.textContent = result.advice + (result.modifiedCount ? `\n\n✓ ${result.modifiedCount} séance${result.modifiedCount > 1 ? "s" : ""} future${result.modifiedCount > 1 ? "s" : ""} mise${result.modifiedCount > 1 ? "s" : ""} à jour.` : "");
    } catch (error) {
      pending.classList.remove("pending");
      pending.classList.add("error");
      pending.textContent = error.message;
    } finally {
      button.disabled = false;
      input.disabled = false;
      input.focus();
    }
  });

  document.getElementById("weekly-ai-analysis").addEventListener("click", async event => {
    const button = event.currentTarget;
    const output = document.getElementById("weekly-ai-result");
    button.disabled = true;
    output.hidden = false;
    output.textContent = "Gemini analyse tes sorties, tes sensations et les séances à venir…";
    try {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications avant de lancer l’analyse.");
      const result = await api("/api/coach", "POST");
      output.textContent = result.advice;
    } catch (error) { output.textContent = error.message; }
    finally { button.disabled = false; }
  });

  document.getElementById("modal-close").addEventListener("click", () => {
    closeOverlay("modal-backdrop");
    modalAction = null;
  });

  document.getElementById("modal-confirm").addEventListener("click", () => {
    closeOverlay("modal-backdrop");
    const action = modalAction;
    modalAction = null;

    if (action) {
      action();
    }
  });

  document.getElementById("modal-backdrop").addEventListener("click", event => {
    if (event.target.id === "modal-backdrop") {
      closeOverlay("modal-backdrop");
      modalAction = null;
    }
  });

  document.getElementById("help-button").addEventListener("click", () => {
    showModal(
      "Bienvenue sur Cadencio",
      "Ouvre Mon programme pour préparer ton cycle. Dans Calendrier, place tes séances aux jours qui te conviennent. Après avoir roulé, ajoute ta sortie puis choisis la séance correspondante. Le profil indique où ton carnet est sauvegardé."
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
        "L'export du programme est inclus dans Premium. Tu peux continuer à consulter et suivre ton programme avec l'offre gratuite. Retrouve les détails de l’offre sur la page Premium."
      );
      return;
    }

    const lines = [
      "CADENCIO — MON PROGRAMME",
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
    link.download = "cadencio-mon-programme.txt";
    link.click();
    URL.revokeObjectURL(url);
    toast("Programme exporté.");
  });

  document.getElementById("export-history").addEventListener("click", () => {
    if (!state.premium) {
      showModal(
        "Fonctionnalité Premium",
        "L'export CSV de l'historique est inclus dans Premium. Tu peux récupérer tes données depuis la sauvegarde de ton profil."
      );
      return;
    }

    const rows = [
      ["Date", "Séance", "Distance (km)", "Durée (min)", "Vitesse moyenne (km/h)", "FC moyenne (bpm)", "Cadence moyenne (tr/min)", "Dénivelé positif (m)", "Puissance moyenne (W)", "Calories (kcal)", "Ressenti", "Respiration"],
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
        feelingLabel(item.feeling),
        breathingLabel(item.breathing)
      ])
    ];

    const csv = "\uFEFF" + rows.map(row =>
      row.map(value => {
        const cell = String(value);
        return `"${(/^[=+@\-\t\r]/.test(cell) ? "'" + cell : cell).replaceAll('"', '""')}"`;
      }).join(";")
    ).join("\n");

    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cadencio-historique.csv";
    link.click();
    URL.revokeObjectURL(url);
    toast("Historique exporté.");
  });

  document.getElementById("backup-export").addEventListener("click", () => {
    const payload = {
      app: "Cadencio",
      version: 16,
      exportedAt: new Date().toISOString(),
      data: {profile: state.profile, plan: state.plan, planArchives: state.planArchives, completed: state.completed, goals: state.goals, schedule: state.schedule}
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cadencio-sauvegarde-${formatDateForInput(new Date())}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast("Sauvegarde téléchargée.");
  });

  document.getElementById("backup-import-trigger").addEventListener("click", () => {
    document.getElementById("backup-import-file").click();
  });

  async function restoreBackup(importedState) {
    if (!await syncAccountData()) return;
    let candidate = normaliseStoredState(importedState);
    if (!Object.hasOwn(importedState, "schedule")) delete candidate.schedule;
    candidate.profile = {...candidate.profile, allowPhysiology: Boolean(state.profile.allowPhysiology)};
    candidate.profile.onboardingComplete = Boolean(candidate.profile.name);
    try {
      acceptAccount(await api("/api/account?restaurer=1", "PUT", {revision, data: candidate}));
      importCandidate = null;
      document.getElementById("onboarding-import").hidden = true;
      if (state.profile.onboardingComplete) showApp();
      toast("Sauvegarde restaurée.");
    } catch (error) {
      if (error.status === 409) setSyncError(error);
      toast(error.message);
    }
  }

  function confirmRestore(candidate) {
    if (!candidate || !candidate.profile || !Array.isArray(candidate.completed)) {
      showModal("Import impossible", "Le fichier ne ressemble pas à une sauvegarde de ton espace Cadencio.");
      return;
    }
    showModal("Restaurer cette sauvegarde ?", "Le profil, les programmes, les objectifs et les sorties de ce compte seront remplacés par le contenu du fichier. Tu peux d’abord télécharger une copie actuelle depuis le profil.",
    "Restaurer", () => restoreBackup(candidate));
  }

  document.getElementById("legacy-import").addEventListener("click", () => confirmRestore(importCandidate));
  document.getElementById("onboarding-import").addEventListener("click", () => confirmRestore(importCandidate));
  document.getElementById("backup-import-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 12_000_000) throw new Error("Cette sauvegarde dépasse 12 Mo.");
      const payload = JSON.parse(await file.text());
      const account = Array.isArray(payload?.accounts)
        ? payload.accounts.find(item => typeof item?.email === "string" && item.email.toLowerCase() === currentUser.email.toLowerCase()) : null;
      confirmRestore(account?.data || account?.state || payload?.data || payload);
    } catch (error) { showModal("Import impossible", error.message || "Le fichier ne peut pas être lu."); }
    finally { event.target.value = ""; }
  });

  document.getElementById("reset-data").addEventListener("click", () => {
    showModal("Supprimer ton compte Cadencio ?", "Ton profil, tes programmes, tes objectifs et tes sorties seront supprimés de Cadencio.", "Supprimer", async () => {
      try {
        if (pendingSync) await pendingSync;
        clearTimeout(saveTimer);
        await api("/api/account", "DELETE");
        savedCount = editCount;
        location.assign("/");
      } catch (error) { toast(error.message); }
    });
  });

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------

  function formatDateForInput(date) {
    return parisDate(date);
  }

  function shortDay(date) {
    return new Intl.DateTimeFormat("fr-FR", {day: "numeric", month: "short", timeZone: "Europe/Paris"})
      .format(new Date(date + "T12:00:00Z"));
  }

  const targetDateInput = document.getElementById("target-date");
  const start = Date.parse(parisDate());
  targetDateInput.min = new Date(start + 86_400_000).toISOString().slice(0, 10);
  targetDateInput.max = new Date(start + 112 * 86_400_000).toISOString().slice(0, 10);
  const premiumWorkspace = createPremiumWorkspace({
    getState: () => state,
    getSessions: getAllSessions,
    onCalendarContent: hasRides => renderPageAdvertisement("calendrier", hasRides),
    async saveSchedule(sessionId, date) {
      if (!await syncAccountData()) throw new Error("Enregistre tes modifications en attente.");
      try {
        acceptAccount(await api("/api/calendar", "PATCH", {revision, sessionId, date}));
        renderDashboard();
        renderProgramme();
      } catch (error) {
        if (error.status === 409) setSyncError(error);
        throw error;
      }
    }
  });
  window.addEventListener("popstate",()=>{ if(document.body.classList.contains("app-ready")) navigate(location.hash.slice(1) || "dashboard",true); });
  const loadStrava=installStrava(api,showModal,toast);
  document.getElementById("progress-window").addEventListener("change",renderProgress);
  document.getElementById("activities-filter").addEventListener("input",renderActivities);
  document.getElementById("goal-type").addEventListener("change",syncGoalField);
  document.getElementById("toggle-preview").addEventListener("click",async e=>{
    const button=e.currentTarget; button.disabled=true;
    try { if (!await syncAccountData()) return; acceptAccount(await api("/api/preview","POST",{enabled:!premiumPreview})); renderAll(); toast(premiumPreview?"Aperçu de test ouvert.":"Retour à l’offre gratuite."); }
    catch(error){toast(error.message);} finally {button.disabled=false;}
  });
  document.addEventListener("click",async e=>{
    const b=e.target.closest("[data-missed],[data-plan-date],[data-edit-goal],[data-finish-goal]");
    if (!b) return;
    if (b.hasAttribute("data-plan-date")) {navigate("calendrier"); premiumWorkspace.calendar(b.dataset.sessionId);document.getElementById("calendar-date").focus();return;}
    if (b.dataset.editGoal) {openGoalModal(state.goals.find(g=>g.id===b.dataset.editGoal));return;}
    if (b.dataset.finishGoal) {
      const g=state.goals.find(g=>g.id===b.dataset.finishGoal);
      if (g.finished && state.goals.filter(item=>!item.finished).length >= (state.premium?10:1)) {toast("Termine un objectif en cours avant de rouvrir celui-ci.");return;}
      g.finished=!g.finished;save();renderGoals();if(await syncAccountData()) toast(g.finished?"Objectif terminé.":"Objectif rouvert.");return;
    }
    b.disabled=true;
    try { if (!await syncAccountData()) return; const sessionId=b.dataset.missed;
      acceptAccount(await api("/api/plan/session","PATCH",{revision,sessionId,missed:!state.plan.missed?.includes(sessionId)}));
      focusedSessionId=sessionId;renderAll();toast("Statut de la séance enregistré.");
    } catch(error){toast(error.message);} finally {b.disabled=false;}
  });
  document.getElementById("availability-form").addEventListener("submit",async e=>{
    e.preventDefault();
    if (!await syncAccountData()) return;
    const body={revision,frequency:Number(document.getElementById("cycle-slots").value),duration:Number(document.getElementById("cycle-minutes").value)};
    try { const diff=await api("/api/plan/availability","POST",body);
      showModal("Adapter les séances à venir ?", "Séances à placer : "+diff.before+" → "+diff.after+". Temps total correspondant : "+diff.priorMinutes+" → "+diff.newMinutes+" min. La version précédente sera archivée.","Appliquer",async()=>{
        try {acceptAccount(await api("/api/plan/availability","PATCH",body));renderAll();toast("Programme mis à jour.");} catch(error){toast(error.message);}
      });
    } catch(error){toast(error.message);}
  });
  const linkDialog=document.getElementById("link-ride-dialog");
  document.addEventListener("click",e=>{
    const id=e.target.closest("[data-link-existing]")?.dataset.linkExisting;
    if (!id) return;
    const session=getAllSessions().find(s=>s.id===id);
    const options=visibleActivities().filter(a=>!a.sessionId);
    if (!options.length) { toast("Aucune sortie libre dans la période visible de ton historique.");return; }
    linkDialog.dataset.session=id;
    document.getElementById("link-ride-session").textContent=session.title+" · "+session.duration+" min prévues";
    const select=document.getElementById("link-ride-choice");
    select.replaceChildren(...options.map(a=>new Option(shortDay(parisDate(new Date(a.date)))+" · "+a.title+" · "+a.duration+" min",a.id)));
    linkDialog.showModal();
  });
  document.getElementById("link-ride-cancel").addEventListener("click",()=>linkDialog.close());
  document.getElementById("link-ride-form").addEventListener("submit",async e=>{
    e.preventDefault();
    const ride=state.completed.find(a=>a.id===document.getElementById("link-ride-choice").value && !a.sessionId);
    if (!ride || state.completed.some(a=>a.sessionId===linkDialog.dataset.session)) {toast("Cette association a changé. Recharge ton carnet.");return;}
    ride.sessionId=linkDialog.dataset.session;save();
    if (await syncAccountData()) { linkDialog.close();renderAll();toast("Sortie associée à la séance."); }
  });
  const collapseButton=document.getElementById("collapse-menu");
  const sidebarNav=document.querySelectorAll(".sidebar .nav-item");
  sidebarNav.forEach(b=>{const label=b.querySelector("span")?.textContent.trim();if(label){b.title=label;b.setAttribute("aria-label",label);}});
  function setSidebar(compact) {
    appShell.classList.toggle("compact-menu",compact);
    collapseButton.setAttribute("aria-expanded",String(!compact));
    collapseButton.title=compact?"Développer la barre latérale":"Réduire la barre latérale";
    collapseButton.setAttribute("aria-label",collapseButton.title);
  }
  try {setSidebar(localStorage.getItem("cadencio-menu-compact")==="yes");} catch {setSidebar(false);}
  collapseButton.addEventListener("click",()=>{
    const compact=!appShell.classList.contains("compact-menu");setSidebar(compact);
    try {localStorage.setItem("cadencio-menu-compact",compact?"yes":"no");} catch {}
  });
  void initialiseAccount();
})();
