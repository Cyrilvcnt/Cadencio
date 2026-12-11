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
  var heroVideo = document.querySelector("[data-hero-video]");
  var heroVideoControl = document.querySelector("[data-hero-video-control]");
  var reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  if (heroVideo && heroVideoControl && !reducedMotion.matches && !navigator.connection?.saveData) {
    let updateVideoControl = function() {
      heroVideoControl.textContent = heroVideo.paused ? "Reprendre la vid\xE9o" : "Mettre la vid\xE9o en pause";
    };
    heroVideo.addEventListener("canplay", () => {
      heroVideoControl.hidden = false;
    });
    heroVideo.addEventListener("play", updateVideoControl);
    heroVideo.addEventListener("pause", updateVideoControl);
    heroVideo.addEventListener("error", () => {
      heroVideoControl.hidden = true;
    });
    heroVideoControl.addEventListener("click", () => {
      if (heroVideo.paused) void heroVideo.play().catch(updateVideoControl);
      else heroVideo.pause();
    });
    reducedMotion.addEventListener?.("change", (event) => {
      if (event.matches) heroVideo.pause();
    });
    heroVideo.muted = true;
    heroVideo.src = heroVideo.dataset.heroVideo;
    void heroVideo.play().catch(updateVideoControl);
  }
  var revealItems = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window && !reducedMotion.matches) {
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
    hard: { time: 50, change: "\u221210 min", session: "Endurance all\xE9g\xE9e", reason: "Effort et respiration plus difficiles que pr\xE9vu, avec une vitesse en retrait sur des parcours comparables. La prochaine sortie reste facile.", parts: [10, 30, 10] },
    normal: { time: 60, change: "Dur\xE9e stable", session: "Endurance r\xE9guli\xE8re", reason: "Tu es \xE0 l\u2019aise et tes rep\xE8res sont stables. La prochaine sortie reste telle qu\u2019elle est pr\xE9vue.", parts: [15, 35, 10] },
    easy: { time: 65, change: "+5 min", session: "Endurance r\xE9guli\xE8re", reason: "Deux sorties faciles et du temps disponible. Cinq minutes s\u2019ajoutent au bloc d\u2019endurance, \xE0 la m\xEAme allure.", parts: [10, 45, 10] }
  };
  var planTabs = document.querySelectorAll("[data-plan-view]");
  var planPanels = document.querySelectorAll("[data-plan-panel]");
  planTabs.forEach((tab) => tab.addEventListener("click", () => {
    planTabs.forEach((other) => other.setAttribute("aria-selected", String(other === tab)));
    planPanels.forEach((panel) => {
      panel.hidden = panel.dataset.planPanel !== tab.dataset.planView;
    });
  }));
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
})();
