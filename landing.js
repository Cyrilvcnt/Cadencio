import {initCampaignPreferences} from "./marketing.js";
import {renderWorkout} from "./workout.js";

if (location.protocol === "file:") {
  document.querySelectorAll("[data-file-guide]").forEach(section => {section.hidden=false;});
  document.querySelectorAll("[data-online-only]").forEach(node => {node.hidden=true;});
  document.querySelectorAll("[data-app-link]").forEach(link => {link.href="#lancer";});
} else initCampaignPreferences();

const revealItems = document.querySelectorAll("[data-reveal]");
if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
  hard: {time: 50, change: "−10 min", session: "Endurance allégée", reason: "Effort plus difficile et vitesse en retrait sur des parcours comparables. La prochaine sortie reste facile.", parts: [10, 30, 10]},
  normal: {time: 60, change: "Durée stable", session: "Endurance régulière", reason: "Tu es à l’aise et tes repères sont stables. La prochaine sortie reste telle qu’elle est prévue.", parts: [15, 35, 10]},
  easy: {time: 65, change: "+5 min", session: "Endurance régulière", reason: "Deux sorties faciles et du temps disponible. Cinq minutes s’ajoutent au bloc d’endurance, à la même allure.", parts: [10, 45, 10]}
};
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

const sample = document.getElementById("public-workout-demo");
if (sample) {
  const blocks = Array.from({length: 12}, (_, index) => [
    {title: "Répétition " + (index + 1) + "/12 · 2 min de pédalage fluide", minutes: 2, detail: "Effort 4/10. Pédale souplement avec un braquet confortable."},
    {title: "3 min de récupération facile", minutes: 3, detail: "Effort 2/10. Relâche les épaules et reprends une respiration tranquille."}
  ]).flat();
  sample.innerHTML = renderWorkout({duration: 85, segments: [
    {role: "warmup", name: "Progressivement", minutes: 15, instruction: "Roule à 2 à 3/10. Laisse le souffle monter doucement."},
    {role: "main", name: "Pédalage fluide", minutes: 60, blocks},
    {role: "cooldown", name: "Très facile", minutes: 10, instruction: "Effort 1 à 2/10. Pédale de plus en plus doucement."}
  ]});
}
