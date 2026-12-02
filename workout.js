const phaseNames = {warmup: "Échauffement", main: "Bloc principal", cooldown: "Retour au calme"};
const positiveMinutes = value => Math.max(0, Number(value) || 0);
const positiveSeconds = (seconds, minutes = 0) => {
  const explicit = Number(seconds);
  return Math.max(0, Math.round(Number.isFinite(explicit) && explicit > 0 ? explicit : positiveMinutes(minutes) * 60));
};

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
  const seconds = positiveSeconds(block.seconds, block.minutes);
  return {
    title: shortTitle(block.title || block.name, fallback),
    minutes: seconds / 60,
    seconds,
    effort: String(block.effort || "").trim() || effortFrom(block.title) || effortFrom(block.detail),
    detail: String(block.detail || block.instruction || "").trim(),
    isRecovery: block.isRecovery === true
  };
}

export function groupIntervals(blocks, fallback = "Pédaler") {
  const compact = [];
  for (const block of blocks) {
    const repetitions = Math.max(1, Math.min(20, Math.round(Number(block?.repetitions) || 1)));
    if (repetitions > 1) {
      const steps = [interval(block, fallback)];
      const recoverySeconds = positiveSeconds(block.recoverySeconds);
      if (recoverySeconds) steps.push(interval({
        title: block.recoveryTitle || "Récupération facile",
        detail: block.recoveryDetail || "Pédale très facilement avant la répétition suivante.",
        effort: block.recoveryEffort || "2/10",
        seconds: recoverySeconds,
        isRecovery: true
      }, "Récupération"));
      compact.push({count: repetitions, steps, recoveryAfterLast: block.recoveryAfterLast === true});
    } else compact.push({count: 1, steps: [interval(block, fallback)]});
  }
  const steps = compact.flatMap(group => group.count === 1 ? group.steps : []);
  if (compact.some(group => group.count > 1)) {
    const groups = [];
    let plain = [];
    const flush = () => {
      if (!plain.length) return;
      groups.push(...groupIntervals(plain.map(step => ({...step, seconds: step.seconds})), fallback));
      plain = [];
    };
    for (const group of compact) {
      if (group.count > 1) { flush(); groups.push(group); }
      else plain.push(group.steps[0]);
    }
    flush();
    return groups;
  }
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

export function formatWorkoutDuration(seconds) {
  const total = positiveSeconds(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  const parts = [];
  if (hours) parts.push(`${hours} h`);
  if (minutes) parts.push(`${minutes} min`);
  if (remainder) parts.push(`${remainder} s`);
  return parts.join(" ") || "0 s";
}

export function workoutMainSummary(session) {
  if (String(session?.mainSummary || "").trim()) return String(session.mainSummary).trim();
  const main = (Array.isArray(session?.segments) ? session.segments : []).find(segment => segment.role === "main");
  if (!main) return "";
  const first = Array.isArray(main.blocks) ? main.blocks.find(block => positiveSeconds(block?.seconds, block?.minutes) > 0) : null;
  if (!first) return [main.name, main.minutes ? formatWorkoutDuration(main.minutes * 60) : ""].filter(Boolean).join(" · ");
  const repetitions = Math.max(1, Math.round(Number(first.repetitions) || 1));
  const action = shortTitle(first.title || first.name, "effort ciblé").toLocaleLowerCase("fr-FR");
  const effort = String(first.effort || "").trim() || effortFrom(first.title) || effortFrom(first.detail);
  if (repetitions > 1) {
    const recovery = positiveSeconds(first.recoverySeconds);
    const recoveryLabel = String(first.recoveryTitle || "très faciles").toLocaleLowerCase("fr-FR");
    return `${repetitions} × ${formatWorkoutDuration(positiveSeconds(first.seconds, first.minutes))} ${action}${effort ? ` à ${effort}` : ""}${recovery ? ` · ${formatWorkoutDuration(recovery)} ${recoveryLabel} entre les efforts` : ""}`;
  }
  return `${formatWorkoutDuration(positiveSeconds(first.seconds, first.minutes))} ${action}${effort ? ` · ${effort}` : ""}`;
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
      .filter(step => step.seconds > 0 && !(step.isRecovery && group.recoveryAfterLast === false && index === group.count - 1))
      .map(step => ({
        ...step, role: phase.role, phase: phase.name, repeat: group.count > 1 ? index + 1 : 0, repeatTotal: group.count,
        seconds: step.seconds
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
        ${group.steps.map(step => `<div class="interval-row"><span class="interval-duration">${formatWorkoutDuration(step.seconds)}</span><strong>${escapeHtml(step.title)}</strong>
          ${step.effort ? `<span class="interval-effort">${escapeHtml(step.effort)}</span>` : ""}</div>`).join("")}
      </div>`).join("")}
      ${workoutInstructions(phase)}
    </section>`).join("")}
    </div>
  </div>`;
}
