import {advanceTimer, comparePeriods, dateKey, exportCalendar, scheduleBounds, scheduledDate, shiftDay, weekStart} from "./premium-model.js";
import {parisDate} from "./training.js";
import {escapeHtml, workoutTimeline} from "./workout.js";

const fullDate = new Intl.DateTimeFormat("fr-FR", {day: "numeric", month: "long", timeZone: "UTC"});
const dayLabel = new Intl.DateTimeFormat("fr-FR", {weekday: "short", day: "numeric", month: "short", timeZone: "UTC"});
const metric = new Intl.NumberFormat("fr-FR", {maximumFractionDigits: 1});
const signed = new Intl.NumberFormat("fr-FR", {maximumFractionDigits: 0, signDisplay: "exceptZero"});
const todayKey = () => parisDate();
const dayText = (date, formatter = fullDate) => formatter.format(new Date(date + "T12:00:00Z"));

export function createPremiumWorkspace({getState, getSessions, saveSchedule}) {
  const id = name => document.getElementById(name);
  const allTabs = [...document.querySelectorAll("[data-premium-tab]")];
  const calendarSelect = id("calendar-session");
  const calendarDate = id("calendar-date");
  const calendarForm = id("calendar-form");
  const timerSelect = id("timer-session");
  let active = "compare";
  let monthMode = false;
  let calendarWeek = weekStart(todayKey());
  let visiblePlanId = null;
  let calendarBusy = false;
  let periodDefaults = false;
  let timer = {sessionId: "", status: "ready", index: 0, remaining: 0, endsAt: 0};
  let intervals = [];
  let ticker;
  let paintedInterval;

  function rideSessions() {
    return getSessions().filter(session => session.kind === "ride");
  }

  function sessionOptions(sessions, label) {
    return sessions.map(session => `<option value="${escapeHtml(session.id)}">${escapeHtml(label(session))}</option>`).join("");
  }

  function setStatus(node, text, error = false) {
    node.dataset.state = error ? "error" : "success";
    node.textContent = text;
  }

  function renderCalendar(preferredSession = "", preferredDate = "") {
    const {plan, schedule, completed} = getState();
    const sessions = rideSessions();
    const today = todayKey();
    const bounds = scheduleBounds(plan, today);
    const done = new Set(completed.map(ride => ride.sessionId));
    const upcoming = sessions.filter(session => !done.has(session.id));
    const scheduled = sessions.filter(session => scheduledDate(schedule, session.id));
    const canPlan = upcoming.length > 0 && bounds.min <= bounds.max;
    id("export-calendar").hidden = !getState().premium;
    id("export-calendar").disabled = !scheduled.length;
    id("calendar-content").hidden = false;
    id("calendar-empty").hidden = Boolean(sessions.length);
    id("calendar-empty-text").textContent = plan ? "Ce cycle n’a pas de séance vélo à placer." : "Aucun programme pour le moment. Tes sorties enregistrées apparaissent ci-dessous.";
    id("calendar-create").textContent = plan ? "Créer un nouveau programme" : "Créer mon programme";
    id("calendar-subtitle").textContent = plan ? plan.title : "Séances planifiées et activités enregistrées.";
    if (preferredDate) calendarWeek = weekStart(preferredDate);
    let first = calendarWeek, days = 7;
    if (monthMode) {
      const month = (preferredDate || shiftDay(calendarWeek,3)).slice(0,7) + "-01";
      first = weekStart(month);
      const nextMonth = new Date(month+"T12:00:00Z");nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
      days = Math.ceil((Date.parse(nextMonth.toISOString().slice(0,10))-Date.parse(first))/86400000/7)*7;
      id("calendar-range").textContent = new Intl.DateTimeFormat("fr-FR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(month+"T12:00:00Z"));
    } else id("calendar-range").textContent = "Du " + dayText(first) + " au " + dayText(shiftDay(first,6));
    id("calendar-prev").disabled = false; id("calendar-next").disabled = false;
    id("calendar-heading").textContent = monthMode?"Planning du mois":"Planning de la semaine";
    id("calendar-mode").textContent = monthMode ? "Vue semaine" : "Vue mois";
    id("calendar-grid").classList.toggle("month-view",monthMode);
    const previousSelected = calendarSelect.value;
    const previousDate = dateKey(calendarDate.value);
    const selected = upcoming.find(session => session.id === (preferredSession || previousSelected))
      || upcoming.find(session => !scheduledDate(schedule, session.id)) || upcoming[0];
    calendarForm.hidden = !canPlan;
    calendarSelect.innerHTML = sessionOptions(upcoming, session => "S" + session.weekNumber + " · " + session.title + " · " + session.duration + " min");
    calendarSelect.value = selected?.id || "";
    calendarDate.min = bounds.min;
    calendarDate.max = bounds.max;
    const planned = selected && scheduledDate(schedule, selected.id);
    const wanted = preferredDate || (preferredSession ? (planned || bounds.min) : (previousDate || planned || bounds.min));
    calendarDate.value = wanted >= bounds.min && wanted <= bounds.max ? wanted : bounds.min;
    id("calendar-remove").hidden = !planned;
    id("calendar-save").disabled = calendarBusy;
    id("calendar-remove").disabled = calendarBusy;
    const cutoff = new Date(); cutoff.setMonth(cutoff.getMonth()-(getState().premium?12:1));
    const byDate=new Map();
    for (const activity of completed) {
      const when=new Date(activity.date);
      if (when<cutoff) continue;
      const date=parisDate(when);
      if (!byDate.has(date)) byDate.set(date,[]);
      byDate.get(date).push(activity);
    }
    id("calendar-grid").innerHTML = Array.from({length: days}, (_, index) => {
      const date = shiftDay(first, index);
      const rides = scheduled.filter(session => scheduledDate(schedule, session.id) === date);
      const recorded = byDate.get(date) || [];
      const goals = getState().goals.filter(g=>g.deadline===date);
      const parts=rides.map(session => `<button class="calendar-event" type="button" data-open-session="${escapeHtml(session.id)}">${escapeHtml(session.title)}<span>${session.duration} min · ${done.has(session.id)?"Réalisée":plan.missed?.includes(session.id)?"Non réalisée":plan.moved?.includes(session.id)?"Déplacée":"Prévue"} · ${escapeHtml(session.intensity || "Vélo")}</span></button>`);
      parts.push(...recorded.map(a=>`<button type="button" class="calendar-event ride-record" data-edit-activity="${escapeHtml(a.id)}">${escapeHtml(a.title)}<span>Sortie enregistrée · ${a.duration} min</span></button>`));
      parts.push(...goals.map(g=>`<button type="button" class="calendar-event goal-record" data-page="objectifs">${escapeHtml(g.title)}<span>Échéance</span></button>`));
      if (monthMode) {
        const dayNumber=Number(date.slice(8));
        const label=dayText(date)+", "+rides.length+" prévue(s), "+recorded.length+" sortie(s), "+goals.length+" objectif(s)";
        return `<button class="month-day${date===today?" is-today":""}" data-month-date="${date}" type="button" aria-label="${escapeHtml(label)}"><time datetime="${date}">${dayNumber}</time><small>${recorded.length?"✓ "+recorded.length+" sortie(s)":rides.length?rides.length+" prévue(s)":goals.length?"Objectif":"Libre"}</small></button>`;
      }
      const items = parts.join("") || '<small class="calendar-free">Repos ou jour libre</small>';
      const place = canPlan && date >= bounds.min && date <= bounds.max
        ? `<button type="button" class="text-link calendar-place" aria-label="Placer une séance le ${escapeHtml(dayText(date))}" data-place-on="${date}">Placer</button>` : "";
      return `<div class="calendar-day${date === today ? " is-today" : ""}${date === calendarDate.value ? " is-selected" : ""}">
        <time class="day-title" datetime="${date}"${date === today ? ' aria-current="date"' : ""}>${escapeHtml(dayText(date, dayLabel))}</time>
        <div class="calendar-events">${items}${place}</div></div>`;
    }).join("");
  }

  async function changeCalendar(date) {
    if (calendarBusy || !calendarSelect.value) return;
    calendarBusy = true;
    id("calendar-save").disabled = true;
    id("calendar-remove").disabled = true;
    const selected = calendarSelect.value;
    const status = id("calendar-status");
    try {
      await saveSchedule(selected, date);
      setStatus(status, date ? "Séance planifiée le " + dayText(date) + "." : "Séance retirée du calendrier.");
    } catch (error) { setStatus(status, error.message, true); }
    finally {
      calendarBusy = false;
      renderCalendar(selected, date || "");
    }
  }

  function setComparisonDefaults() {
    if (periodDefaults) return;
    periodDefaults = true;
    const today = todayKey();
    id("compare-a-start").value = shiftDay(today, -59);
    id("compare-a-end").value = shiftDay(today, -30);
    id("compare-b-start").value = shiftDay(today, -29);
    id("compare-b-end").value = today;
  }

  function renderComparison() {
    setComparisonDefaults();
    const saved = getState().completed;
    const range = key => ({start: id("compare-" + key + "-start").value, end: id("compare-" + key + "-end").value});
    const result = comparePeriods(saved, range("a"), range("b"), id("compare-discipline").value);
    const status = id("comparison-status");
    const container = id("comparison-results");
    if (!result) {
      container.textContent = "";
      setStatus(status, "Choisis une date de début et une date de fin pour chaque période.", true);
      return;
    }
    const [first, second] = result;
    setStatus(status, first.count || second.count
      ? "Les vitesses sont pondérées par le temps de sortie. Les conditions de roulage peuvent les faire varier."
      : "Aucune sortie dans ces périodes. Choisis des dates avec des activités enregistrées.");
    const headings = [["Sorties", "count", ""], ["Distance", "distance", " km"], ["Temps à vélo", "duration", " min"], ["Vitesse moyenne", "speed", " km/h"]];
    container.innerHTML = headings.map(([label, key, unit]) => {
      const a = first[key];
      const b = second[key];
      const max = Math.max(a || 0, b || 0, 1);
      const change = a > 0 && b !== null ? Math.round((b - a) * 100 / a) : null;
      const delta = change === null ? "" : `<p class="comparison-delta">${signed.format(change)} % de A à B</p>`;
      const value = (period, amount) => `<div class="comparison-value"><span>${period}</span><strong>${amount === null ? "—" : metric.format(amount) + unit}</strong>
        <span class="comparison-bar" aria-hidden="true" style="width:${100 * (amount || 0) / max}%"></span></div>`;
      return `<article class="comparison-card"><h3>${label}</h3>${value("A", a)}${value("B", b)}${delta}</article>`;
    }).join("");
  }

  function resetTimer(sessionId) {
    const session = rideSessions().find(item => item.id === sessionId);
    intervals = workoutTimeline(session);
    timer = {sessionId: session?.id || "", status: "ready", index: 0, endsAt: 0, remaining: (intervals[0]?.seconds || 0) * 1000};
    stopTicker();
  }

  function stopTicker() {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }

  function renderTimer(preferredSession = "") {
    const sessions = rideSessions().filter(session => workoutTimeline(session).length);
    const done = new Set(getState().completed.map(item => item.sessionId));
    id("timer-content").hidden = !sessions.length;
    id("timer-empty").hidden = Boolean(sessions.length);
    if (!sessions.length) return;
    const locked = timer.status === "running" || timer.status === "paused";
    const selected = !locked && sessions.find(session => session.id === preferredSession)
      || sessions.find(session => session.id === timer.sessionId)
      || sessions.find(session => !done.has(session.id)) || sessions[0];
    if (selected.id !== timer.sessionId || timer.status === "ready") resetTimer(selected.id);
    timerSelect.innerHTML = sessionOptions(sessions, session => "S" + session.weekNumber + " · " + session.title + " · " + session.duration + " min");
    timerSelect.value = timer.sessionId;
    paintTimer();
  }

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function paintTimer() {
    const step = intervals[timer.index];
    const next = intervals[timer.index + 1];
    const seconds = Math.ceil(timer.remaining / 1000);
    const clock = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    setText(id("timer-clock"), clock);
    const phaseLabel = step ? step.phase + " · Étape " + (timer.index + 1) + " sur " + intervals.length : "Séance terminée";
    if (paintedInterval !== step || id("timer-phase").textContent !== phaseLabel) {
      paintedInterval = step;
      setText(id("timer-phase"), phaseLabel);
      setText(id("timer-step"), step?.title || "Tu peux enregistrer ta sortie.");
      id("timer-chips").innerHTML = step
        ? (step.effort ? `<span class="chip">Effort ${escapeHtml(step.effort)}</span>` : "")
          + (step.repeat ? `<span class="chip">Répétition ${step.repeat}/${step.repeatTotal}</span>` : "") : "";
      setText(id("timer-detail"), step?.detail || "");
      setText(id("timer-next-label"), next ? "Ensuite · " + next.title : "");
    }
    const progress = step ? Math.min(100, Math.max(0, 100 * (1 - timer.remaining / (step.seconds * 1000)))) : 100;
    id("timer-face").style.setProperty("--timer-progress", progress + "%");
    const labels = {ready: "Démarrer", running: "Pause", paused: "Reprendre", done: "Relancer"};
    setText(id("timer-toggle"), labels[timer.status]);
    id("timer-toggle").disabled = !intervals.length;
    const inProgress = ["running", "paused"].includes(timer.status);
    timerSelect.disabled = inProgress;
    id("timer-skip").disabled = !inProgress;
    id("timer-reset").disabled = timer.status === "ready";
  }

  function tick() {
    timer = advanceTimer(timer, intervals, Date.now());
    if (timer.status === "done") stopTicker();
    paintTimer();
  }

  function toggleTimer() {
    if (!getState().premium || !intervals.length) return;
    if (timer.status === "done") resetTimer(timer.sessionId);
    if (timer.status === "running") {
      tick();
      if (timer.status !== "done") timer = {...timer, status: "paused", endsAt: 0};
      stopTicker();
    } else {
      timer = {...timer, status: "running", endsAt: Date.now() + timer.remaining};
      ticker = setInterval(tick, 250);
    }
    paintTimer();
  }

  function skipTimerStep() {
    const index = timer.index + 1;
    const next = intervals[index];
    if (!next) {
      timer = {...timer, status: "done", index, endsAt: 0, remaining: 0};
      stopTicker();
    } else {
      const remaining = next.seconds * 1000;
      timer = {...timer, index, remaining, endsAt: timer.status === "running" ? Date.now() + remaining : 0};
    }
    paintTimer();
  }

  function open(tabName, sessionId = "") {
    if (!getState().premium) return;
    active = tabName;
    for (const tab of allTabs) {
      const selected = tab.dataset.premiumTab === tabName;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      id(tab.getAttribute("aria-controls")).hidden = !selected;
    }
    if (tabName === "calendar") {
      if (sessionId) {
        const date = scheduledDate(getState().schedule, sessionId) || "";
        renderCalendar(sessionId, date);
      } else renderCalendar();
    }
    if (tabName === "compare") renderComparison();
    if (tabName === "timer") renderTimer(sessionId);
  }

  for (const [index, tab] of allTabs.entries()) {
    tab.addEventListener("click", () => open(tab.dataset.premiumTab));
    tab.addEventListener("keydown", event => {
      const next = event.key === "ArrowRight" ? (index + 1) % allTabs.length
        : event.key === "ArrowLeft" ? (index + allTabs.length - 1) % allTabs.length
          : event.key === "Home" ? 0 : event.key === "End" ? allTabs.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      allTabs[next].focus();
      open(allTabs[next].dataset.premiumTab);
    });
  }
  function offsetView(direction) {
    if (monthMode) {
      const date = new Date(shiftDay(calendarWeek,3)+"T12:00:00Z");
      date.setUTCDate(15);date.setUTCMonth(date.getUTCMonth()+direction);
      calendarWeek=weekStart(date.toISOString().slice(0,10));
    } else calendarWeek=shiftDay(calendarWeek,direction*7);
    renderCalendar();
  }
  id("calendar-prev").addEventListener("click",()=>offsetView(-1));
  id("calendar-next").addEventListener("click",()=>offsetView(1));
  id("calendar-mode").addEventListener("click",()=>{monthMode=!monthMode;renderCalendar();});
  calendarSelect.addEventListener("change", () => renderCalendar(calendarSelect.value));
  calendarDate.addEventListener("change", () => renderCalendar(calendarSelect.value, dateKey(calendarDate.value)));
  id("calendar-grid").addEventListener("click", event => {
    const chosen=event.target.closest("[data-month-date]");
    if (chosen) { monthMode=false;calendarWeek=weekStart(chosen.dataset.monthDate);renderCalendar("",chosen.dataset.monthDate);id("calendar-mode").focus();return; }
    const day = event.target.closest("[data-place-on]");
    const appointment = event.target.closest("[data-calendar-event]");
    if (!day && !appointment) return;
    renderCalendar(appointment?.dataset.calendarEvent || calendarSelect.value, day?.dataset.placeOn || appointment.dataset.date);
    calendarDate.focus();
  });
  calendarForm.addEventListener("submit", event => { event.preventDefault(); void changeCalendar(calendarDate.value); });
  id("calendar-remove").addEventListener("click", () => void changeCalendar(null));
  id("export-calendar").addEventListener("click", () => {
    const state = getState();
    if (!state.premium) return;
    const calendar = exportCalendar(rideSessions(), state.schedule);
    const url = URL.createObjectURL(new Blob([calendar], {type: "text/calendar;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "cadencio-seances.ics";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  id("comparison-form").addEventListener("submit", event => { event.preventDefault(); renderComparison(); });
  timerSelect.addEventListener("change", () => { resetTimer(timerSelect.value); paintTimer(); });
  id("timer-toggle").addEventListener("click", toggleTimer);
  id("timer-skip").addEventListener("click", skipTimerStep);
  id("timer-reset").addEventListener("click", () => { resetTimer(timer.sessionId); paintTimer(); });
  document.addEventListener("visibilitychange", () => { if (timer.status === "running") tick(); });

  return {
    open,
    calendar(sessionId="") { renderCalendar(sessionId,scheduledDate(getState().schedule,sessionId)); },
    render() {
      const state = getState();
      renderCalendar();
      if (!state.premium) {
        stopTicker();
        return;
      }
      if (visiblePlanId !== state.plan?.id) {
        visiblePlanId = state.plan?.id;
        calendarWeek = weekStart(todayKey());
        resetTimer("");
      }
      open(active);
    }
  };
}
