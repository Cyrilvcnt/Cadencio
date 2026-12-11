import {initCampaignPreferences} from "./marketing.js";

if (location.protocol === "file:") {
  document.querySelectorAll("[data-file-guide]").forEach(section => {section.hidden=false;});
  document.querySelectorAll("[data-online-only]").forEach(node => {node.hidden=true;});
  document.querySelectorAll("[data-app-link]").forEach(link => {link.href="#lancer";});
} else initCampaignPreferences();

const heroVideo = document.querySelector("[data-hero-video]");
const heroVideoControl = document.querySelector("[data-hero-video-control]");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

if (heroVideo && heroVideoControl && !reducedMotion.matches && !navigator.connection?.saveData) {
  function updateVideoControl() {
    heroVideoControl.textContent = heroVideo.paused ? "Reprendre la vidéo" : "Mettre la vidéo en pause";
  }
  heroVideo.addEventListener("canplay", () => { heroVideoControl.hidden = false; });
  heroVideo.addEventListener("play", updateVideoControl);
  heroVideo.addEventListener("pause", updateVideoControl);
  heroVideo.addEventListener("error", () => { heroVideoControl.hidden = true; });
  heroVideoControl.addEventListener("click", () => {
    if (heroVideo.paused) void heroVideo.play().catch(updateVideoControl);
    else heroVideo.pause();
  });
  reducedMotion.addEventListener?.("change", event => {
    if (event.matches) heroVideo.pause();
  });
  heroVideo.muted = true;
  heroVideo.src = heroVideo.dataset.heroVideo;
  void heroVideo.play().catch(updateVideoControl);
}

const revealItems = document.querySelectorAll("[data-reveal]");
if ("IntersectionObserver" in window && !reducedMotion.matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, {threshold: .12});
  revealItems.forEach(item => observer.observe(item));
} else revealItems.forEach(item => item.classList.add("is-visible"));

const scenarios = {
  hard: {time: 50, change: "−10 min", session: "Endurance allégée", reason: "Effort et respiration plus difficiles que prévu, avec une vitesse en retrait sur des parcours comparables. La prochaine sortie reste facile.", parts: [10, 30, 10]},
  normal: {time: 60, change: "Durée stable", session: "Endurance régulière", reason: "Tu es à l’aise et tes repères sont stables. La prochaine sortie reste telle qu’elle est prévue.", parts: [15, 35, 10]},
  easy: {time: 65, change: "+5 min", session: "Endurance régulière", reason: "Deux sorties faciles et du temps disponible. Cinq minutes s’ajoutent au bloc d’endurance, à la même allure.", parts: [10, 45, 10]}
};

const planTabs = document.querySelectorAll("[data-plan-view]");
const planPanels = document.querySelectorAll("[data-plan-panel]");
planTabs.forEach(tab => tab.addEventListener("click", () => {
  planTabs.forEach(other => other.setAttribute("aria-selected", String(other === tab)));
  planPanels.forEach(panel => { panel.hidden = panel.dataset.planPanel !== tab.dataset.planView; });
}));
const scenarioButtons = document.querySelectorAll("[data-scenario]");
scenarioButtons.forEach(button => button.addEventListener("click", () => {
  const scenario = scenarios[button.dataset.scenario];
  scenarioButtons.forEach(other => other.setAttribute("aria-pressed", String(other === button)));
  document.getElementById("example-time").textContent = `${scenario.time} min`;
  document.getElementById("example-change").textContent = scenario.change;
  document.getElementById("example-session").textContent = scenario.session;
  document.getElementById("example-reason").textContent = scenario.reason;
  document.getElementById("example-split").style.gridTemplateColumns = scenario.parts.map(value => `${value}fr`).join(" ");
  for (const [index, id, label] of [[0, "example-warm", "Préparer"], [1, "example-main", "Rouler"], [2, "example-cool", "Relâcher"]]) {
    document.getElementById(id).textContent = `${scenario.parts[index]} min · ${label}`;
  }
}));
