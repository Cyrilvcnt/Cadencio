import {weekStart,shiftDay,scheduledDate} from "./premium-model.js?v=19";
import {parisDate} from "./training.js?v=19";
import {escapeHtml} from "./workout.js?v=19";
const frenchDay = new Intl.DateTimeFormat("fr-FR",{weekday:"short", timeZone:"UTC"});
const dateLabel = new Intl.DateTimeFormat("fr-FR",{day:"numeric",month:"short",timeZone:"UTC"});
const el = id=>document.getElementById(id);

export function renderWeek(state) {
  const today = parisDate(), start = weekStart(today), end = shiftDay(start,6);
  const weeks = state.plan?.weeks || [];
  const scheduled = weeks.flatMap(week=>week.sessions).filter(s=>s.kind==="ride" && !state.plan.missed?.includes(s.id));
  const inWeek = date=>date && date>=start && date<=end;
  const booked = scheduled.filter(s=>inWeek(scheduledDate(state.schedule,s.id)));
  const activities = state.completed.filter(a=>inWeek(parisDate(new Date(a.date))));
  const done = new Set(activities.map(a=>a.sessionId));
  const validated = booked.filter(s=>done.has(s.id)).length;
  const duration = list=>list.reduce((n,x)=>n+(Number(x.duration)||0),0);
  el("week-caption").textContent = booked.length ? booked.length+" séance(s) au calendrier · "+validated+" réalisée(s) parmi celles prévues." : "Aucune séance datée cette semaine. Tu peux rouler librement ou choisir un jour dans le calendrier.";
  const currentWeek=weeks.find(w=>w.startDate<=today && w.endDate>=today);
  if (currentWeek) {
    const flexible=currentWeek.sessions.filter(s=>s.kind==="ride" && !scheduledDate(state.schedule,s.id) && !state.plan.missed?.includes(s.id) && !state.completed.some(a=>a.sessionId===s.id));
    if (flexible.length) el("week-caption").textContent+=" Semaine "+currentWeek.weekNumber+" du cycle : "+flexible.length+" séance(s) encore à placer ("+duration(flexible)+" min).";
  }
  el("week-totals").textContent = duration(booked)+" min prévues · "+duration(activities)+" min à vélo enregistrées";
  el("week-strip").innerHTML=Array.from({length:7},(_,i)=>{
    const key=shiftDay(start,i), day=new Date(key+"T12:00:00Z");
    const rides=activities.filter(a=>parisDate(new Date(a.date))===key).length;
    const plan=booked.filter(s=>state.schedule[s.id]===key).length;
    return '<div class="week-day'+(key===today?' is-today':'')+(rides?' has-ride':plan?' has-planned':'')+'"><small>'+frenchDay.format(day)+'</small><strong>'+day.getUTCDate()+'</strong><span>'+(rides ? rides+' sortie'+(rides>1?'s':'') : plan ? plan+' prévue'+(plan>1?'s':'') : 'Libre')+'</span></div>';
  }).join("");
}

export function renderArchives(state) {
  const archives=state.planArchives || [];
  el("plan-archives").hidden=!archives.length;
  el("archive-entries").innerHTML=[...archives].reverse().map(plan=>`<details><summary>${escapeHtml(plan.title)} · ${plan.weeks.length} sem.</summary>
    <p>${escapeHtml(plan.summary || "")}</p>${plan.weeks.map(w=>`<details><summary>Semaine ${w.weekNumber}</summary><ul>${w.sessions.map(s=>`<li>${escapeHtml(s.title)} · ${s.duration} min${state.completed.some(a=>a.sessionId===s.id)?" · Réalisée":plan.missed?.includes(s.id)?" · Non réalisée":""}</li>`).join("")}</ul></details>`).join("")}</details>`).join("");
}

export function installStrava(api,confirm,toast) {
  let status=null;
  let busy=false;
  const statusText=el("strava-status");
  function apply(value) {
    status=value;
    el("strava-connect").hidden=!value.ready || value.connected;
    el("strava-view").hidden=!value.ready || !value.connected;
    el("strava-disconnect").hidden=!value.connected;
    el("strava-last").textContent=value.lastView ? "Dernière lecture le "+new Date(value.lastView).toLocaleString("fr-FR") : "";
    statusText.textContent=!value.ready ? "La connexion Strava attend les identifiants de l’application. L’ajout manuel est disponible dans Mes activités."
      : value.connected ? "Compte relié. Consulte tes sorties vélo des 30 derniers jours, visibles uniquement par toi. Ces données restent chez Strava." : "Autorise la lecture de tes sorties vélo visibles sur Strava. Tu pourras retirer ton autorisation à tout moment.";
    if (!value.connected) el("strava-activities").replaceChildren();
  }
  async function load() {
    try { apply(await api("/api/strava/status")); }
    catch (e) { statusText.textContent=e.message; }
  }
  async function run(action) {
    if(busy)return;
    busy=true;
    const buttons=["connect","view","disconnect"].map(s=>el("strava-"+s));
    buttons.forEach(b=>b.disabled=true);
    statusText.textContent="Échange avec Strava en cours…";
    try {
      const value=await api("/api/strava/"+action,"POST");
      if(action==="connect") { location.assign(value.url); return; }
      if(action==="disconnect") { await load(); toast("Compte Strava déconnecté."); return; }
      apply({...status,lastView:value.lastView});
      const box=el("strava-activities");
      box.innerHTML='<p>Powered by Strava · '+value.activities.length+' sortie(s) vélo sur 30 jours.'+(value.limited?' Lecture limitée aux 300 activités les plus récentes.':'')+'</p>'+value.activities.map(a=>`<article class="session-row"><div><strong>${escapeHtml(a.title)}</strong><p>${dateLabel.format(new Date(a.date))} · ${Number(a.distanceKm).toLocaleString("fr-FR",{maximumFractionDigits:1})} km · ${a.movingMinutes} min en mouvement${a.device?" · "+escapeHtml(a.device):""}</p><a href="https://www.strava.com/activities/${a.id}" rel="noopener noreferrer" target="_blank">Voir sur Strava</a></div></article>`).join("");
    } catch(e) { await load();statusText.textContent=e.message; }
    finally {busy=false;buttons.forEach(b=>b.disabled=false);}
  }
  el("strava-connect").addEventListener("click",()=>run("connect"));
  el("strava-view").addEventListener("click",()=>run("view"));
  el("strava-disconnect").addEventListener("click",()=>confirm("Déconnecter Strava ?","L’accès aux sorties Strava sera révoqué. Tes sorties saisies dans Cadencio restent dans ton carnet.","Déconnecter",()=>run("disconnect")));
  return load;
}
