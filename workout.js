const phaseNames = {warmup: "Échauffement", main: "Bloc principal", cooldown: "Retour au calme"};
const positiveMinutes = value => Math.max(0, Number(value) || 0);

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function effortFrom(value) {
  return String(value || "").match(/\b(?:[1-9]|10)(?:\s*(?:à|–|-)\s*(?:[1-9]|10))?\s*\/\s*10\b/u)?.[0] || "";
}

function shortTitle(title, fallback) {
  const name = String(title || "")
    .replace(/^\s*répétition\s+\d+\s*\/\s*\d+\s*[·:–—-]\s*/iu, "")
    .replace(/^\s*\d+(?:[.,]\d+)?\s*min(?:ute)?s?\s+(?:de\s+|d[’'])?/iu, "")
    .replace(/\s*·\s*effort.+$/iu, "").trim();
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

export function groupIntervals(blocks, fallback = "Pédaler") {
  const steps = blocks.map(block => interval(block, fallback));
  const signatures = steps.map(step => JSON.stringify(step));
  const groups = [];
  for (let start = 0; start < steps.length;) {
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
    groups.push({count: bestCount, steps: steps.slice(start, start + bestSize)});
    start += bestSize * bestCount;
  }
  return groups;
}

export function workoutPhases(session) {
  const segments = Array.isArray(session?.segments) ? session.segments : [];
  return segments.map((segment, index) => {
    const inferred = segments.length === 1 ? "main"
      : index === 0 ? "warmup" : index === segments.length - 1 ? "cooldown" : "main";
    const role = Object.hasOwn(phaseNames, segment.role) ? segment.role : inferred;
    const instructions = String(segment.instruction || "").trim();
    const name = phaseNames[role];
    const groups = Array.isArray(segment.blocks) && segment.blocks.length ? groupIntervals(segment.blocks, name)
      : [{count: 1, steps: [interval({title: segment.name, minutes: segment.minutes, detail: instructions}, name)]}];
    return {role, name, minutes: positiveMinutes(segment.minutes), instructions, groups};
  });
}

export function workoutTimeline(session) {
  return workoutPhases(session).flatMap(phase => {
    const steps = phase.groups.flatMap(group => Array.from({length: group.count}, (_, index) => group.steps
      .filter(step => step.minutes > 0)
      .map(step => ({
        ...step, role: phase.role, phase: phase.name, repeat: group.count > 1 ? index + 1 : 0, repeatTotal: group.count,
        seconds: Math.round(step.minutes * 60)
      })))).flat();
    if (phase.minutes > 0 && steps.reduce((sum, step) => sum + step.seconds, 0) !== Math.round(phase.minutes * 60)) {
      return [{title: phase.name, phase: phase.name, role: phase.role, effort: effortFrom(phase.instructions),
        detail: phase.instructions, seconds: Math.round(phase.minutes * 60), repeat: 0, repeatTotal: 1}];
    }
    return steps;
  });
}

function workoutInstructions(phase) {
  const unique = new Map();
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

export function renderWorkout(session, {showTotal = true} = {}) {
  const phases = workoutPhases(session);
  if (!phases.length) return "";
  const total = Number(session.duration) || phases.reduce((sum, phase) => sum + phase.minutes, 0);
  return `<div class="workout-overview">
    <div class="workout-overview-title"><h4>Déroulé de la séance</h4>${showTotal ? `<strong>${total} min</strong>` : ""}</div>
    <div class="workout-volume" aria-hidden="true" style="grid-template-columns:${phases.map(phase => Math.max(1, phase.minutes) + "fr").join(" ")}">
      ${phases.map(phase => `<span class="workout-color-${phase.role}"></span>`).join("")}
    </div>
    <div class="workout-steps">
    ${phases.map(phase => `<section class="workout-step workout-step-${phase.role}">
      <div class="workout-step-top"><span class="phase-dot workout-color-${phase.role}" aria-hidden="true"></span><h5>${phase.name}</h5><span class="workout-step-duration">${phase.minutes} min</span></div>
      ${phase.groups.map(group => `<div class="interval-group${group.count > 1 ? " interval-loop" : ""}">
        ${group.count > 1 ? `<div class="interval-count">${group.count} répétitions</div>` : ""}
        ${group.steps.map(step => `<div class="interval-row"><span class="interval-duration">${step.minutes} min</span><strong>${escapeHtml(step.title)}</strong>
          ${step.effort ? `<span class="interval-effort">${escapeHtml(step.effort)}</span>` : ""}</div>`).join("")}
      </div>`).join("")}
      ${workoutInstructions(phase)}
    </section>`).join("")}
    </div>
  </div>`;
}
