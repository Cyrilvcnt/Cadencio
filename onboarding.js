import {parisDate} from "./training.js?v=19";
import {shiftDay} from "./premium-model.js?v=19";

export function installOnboarding(finish) {
  const el = id => document.getElementById(id);
  const form = el("onboarding-form");
  const steps = [...form.querySelectorAll("[data-wizard-step]")];
  const names = ["Ta pratique", "Ton objectif", "Tes disponibilités", "Ton récapitulatif"];
  let current = 0;
  let busy = false;
  const val = name => el("onboarding-" + name).value;
  const label = name => el("onboarding-" + name).selectedOptions[0].textContent;
  const equipmentValues = () => [...form.querySelectorAll('[name="onboarding-equipment"]:checked')].map(input => input.value);
  const equipmentLabel = () => equipmentValues().length ? equipmentValues().map(value => ({cadence:"cadence","heart-rate":"cardio",power:"puissance","home-trainer":"home trainer"})[value]).join(", ") : "sans capteur";
  const isEvent = () => val("goal") === "target";
  const targetFields = el("onboarding-target");
  const goalField = el("onboarding-goal");
  function toggleGoal() {
    targetFields.hidden = !isEvent();
    el("onboarding-event").required = isEvent();
    for (const f of targetFields.querySelectorAll("input")) f.disabled = !isEvent();
  }
  function update() {
    steps.forEach((step,i)=>step.hidden = i!==current);
    el("wizard-title").textContent = names[current];
    el("wizard-step").textContent = "Étape " + (current+1) + " sur 4";
    el("wizard-progress").value = current+1;
    el("wizard-back").hidden = current===0;
    el("wizard-next").hidden = current===3;
    el("wizard-later").hidden = el("wizard-submit").hidden = current!==3;
    el("onboarding-error").textContent = "";
    if (current === 3) {
      const list = el("wizard-summary");
      list.replaceChildren();
      for (const [term,detail] of [["Cycliste",val("name")],["Expérience",label("level")],["Pratique",label("discipline")+" · "+label("place")],
        ["Objectif",isEvent() ? [val("event"),val("km") && val("km")+" km",val("date")].filter(Boolean).join(" · ") : label("goal")],
        ["Disponibilités",val("frequency")+" sorties par semaine · "+val("duration")+" min"],["Jours",label("availability")],
        ["Terrain et rythme",label("terrain")+" · "+label("intensity")],["Repères sportifs",[val("reference") && val("reference")+" min",val("reference-distance") && val("reference-distance")+" km",val("speed") && val("speed")+" km/h"].filter(Boolean).join(" · ") || "À compléter après une première sortie"],["Capteurs",equipmentLabel()+" · "+label("session-preference")],
        ["Ravitaillement",el("onboarding-nutrition").checked ? "Rappels activés sur les sorties longues" : "Sans rappel"]]) {
        const dt = document.createElement("dt"), dd = document.createElement("dd");
        dt.textContent=term; dd.textContent=detail; list.append(dt,dd);
      }
    }
  }
  function next() {
    const invalid = [...steps[current].querySelectorAll("input,select")].find(f=>!f.disabled && !f.checkValidity());
    if (invalid) { invalid.reportValidity(); return; }
    if (current===0 && !val("name").trim()) { el("onboarding-error").textContent="Indique ton prénom ou un pseudo."; return; }
    if (current===1 && isEvent() && !val("event").trim()) { el("onboarding-error").textContent="Donne un nom à ton défi."; return; }
    current++; update(); steps[current].querySelector("input,select")?.focus();
  }
  async function submit(create) {
    if (busy) return;
    busy = true;
    const buttons = [...form.querySelectorAll("button")];
    buttons.forEach(b=>b.disabled=true);
    const goal = isEvent() ? "endurance" : val("goal");
    const profile = {name:val("name").trim(),discipline:val("discipline"),ridingPlace:val("place"),level:val("level"),generalGoal:goal,goal,
      goalMode:isEvent()?"target":"progress",targetType:isEvent() && val("km")?"event":"other",targetDescription:isEvent()?val("event").trim():"",
      targetValue:isEvent() ? Number(val("km")) || null : null,timelineMode:isEvent() && val("date")?"date":"weeks",deadlineDate:isEvent()?val("date"):"",
      frequency:Number(val("frequency")),duration:Number(val("duration")),availability:val("availability"),
      referenceMinutes:Number(val("reference")) || null, referenceDistance:Number(val("reference-distance")) || null, referenceSpeed:Number(val("speed")) || null,
      weeklyVolume:Number(val("weekly-volume")) || null,terrainPreference:val("terrain"),intensityPreference:val("intensity"),
      equipment:equipmentValues(),nutritionEnabled:el("onboarding-nutrition").checked,sessionPreference:val("session-preference"),onboardingComplete:true};
    try { await finish(profile,create); }
    catch (e) { el("onboarding-error").textContent=e.message; }
    finally { busy=false; buttons.forEach(b=>b.disabled=false); }
  }
  el("onboarding-date").min=shiftDay(parisDate(),1);
  el("onboarding-date").max=shiftDay(parisDate(),112);
  el("wizard-next").addEventListener("click",next);
  el("wizard-back").addEventListener("click",()=>{current--;update();});
  goalField.addEventListener("change",toggleGoal);
  form.noValidate = true;
  form.addEventListener("submit",e=>{e.preventDefault(); if (current<3) next(); else void submit(true);});
  el("wizard-later").addEventListener("click",()=>void submit(false));
  toggleGoal(); update();
}
