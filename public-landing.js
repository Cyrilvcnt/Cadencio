(() => {
  // marketing.js
  var preferenceKey = "cadencio-campaign-permission";
  var visitKey = "cadencio-campaign-visit";
  var allowedSources = /* @__PURE__ */ new Set(["google", "instagram", "strava", "club"]);
  var allowedCampaigns = /* @__PURE__ */ new Set(["recherche_velo", "sorties_longues", "lancement", "club_pilote"]);
  function campaignFields(source, campaign) {
    return allowedSources.has(source) && allowedCampaigns.has(campaign) ? { source, campaign } : null;
  }
  function getCampaign() {
    try {
      if (localStorage.getItem(preferenceKey) !== "yes") return null;
      const stored = JSON.parse(sessionStorage.getItem(visitKey));
      return stored ? campaignFields(stored.source, stored.campaign) : null;
    } catch {
      return null;
    }
  }
  async function recordLandingVisit() {
    const params = new URLSearchParams(location.search);
    const campaign = campaignFields(params.get("utm_source"), params.get("utm_campaign"));
    if (!campaign || localStorage.getItem(preferenceKey) !== "yes") return;
    const previous = getCampaign();
    if (previous?.source === campaign.source && previous?.campaign === campaign.campaign) return;
    const response = await fetch("/api/campaign/visit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(campaign)
    });
    if (response.ok && localStorage.getItem(preferenceKey) === "yes") {
      sessionStorage.setItem(visitKey, JSON.stringify(campaign));
    }
  }
  function initCampaignPreferences() {
    const dialog = document.getElementById("preferences");
    if (!dialog) return;
    document.querySelectorAll("[data-campaign-preferences],#open-preferences").forEach((button) => {
      button.addEventListener("click", () => {
        dialog.returnValue = "";
        dialog.showModal();
      });
    });
    dialog.addEventListener("close", () => {
      if (!["yes", "no"].includes(dialog.returnValue)) return;
      localStorage.setItem(preferenceKey, dialog.returnValue);
      if (dialog.returnValue === "no") sessionStorage.removeItem(visitKey);
      if (dialog.returnValue === "yes") recordLandingVisit().catch(() => {
      });
    });
    if (location.pathname === "/") recordLandingVisit().catch(() => {
    });
  }

  // workout.js
  var phaseNames = { warmup: "\xC9chauffement", main: "Bloc principal", cooldown: "Retour au calme" };
  var positiveMinutes = (value) => Math.max(0, Number(value) || 0);
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }
  function effortFrom(value) {
    return String(value || "").match(/\b(?:[1-9]|10)(?:\s*(?:à|–|-)\s*(?:[1-9]|10))?\s*\/\s*10\b/u)?.[0] || "";
  }
  function shortTitle(title, fallback) {
    const name = String(title || "").replace(/^\s*répétition\s+\d+\s*\/\s*\d+\s*[·:–—-]\s*/iu, "").replace(/^\s*\d+(?:[.,]\d+)?\s*min(?:ute)?s?\s+(?:de\s+|d[’'])?/iu, "").replace(/\s*·\s*effort.+$/iu, "").trim();
    return name ? name[0].toLocaleUpperCase("fr-FR") + name.slice(1) : fallback;
  }
  function interval(block, fallback) {
    return {
      title: shortTitle(block.title || block.name, fallback),
      minutes: positiveMinutes(block.minutes),
      effort: effortFrom(block.title) || effortFrom(block.detail),
      detail: String(block.detail || block.instruction || "").trim()
    };
  }
  function groupIntervals(blocks, fallback = "P\xE9daler") {
    const steps = blocks.map((block) => interval(block, fallback));
    const signatures = steps.map((step) => JSON.stringify(step));
    const groups = [];
    for (let start = 0; start < steps.length; ) {
      let bestSize = 1;
      let bestCount = 1;
      for (let size = 1; size <= 4 && start + size * 2 <= steps.length; size += 1) {
        let end = start + size;
        while (end < steps.length && signatures[end] === signatures[start + (end - start) % size]) end += 1;
        const count = Math.floor((end - start) / size);
        if (count >= 2 && count * size > bestCount * bestSize) {
          bestSize = size;
          bestCount = count;
        }
      }
      groups.push({ count: bestCount, steps: steps.slice(start, start + bestSize) });
      start += bestSize * bestCount;
    }
    return groups;
  }
  function workoutPhases(session) {
    const segments = Array.isArray(session?.segments) ? session.segments : [];
    return segments.map((segment, index) => {
      const inferred = segments.length === 1 ? "main" : index === 0 ? "warmup" : index === segments.length - 1 ? "cooldown" : "main";
      const role = Object.hasOwn(phaseNames, segment.role) ? segment.role : inferred;
      const instructions = String(segment.instruction || "").trim();
      const name = phaseNames[role];
      const groups = Array.isArray(segment.blocks) && segment.blocks.length ? groupIntervals(segment.blocks, name) : [{ count: 1, steps: [interval({ title: segment.name, minutes: segment.minutes, detail: instructions }, name)] }];
      return { role, name, minutes: positiveMinutes(segment.minutes), instructions, groups };
    });
  }
  function workoutInstructions(phase) {
    const unique = /* @__PURE__ */ new Map();
    for (const group of phase.groups) {
      for (const step of group.steps) {
        if (step.detail && step.detail !== phase.instructions) unique.set(step.detail, step.title);
      }
    }
    if (!phase.instructions && !unique.size) return "";
    return `<details class="workout-instructions"><summary>Consignes</summary>
    ${phase.instructions ? `<p>${escapeHtml(phase.instructions)}</p>` : ""}
    ${unique.size ? `<ul>${[...unique].map(([detail, title]) => `<li><strong>${escapeHtml(title)}</strong> ${escapeHtml(detail)}</li>`).join("")}</ul>` : ""}
  </details>`;
  }
  function renderWorkout(session, { showTotal = true } = {}) {
    const phases = workoutPhases(session);
    if (!phases.length) return "";
    const total = Number(session.duration) || phases.reduce((sum, phase) => sum + phase.minutes, 0);
    return `<div class="workout-overview">
    <div class="workout-overview-title"><h4>D\xE9roul\xE9 de la s\xE9ance</h4>${showTotal ? `<strong>${total} min</strong>` : ""}</div>
    <div class="workout-volume" aria-hidden="true" style="grid-template-columns:${phases.map((phase) => Math.max(1, phase.minutes) + "fr").join(" ")}">
      ${phases.map((phase) => `<span class="workout-color-${phase.role}"></span>`).join("")}
    </div>
    <div class="workout-steps">
    ${phases.map((phase) => `<section class="workout-step workout-step-${phase.role}">
      <div class="workout-step-top"><span class="phase-dot workout-color-${phase.role}" aria-hidden="true"></span><h5>${phase.name}</h5><span class="workout-step-duration">${phase.minutes} min</span></div>
      ${phase.groups.map((group) => `<div class="interval-group${group.count > 1 ? " interval-loop" : ""}">
        ${group.count > 1 ? `<div class="interval-count">${group.count} r\xE9p\xE9titions</div>` : ""}
        ${group.steps.map((step) => `<div class="interval-row"><span class="interval-duration">${step.minutes} min</span><strong>${escapeHtml(step.title)}</strong>
          ${step.effort ? `<span class="interval-effort">${escapeHtml(step.effort)}</span>` : ""}</div>`).join("")}
      </div>`).join("")}
      ${workoutInstructions(phase)}
    </section>`).join("")}
    </div>
  </div>`;
  }

  // landing.js
  if (location.protocol === "file:") {
    document.querySelectorAll("[data-file-guide]").forEach((section) => {
      section.hidden = false;
    });
    document.querySelectorAll("[data-online-only]").forEach((node) => {
      node.hidden = true;
    });
    document.querySelectorAll("[data-app-link]").forEach((link) => {
      link.href = "#lancer";
    });
  } else initCampaignPreferences();
  var revealItems = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.12 });
    revealItems.forEach((item) => observer.observe(item));
  } else revealItems.forEach((item) => item.classList.add("is-visible"));
  var scenarios = {
    hard: { time: 50, change: "\u221210 min", session: "Endurance all\xE9g\xE9e", reason: "Effort plus difficile et vitesse en retrait sur des parcours comparables. La prochaine sortie reste facile.", parts: [10, 30, 10] },
    normal: { time: 60, change: "Dur\xE9e stable", session: "Endurance r\xE9guli\xE8re", reason: "Tu es \xE0 l\u2019aise et tes rep\xE8res sont stables. La prochaine sortie reste telle qu\u2019elle est pr\xE9vue.", parts: [15, 35, 10] },
    easy: { time: 65, change: "+5 min", session: "Endurance r\xE9guli\xE8re", reason: "Deux sorties faciles et du temps disponible. Cinq minutes s\u2019ajoutent au bloc d\u2019endurance, \xE0 la m\xEAme allure.", parts: [10, 45, 10] }
  };
  var scenarioButtons = document.querySelectorAll("[data-scenario]");
  scenarioButtons.forEach((button) => button.addEventListener("click", () => {
    const scenario = scenarios[button.dataset.scenario];
    scenarioButtons.forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    document.getElementById("example-time").textContent = `${scenario.time} min`;
    document.getElementById("example-change").textContent = scenario.change;
    document.getElementById("example-session").textContent = scenario.session;
    document.getElementById("example-reason").textContent = scenario.reason;
    document.getElementById("example-split").style.gridTemplateColumns = scenario.parts.map((value) => `${value}fr`).join(" ");
    for (const [index, id, label] of [[0, "example-warm", "Pr\xE9parer"], [1, "example-main", "Rouler"], [2, "example-cool", "Rel\xE2cher"]]) {
      document.getElementById(id).textContent = `${scenario.parts[index]} min \xB7 ${label}`;
    }
  }));
  var sample = document.getElementById("public-workout-demo");
  if (sample) {
    const blocks = Array.from({ length: 12 }, (_, index) => [
      { title: "R\xE9p\xE9tition " + (index + 1) + "/12 \xB7 2 min de p\xE9dalage fluide", minutes: 2, detail: "Effort 4/10. P\xE9dale souplement avec un braquet confortable." },
      { title: "3 min de r\xE9cup\xE9ration facile", minutes: 3, detail: "Effort 2/10. Rel\xE2che les \xE9paules et reprends une respiration tranquille." }
    ]).flat();
    sample.innerHTML = renderWorkout({ duration: 85, segments: [
      { role: "warmup", name: "Progressivement", minutes: 15, instruction: "Roule \xE0 2 \xE0 3/10. Laisse le souffle monter doucement." },
      { role: "main", name: "P\xE9dalage fluide", minutes: 60, blocks },
      { role: "cooldown", name: "Tr\xE8s facile", minutes: 10, instruction: "Effort 1 \xE0 2/10. P\xE9dale de plus en plus doucement." }
    ] });
  }
})();
