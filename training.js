function clamp(value, minimum, maximum) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return minimum;
  }

  return Math.min(maximum, Math.max(minimum, number));
}

function roundToFive(value) {
  return Math.max(0, Math.round(Number(value || 0) / 5) * 5);
}

function floorToFive(value) {
  return Math.max(0, Math.floor(Number(value || 0) / 5) * 5);
}

export const PROGRAM_ENGINE_VERSION = 4;

export function getObjectiveTitle(profile) {
  if (profile.goalMode === "target") {
    return profile.targetDescription || targetLabel(profile.targetType, profile.targetValue);
  }

  const titles = {
    general: "Progresser de façon générale",
    maintien: "Me maintenir en forme",
    endurance: "Développer mon endurance",
    regularite: "Rouler plus régulièrement",
    technique: "Améliorer mon aisance à vélo",
    "longues-sorties": "Être plus à l'aise sur les sorties longues"
  };

  return titles[profile.generalGoal || profile.goal] || titles.general;
}

function getMaximumRideDuration(level) {
  const limits = {
    debutant: 60,
    occasionnel: 90,
    regulier: 150,
    tres_regulier: 180
  };

  return limits[level] || 90;
}

export const WORKOUT_FORMAT_IDS = [
  "endurance-regular", "endurance-progressive", "cadence-fast", "cadence-alternating",
  "technique-flat", "tempo", "pyramid", "sustained-alternating", "climbs", "accelerations",
  "sprints", "short-intervals", "long-intervals", "fartlek", "long-targeted", "active-recovery"
];

export const WORKOUT_CATALOG_PROMPT = `
CATALOGUE DES 16 FORMATS DE BLOC PRINCIPAL
1 endurance-regular : 25 min à 3–4/10, conversation facile et allure régulière.
2 endurance-progressive : 3 × 8 min, successivement à 3, 4 puis 5/10.
3 cadence-fast : 6 × 30 s de pédalage rapide et souple, 90 s faciles entre les répétitions.
4 cadence-alternating : 4 × (2 min à cadence naturelle + 1 min plus rapide), à 3–4/10.
5 technique-flat : 4 × 3 min faciles, épaules, mains, bassin puis régularité du pédalage.
6 tempo : 2 × 8 min à 6/10, 4 min faciles entre les deux.
7 pyramid : 1, 2, 3, 2 puis 1 min à 6–7/10, 2 min faciles entre les efforts.
8 sustained-alternating : 2 × 6 min alternant 2 min à 6/10 et 1 min à 7/10, 4 min faciles entre les séries.
9 climbs : 3 × 3 min en montée à 6/10, au moins 3 min faciles entre les montées.
10 accelerations : 5 × 15 s d’accélération progressive à 7/10, 2 min faciles entre les efforts.
11 sprints : cycliste entraîné seulement, 4 × 8 s à 8–9/10, 3 min très faciles entre les sprints.
12 short-intervals : cycliste habitué seulement, 2 séries de 5 × (30 s à 8/10 + 30 s faciles), 4 min entre les séries.
13 long-intervals : cycliste entraîné seulement, 3 × 3 min à 8/10, 3 min faciles entre les efforts.
14 fartlek : dans 20 min d’endurance, 4 × 45 s à 6/10 espacées d’au moins 3 min faciles.
15 long-targeted : dans une sortie déjà habituelle, 2 × 8 min à 5/10 séparées par 5 min faciles.
16 active-recovery : 20 à 30 min à 2/10 sur terrain facile.`;

const blockSeconds = block => {
  const repetitions = Math.max(1, Math.round(Number(block.repetitions) || 1));
  const recoveries = block.recoverySeconds ? repetitions - (block.recoveryAfterLast === true ? 0 : 1) : 0;
  return repetitions * Number(block.seconds || 0) + Math.max(0, recoveries) * Number(block.recoverySeconds || 0);
};

function continuousBlock(seconds, title, detail, effort) {
  return {seconds, minutes: seconds / 60, title, detail, effort, repetitions:1, recoverySeconds:0, recoveryEffort:"", recoveryTitle:"", recoveryDetail:"", recoveryAfterLast:false};
}

function repeatedBlock({seconds, repetitions, title, detail, effort, recoverySeconds, recoveryTitle="Récupération facile", recoveryDetail="Pédale très facilement avant la répétition suivante.", recoveryEffort="2/10", recoveryAfterLast=false}) {
  const block = {seconds, repetitions, title, detail, effort, recoverySeconds, recoveryTitle, recoveryDetail, recoveryEffort, recoveryAfterLast};
  return {...block, minutes:blockSeconds(block) / 60};
}

function completeMain(totalSeconds, blocks, fillerTitle="Endurance facile", fillerEffort="3/10") {
  const used = blocks.reduce((sum, block) => sum + blockSeconds(block), 0);
  if (used > totalSeconds) return null;
  const remaining = totalSeconds - used;
  return remaining ? [...blocks, continuousBlock(remaining, fillerTitle,
    "Roule tranquillement et garde une respiration permettant de parler en phrases complètes.", fillerEffort)] : blocks;
}

export function buildCatalogWorkout(formatId, mainMinutes, profile = {}) {
  const total = Math.max(60, Math.round(Number(mainMinutes) * 60));
  const trained = ["regulier", "tres_regulier"].includes(profile.level);
  let format = WORKOUT_FORMAT_IDS.includes(formatId) ? formatId : "endurance-regular";
  if (!trained && ["sprints", "short-intervals", "long-intervals"].includes(format)) format = "cadence-fast";
  if (profile.ridingPlace === "indoor" && format === "climbs") format = "sustained-alternating";
  const formats = {
    "endurance-regular": () => ({title:"Endurance régulière",short:"Construire une base confortable",focus:"Tenir une allure facile et stable",description:"Une sortie régulière pour développer l’endurance sans accumuler de fatigue.",mainName:"Endurance facile",mainSummary:`${Math.round(total / 60)} min régulières · effort 3/10`,overall:"Facile · 3/10",instruction:"Roule à une allure où tu peux discuter sans couper tes phrases. Garde le même ressenti quand la route monte légèrement.",blocks:[continuousBlock(total,"Allure régulière","Choisis un braquet souple. Toutes les cinq minutes, vérifie que les épaules restent basses, les mains légères et la respiration calme.","3/10")]}),
    "endurance-progressive": () => {
      const a = Math.floor(total / 3), b = Math.floor((total - a) / 2), c = total - a - b;
      return {title:"Endurance progressive",short:"Faire évoluer l’allure sans à-coup",focus:"Terminer un peu plus soutenu tout en gardant le contrôle",description:"Trois paliers d’endurance pour apprendre à doser l’allure.",mainName:"Trois paliers progressifs",mainSummary:`${Math.round(a/60)} + ${Math.round(b/60)} + ${Math.round(c/60)} min · efforts 3, 4 puis 5/10`,overall:"Progressive · 3 à 5/10",instruction:"Accélère légèrement au début de chaque bloc. Termine en gardant la maîtrise de ton allure.",blocks:[continuousBlock(a,"Premier palier","Allure facile, conversation normale.","3/10"),continuousBlock(b,"Deuxième palier","Augmente légèrement l’allure sans forcer.","4/10"),continuousBlock(c,"Troisième palier","Effort soutenu mais contrôlé, puis ralentis si nécessaire.","5/10")]};
    },
    "cadence-fast": () => {
      const repetitions = total >= 900 ? 6 : 4;
      const core = repeatedBlock({seconds:30,repetitions,title:"Pédalage rapide et souple",detail:"Choisis un petit braquet et garde le bassin stable. L’objectif est de tourner les jambes plus vite.",effort:"4/10",recoverySeconds:90,recoveryTitle:"Très facile",recoveryEffort:"2/10"});
      return {title:"Vélocité",short:"Tourner les jambes plus vite sans forcer",focus:"Améliorer la cadence et la fluidité du pédalage",description:"Des accélérations de cadence à faible résistance, accessibles sans chercher la vitesse.",mainName:"Répétitions de vélocité",mainSummary:`${repetitions} × 30 s de pédalage rapide · 1 min 30 faciles entre les efforts`,overall:"Technique · 2 à 4/10",instruction:"Passe sur un petit braquet avant chaque répétition. Accélère seulement la rotation des jambes : si le bassin rebondit ou si tu pousses fort sur les pédales, ralentis immédiatement la cadence.",blocks:completeMain(total,[core])};
    },
    "cadence-alternating": () => {
      const repetitions = Math.max(2, Math.min(4, Math.floor(total / 180)));
      const core = repeatedBlock({seconds:180,repetitions,title:"Cadence naturelle puis plus rapide",detail:"Roule 2 min à cadence naturelle puis 1 min un peu plus vite, avec un souffle similaire.",effort:"3 à 4/10",recoverySeconds:0});
      return {title:"Alternance de cadence",short:"Changer de rythme sans changer d’effort",focus:"Faire varier la cadence avec un pédalage toujours contrôlé",description:"Des changements de braquet pour faire varier la cadence sans transformer la séance en fractionné.",mainName:"Alternances de cadence",mainSummary:`${repetitions} × (2 min naturelles + 1 min plus rapides) · efforts 3 puis 4/10`,overall:"Facile variée · 3 puis 4/10",instruction:"Pendant deux minutes, garde ta cadence naturelle. Passe ensuite sur un braquet légèrement plus petit pendant une minute : les jambes accélèrent, mais le souffle doit rester presque identique.",blocks:completeMain(total,[core])};
    },
    "technique-flat": () => {
      const labels = [["Épaules relâchées","Laisse les épaules basses et le haut du corps calme."],["Mains souples","Tiens le cintre sans le serrer."],["Bassin stable","Garde le bassin stable pendant le pédalage."],["Pédalage régulier","Cherche un geste continu et silencieux."]];
      const step = Math.floor(total / labels.length), blocks = labels.map(([title,detail],index)=>continuousBlock(index === labels.length-1 ? total-step*3 : step,title,detail,"3/10"));
      return {title:"Technique en terrain facile",short:"Rendre le pédalage plus relâché",focus:"Travailler quatre repères techniques à allure facile",description:"Chaque partie garde une allure facile avec un point d’attention différent.",mainName:"Quatre repères techniques",mainSummary:"4 blocs techniques · épaules, mains, bassin et régularité",overall:"Technique · 2 à 3/10",instruction:"Choisis une route calme et régulière. Reste à une allure très facile, travaille un seul repère à la fois et relâche quelques secondes les jambes entre deux blocs.",blocks};
    },
    tempo: () => {
      const work = total >= 1200 ? 480 : Math.max(180, Math.floor((total-180)/2));
      const recovery = Math.min(240, Math.max(120,total-work*2));
      const core = repeatedBlock({seconds:work,repetitions:2,title:"Tempo régulier",detail:"Trouve dès la première minute une allure soutenue que tu peux garder jusqu’à la fin du bloc.",effort:"6/10",recoverySeconds:recovery,recoveryTitle:"Facile",recoveryEffort:"2/10"});
      return {title:"Tempo régulier",short:"Tenir une allure soutenue et maîtrisée",focus:"Stabiliser un effort soutenu sans finir épuisé",description:"Deux blocs réguliers séparés par une récupération complète.",mainName:"Deux blocs tempo",mainSummary:`2 × ${Math.round(work/60)} min à 6/10 · ${Math.round(recovery/60)} min faciles entre les deux`,overall:"Soutenue · 2 à 6/10",instruction:"Dose le premier bloc pour terminer le second avec la même qualité.",blocks:completeMain(total,[core])};
    },
    pyramid: () => {
      const efforts=[60,120,180,120,60], recovery=120, used=efforts.reduce((a,b)=>a+b,0)+recovery*4;
      if (used>total) return null;
      const blocks=[]; efforts.forEach((seconds,index)=>{blocks.push(continuousBlock(seconds,`Effort ${index+1}/5`,`Dose l’allure pour garder la même qualité jusqu’au dernier effort.`,"6 à 7/10")); if(index<4) blocks.push(continuousBlock(recovery,"Récupération facile","Pédale très tranquillement avant le prochain effort.","2/10"));});
      return {title:"Pyramide d’allure",short:"Faire varier la durée des efforts",focus:"Doser une suite de 1, 2, 3, 2 puis 1 minute",description:"Une pyramide progressive avec récupération identique entre les efforts.",mainName:"Pyramide 1-2-3-2-1",mainSummary:"1, 2, 3, 2 puis 1 min à 6–7/10 · 2 min faciles",overall:"Variable · 2 à 7/10",instruction:"Dose le premier effort pour finir le dernier avec la même qualité.",blocks:completeMain(total,blocks)};
    },
    "sustained-alternating": () => {
      const work=360,recovery=240; if(work*2+recovery>total) return null;
      const core=repeatedBlock({seconds:work,repetitions:2,title:"Alternances soutenues",detail:"Alterne 2 min à 6/10 et 1 min à 7/10, deux fois dans chaque bloc.",effort:"6 à 7/10",recoverySeconds:recovery,recoveryTitle:"Facile",recoveryEffort:"2/10"});
      return {title:"Alternances soutenues",short:"Changer d’allure dans un effort continu",focus:"Enchaîner des paliers soutenus sans accélération brutale",description:"Deux séries où l’allure évolue toutes les une à deux minutes.",mainName:"Deux séries d’alternances",mainSummary:"2 × 6 min en alternant 2 min à 6/10 et 1 min à 7/10 · 4 min faciles",overall:"Variable · 2 à 7/10",instruction:"À chaque changement, augmente légèrement l’allure. Le pédalage reste continu.",blocks:completeMain(total,[core])};
    },
    climbs: () => {
      const core=repeatedBlock({seconds:180,repetitions:3,title:"Montée régulière",detail:"Choisis une pente régulière, reste assis et utilise un braquet qui garde le pédalage souple.",effort:"6/10",recoverySeconds:180,recoveryTitle:"Très facile",recoveryEffort:"2/10"});
      return {title:"Côtes régulières",short:"Monter sans s’emballer",focus:"Garder un effort maîtrisé dans trois montées",description:"Des montées régulières avec une vraie récupération entre chacune.",mainName:"Trois montées régulières",mainSummary:"3 × 3 min en montée à 6/10 · au moins 3 min faciles",overall:"Côtes · 2 à 6/10",instruction:"Adapte le parcours si la descente ne laisse pas assez de temps de récupération.",blocks:completeMain(total,[core])};
    },
    accelerations: () => {
      const repetitions=total>=720?5:4,core=repeatedBlock({seconds:15,repetitions,title:"Relance progressive",detail:"Pars déjà en mouvement et monte progressivement en vitesse, sans départ brutal.",effort:"7/10",recoverySeconds:120,recoveryTitle:"Très facile",recoveryEffort:"2/10"});
      return {title:"Relances contrôlées",short:"Accélérer brièvement en gardant le contrôle",focus:"Répéter des accélérations progressives de qualité",description:"Des accélérations courtes, espacées par une récupération facile.",mainName:"Relances courtes",mainSummary:`${repetitions} × 15 s progressives à 7/10 · 2 min faciles entre les efforts`,overall:"Variable · 2 à 7/10",instruction:"Place les relances sur un segment dégagé et adapté. Arrête les efforts si le contrôle se dégrade.",blocks:completeMain(total,[core])};
    },
    sprints: () => {
      const repetitions=total>=720?4:3,core=repeatedBlock({seconds:8,repetitions,title:"Accélération rapide",detail:"Accélère sur un segment dégagé. Reste propre techniquement et termine si la qualité baisse.",effort:"8 à 9/10",recoverySeconds:180,recoveryTitle:"Très facile",recoveryDetail:"Pédale sans forcer pendant toute la récupération.",recoveryEffort:"2/10"});
      return {title:"Relances courtes",short:"Produire quelques accélérations très brèves",focus:"Garder de la qualité sur des sprints courts et espacés",description:"Quelques accélérations très courtes, réservées à un cycliste entraîné, avec récupération complète.",mainName:"Sprints courts",mainSummary:`${repetitions} × 8 s rapides à 8–9/10 · 3 min très faciles entre les efforts`,overall:"Variable · 2 à 9/10",instruction:"Effectue chaque accélération sur un segment dégagé. Si tu perds en qualité ou en contrôle, roule facilement.",blocks:completeMain(total,[core])};
    },
    "short-intervals": () => {
      const series=()=>repeatedBlock({seconds:30,repetitions:5,title:"Intervalle court",detail:"Dose la première répétition pour tenir la cinquième avec une allure similaire.",effort:"8/10",recoverySeconds:30,recoveryTitle:"Facile",recoveryEffort:"2/10",recoveryAfterLast:true});
      const blocks=[series(),continuousBlock(240,"Récupération entre les séries","Pédale très facilement avant la seconde série.","2/10"),series()];
      return {title:"Intervalles courts",short:"Répéter des efforts brefs et réguliers",focus:"Tenir deux séries de cinq efforts identiques",description:"Deux séries structurées pour un cycliste déjà habitué au fractionné.",mainName:"Deux séries de 30/30",mainSummary:"2 séries de 5 × (30 s à 8/10 + 30 s faciles) · 4 min entre les séries",overall:"Intense · 2 à 8/10",instruction:"Vise cinq efforts réguliers par série. La première répétition ne doit pas être la plus rapide.",blocks:completeMain(total,blocks)};
    },
    "long-intervals": () => {
      const core=repeatedBlock({seconds:180,repetitions:3,title:"Intervalle long",detail:"Pars à une allure que tu peux soutenir pendant les trois minutes.",effort:"8/10",recoverySeconds:180,recoveryTitle:"Facile",recoveryEffort:"2/10"});
      return {title:"Intervalles longs",short:"Tenir trois efforts exigeants mais réguliers",focus:"Répéter un effort de trois minutes sans baisse de qualité",description:"Trois efforts structurés pour un cycliste entraîné.",mainName:"Trois intervalles longs",mainSummary:"3 × 3 min à 8/10 · 3 min faciles entre les efforts",overall:"Intense · 2 à 8/10",instruction:"Pars à une allure soutenable pendant trois minutes et garde la même qualité sur les trois efforts.",blocks:completeMain(total,[core])};
    },
    fartlek: () => {
      const core=repeatedBlock({seconds:45,repetitions:4,title:"Accélération contrôlée",detail:"Choisis où placer l’accélération selon le terrain, puis reviens à une allure tranquille.",effort:"6/10",recoverySeconds:180,recoveryTitle:"Endurance facile",recoveryEffort:"3/10"});
      return {title:"Jeu d’allures",short:"Placer quelques accélérations dans l’endurance",focus:"Changer brièvement d’allure selon le terrain",description:"Une endurance facile ponctuée de quatre accélérations contrôlées.",mainName:"Endurance avec accélérations",mainSummary:"4 × 45 s à 6/10 · au moins 3 min faciles entre les accélérations",overall:"Variable · 3 à 6/10",instruction:"Choisis les emplacements selon le terrain. Le reste du temps, roule tranquillement.",blocks:completeMain(total,[core])};
    },
    "long-targeted": () => {
      const core=repeatedBlock({seconds:480,repetitions:2,title:"Allure ciblée",detail:"Tiens une allure régulière et contrôlée, sans chercher à accélérer dans la deuxième moitié.",effort:"5/10",recoverySeconds:300,recoveryTitle:"Facile",recoveryEffort:"2 à 3/10"});
      return {title:"Sortie longue avec bloc ciblé",short:"Insérer une allure ciblée dans l’endurance",focus:"Tenir deux blocs réguliers au milieu d’une sortie facile",description:"Le reste de la sortie reste en endurance confortable.",mainName:"Deux blocs ciblés",mainSummary:"2 × 8 min à 5/10 · 5 min faciles entre les blocs",overall:"Endurance variée · 2 à 5/10",instruction:"Garde le reste de la sortie en endurance et n’ajoute pas d’effort si cette durée n’est pas encore habituelle.",blocks:completeMain(total,[core])};
    },
    "active-recovery": () => ({title:"Récupération active",short:"Faire tourner les jambes sans fatigue",focus:"Pédaler légèrement du début à la fin",description:"Une sortie très facile sur un terrain simple, utile après une période exigeante.",mainName:"Pédalage très facile",mainSummary:`${Math.round(total/60)} min très faciles · effort 2/10`,overall:"Très facile · 2/10",instruction:"Pédale légèrement du début à la fin. Termine avec plus d’énergie qu’au départ.",blocks:[continuousBlock(total,"Récupération active","Petit braquet, respiration calme et aucune recherche de vitesse.","2/10")]})
  };
  let result = formats[format]?.();
  if (!result?.blocks) { format="endurance-regular"; result=formats[format](); }
  const executionGuides = {
    tempo:"Reste assis, choisis un braquet que tu peux garder jusqu’au bout et refuse toute accélération dans la dernière minute.",
    pyramid:"Chaque effort commence progressivement pendant dix secondes. Le dernier doit être aussi propre que le premier.",
    "sustained-alternating":"Anticipe chaque changement de rythme avec le braquet, pas avec un coup de force. La respiration redescend pendant les passages faciles.",
    climbs:"Entre dans la montée avec un braquet déjà souple. Garde le haut du corps calme et raccourcis le bloc si le pédalage devient saccadé.",
    accelerations:"Pars déjà lancé, accélère progressivement et arrête la répétition avant de perdre la fluidité du geste.",
    sprints:"Reste assis pour les premières répétitions, regarde loin devant et ne démarre jamais depuis l’arrêt. La récupération complète fait partie de l’exercice.",
    "short-intervals":"La première répétition sert de référence : toutes les suivantes doivent avoir la même qualité, sans sprint final.",
    "long-intervals":"Stabilise l’allure après vingt secondes. Si tu ne peux plus garder un pédalage régulier, baisse immédiatement d’un niveau d’effort.",
    fartlek:"Repère à l’avance quatre portions dégagées. Entre elles, reviens réellement à une allure de conversation.",
    "long-targeted":"Commence le premier bloc en retenue. Pendant la récupération, bois si nécessaire et vérifie que le souffle redevient confortable.",
    "active-recovery":"Utilise un petit braquet, évite les montées exigeantes et termine sans aucune sensation de jambes lourdes."
  };
  const placeCue = profile.ridingPlace === "indoor"
    ? "Sur home trainer, ajuste la résistance plutôt que de forcer sur un gros braquet."
    : ["accelerations","sprints","short-intervals","long-intervals","fartlek"].includes(format)
      ? "En extérieur, réalise les passages rapides uniquement sur une portion dégagée, connue et sans intersection."
      : "Adapte le braquet aux changements de pente pour conserver le ressenti demandé.";
  const sensorCue = Array.isArray(profile.equipment) && profile.equipment.length
    ? "Les capteurs servent à observer la séance, mais les sensations et la qualité du geste restent prioritaires."
    : "Sans capteur, utilise le souffle, la capacité à parler et la fluidité du pédalage comme repères.";
  return {...result, formatId:format, instruction:[result.instruction,executionGuides[format],placeCue,sensorCue].filter(Boolean).join(" ")};
}

function sessionFormat(profile, capacity, week, index, rideSlots, mainMinutes) {
  const preference = profile.sessionPreference || "varied";
  const trained = ["regulier", "tres_regulier"].includes(profile.level);
  const goal = `${profile.targetDescription || ""} ${profile.generalGoal || profile.goal || ""}`.toLocaleLowerCase("fr-FR");
  if (preference === "endurance") return ["endurance-regular","endurance-progressive","long-targeted","active-recovery"][(week + index - 1) % 4];
  if (preference === "technique") return ["cadence-fast","technique-flat","cadence-alternating","endurance-regular"][(week + index - 1) % 4];
  if (preference === "short") return trained ? ["accelerations","tempo","cadence-fast","fartlek"][(week + index - 1) % 4] : ["cadence-fast","cadence-alternating","technique-flat","endurance-progressive"][(week + index - 1) % 4];
  if (week % 4 === 0 && index === Math.max(0, rideSlots - 1)) return "active-recovery";
  if (trained && /relance|sprint|vitesse|explosi/.test(goal) && index === 1 && week % 2 === 1) return mainMinutes >= 12 ? "sprints" : "accelerations";
  const beginner = ["debutant","occasionnel"].includes(profile.level);
  const patterns = beginner
    ? [["endurance-regular","cadence-fast","technique-flat","active-recovery"],["endurance-progressive","cadence-alternating","endurance-regular","technique-flat"],["endurance-regular","fartlek","cadence-fast","active-recovery"]]
    : [["endurance-regular","tempo","cadence-fast","active-recovery"],["endurance-progressive","accelerations","technique-flat","endurance-regular"],["long-targeted","pyramid","cadence-alternating","active-recovery"],["endurance-regular","sustained-alternating","fartlek","active-recovery"]];
  const format = patterns[(week - 1) % patterns.length][index % 4];
  if (capacity.focus === "endurance" && rideSlots === 1) return ["endurance-regular","cadence-alternating",mainMinutes >= 21 ? "long-targeted" : "endurance-progressive","active-recovery"][(week - 1) % 4];
  return format;
}

function terrainCue(profile) {
  return ({
    flat: "Choisis si possible un parcours plat pour garder un effort régulier.",
    rolling: "Sur les bosses, allège le braquet et laisse la vitesse varier sans dépasser le ressenti demandé.",
    hilly: "Dans les montées, privilégie un braquet souple et baisse l’allure avant que la respiration ne s’emballe.",
    mixed: "Choisis un parcours connu et adapte l’allure aux variations du terrain."
  })[profile.terrainPreference || "mixed"];
}

function equipmentCue(profile) {
  const labels = {
    cadence: "Ton capteur de cadence peut servir de repère, mais la fluidité et le souffle restent prioritaires.",
    "heart-rate": "Utilise ton cardio uniquement comme repère complémentaire : les sensations et le test de la parole priment.",
    power: "La puissance peut servir de repère complémentaire, sans chercher à tenir une valeur si le ressenti se dégrade.",
    "home-trainer": "Sur home trainer, règle la résistance pour retrouver le même niveau d’effort perçu."
  };
  const equipment = Array.isArray(profile.equipment) ? profile.equipment : profile.equipment && profile.equipment !== "none" ? [profile.equipment] : [];
  return equipment.length ? equipment.map(item => labels[item]).filter(Boolean).join(" ")
    : "Aucun capteur n’est nécessaire : suis l’échelle d’effort et le test de la parole.";
}

function nutritionCue(profile, minutes) {
  if (!profile.nutritionEnabled || minutes < 75) return "";
  return "Ravitaillement activé : pars avec de l’eau et un encas que tu tolères déjà, puis bois régulièrement sans attendre d’avoir très soif.";
}

function buildBasePlan(profile, capacity) {
  const weekCount = capacity.weeks;
  const weeklySlots = clamp(profile.frequency, 1, 7);
  const rideSlots = Math.min(weeklySlots, 4);
  const recoverySlots = weeklySlots - rideSlots;
  const requestedDuration = clamp(profile.duration, 30, 210);
  const maximumDuration = getMaximumRideDuration(profile.level);
  const baseDuration = capacity.startMinutes;
  const planId = `cadencio-${crypto.randomUUID()}`;
  const weeks = [];

  // Les séances restent sans jour imposé : chacun les place selon ses disponibilités.
  for (let weekNumber = 1; weekNumber <= weekCount; weekNumber += 1) {
    const progression = Math.floor((weekNumber - 1) / capacity.stepWeeks) * 5;
    const plannedDuration = roundToFive(Math.min(capacity.capMinutes, baseDuration + progression));
    const lighterWeek = weekNumber > 1 && weekNumber % 4 === 0;
    const remainingDays = capacity.days - (weekNumber - 1) * 7;
    const currentDuration = lighterWeek || remainingDays <= 4
      ? Math.max(30, floorToFive(plannedDuration * 0.85))
      : plannedDuration;
    const sessions = [];
    const slotsInWeek = Math.min(weeklySlots, remainingDays);

    for (let index = 0; index < slotsInWeek; index += 1) {
      const day = "À placer librement";
      const sessionId = `${planId}-w${weekNumber}-s${index + 1}`;
      if (index >= rideSlots) {
        sessions.push({
          id: sessionId,
          planId,
          weekNumber,
          day,
          kind: "recovery",
          title: "Repos et récupération",
          short: "Laisser le temps au corps de récupérer",
          focus: "Récupération",
          duration: 0,
          intensity: "Repos",
          desc: "Aucune sortie vélo n'est prévue sur ce créneau. Une journée plus calme fait partie de l'équilibre du programme.",
          goalNote: "Privilégie le repos et reprends uniquement lorsque tu te sens bien.",
          segments: []
        });
        continue;
      }

      const rideDuration = Math.max(30, roundToFive(currentDuration - (index === 0 ? 0 : 5)));
      const warmup = rideDuration >= 60 ? 15 : 10;
      const cooldown = 10;
      const mainPart = Math.max(10, rideDuration - warmup - cooldown);
      const requestedFormat = sessionFormat(profile, capacity, weekNumber, index, Math.min(rideSlots, slotsInWeek), mainPart);
      const rideType = buildCatalogWorkout(requestedFormat, mainPart, profile);
      const warmupBlocks = [
        { seconds: 300, minutes: 5, effort:"2/10", title: "Très facile", detail: "Pédale sans forcer. Respiration calme et conversation facile." },
        { seconds: (warmup - 5) * 60, minutes: warmup - 5, effort:"3/10", title: "Facile et progressif", detail: "Augmente très progressivement le rythme, sans accélération brusque." }
      ];

      sessions.push({
        id: sessionId,
        planId,
        weekNumber,
        day,
        kind: "ride",
        title: rideType.title,
        short: rideType.short,
        focus: rideType.focus,
        formatId: rideType.formatId,
        mainSummary: rideType.mainSummary,
        duration: rideDuration,
        intensity: rideType.overall,
        desc: `${rideType.description} ${terrainCue(profile)} ${equipmentCue(profile)} ${nutritionCue(profile, rideDuration)}`.trim(),
        nutritionNote: nutritionCue(profile, rideDuration),
        goalNote: lighterWeek
          ? "Semaine allégée : garde des sensations faciles et n'essaie pas de compenser les séances raccourcies."
          : `Semaine ${weekNumber} : garde une marge de confort et adapte la sortie à ton énergie du jour.`,
        segments: [
          {
            role: "warmup",
            name: "Échauffement",
            minutes: warmup,
            instruction: "Suis les deux étapes ci-dessous dans l'ordre. Tu dois te sentir progressivement prêt, jamais essoufflé.",
            blocks: warmupBlocks
          },
          {
            role: "main",
            name: rideType.mainName,
            minutes: mainPart,
            instruction: rideType.instruction,
            blocks: rideType.blocks
          },
          {
            role: "cooldown",
            name: "Retour au calme",
            minutes: cooldown,
            instruction: "Cible : 1 à 2/10. Pédale de plus en plus facilement pendant toute la durée indiquée. Termine en pouvant parler normalement."
          }
        ]
      });
    }

    const focus = weekNumber === 1
      ? "Prendre ses repères et installer un rythme confortable."
      : lighterWeek
        ? "Semaine plus légère : conserver les habitudes et laisser de la place à la récupération."
        : weekNumber === weekCount
          ? "Consolider les habitudes et terminer le cycle sans chercher à en faire plus."
          : "Faire évoluer la durée progressivement, sans augmenter toutes les séances à la fois.";

    weeks.push({ weekNumber, focus, sessions });
  }

  let summary = `${weekCount} semaines, avec jusqu'à ${rideSlots} sortie${rideSlots > 1 ? "s" : ""} vélo par semaine. Les séances restent flexibles et détaillées étape par étape.`;
  if (recoverySlots > 0) {
    summary += ` ${recoverySlots} créneau${recoverySlots > 1 ? "x" : ""} supplémentaire${recoverySlots > 1 ? "s" : ""} ${recoverySlots > 1 ? "sont réservés" : "est réservé"} à la récupération.`;
  }
  if (requestedDuration > maximumDuration) {
    summary += " La durée des séances tient compte de ton expérience.";
  }
  summary += ` Le terrain ${profile.terrainPreference === "hilly" ? "montagneux" : profile.terrainPreference === "rolling" ? "vallonné" : profile.terrainPreference === "flat" ? "plat" : "varié"}, ton volume actuel et ta préférence de séances modulent les consignes.`;

  return {
    id: planId,
    planId,
    createdAt: new Date().toISOString(),
    title: getObjectiveTitle(profile),
    summary,
    weeks,
    engineVersion: PROGRAM_ENGINE_VERSION,
    generatedBy: "structured"
  };
}

const DAY = 86_400_000;
const SPEED_TERRAINS = new Set(["flat", "rolling", "hilly", "indoor"]);

const parisFormatter = new Intl.DateTimeFormat("fr-CA", {timeZone:"Europe/Paris",year:"numeric",month:"2-digit",day:"2-digit"});

export function parisDate(now = new Date()) {
  const parts = parisFormatter.formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dayNumber(date) {
  return Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) / DAY;
}

function addDays(date, days) {
  return new Date((dayNumber(date) + days) * DAY).toISOString().slice(0, 10);
}

function activityDay(item) {
  const date = new Date(item.date);
  return Number.isFinite(date.getTime()) ? parisDate(date) : "";
}

function numberLabel(value) {
  return Number(value).toLocaleString("fr-FR", {maximumFractionDigits: 1});
}

export function targetLabel(type, value) {
  if (type === "duration" && value) return `Rouler ${numberLabel(value)} min en une sortie`;
  if (type === "regularity" && value) return `Rouler ${numberLabel(value)} fois par semaine`;
  if ((type === "distance" || type === "event") && value) return `Préparer une sortie de ${numberLabel(value)} km`;
  return type === "event" ? "Préparer mon événement" : "Préparer mon objectif";
}

function validRide(item) {
  return item.duration >= 20 && item.distance > 0 && item.distance * 60 / item.duration <= 65;
}

function recentRides(activities, today, discipline) {
  const start = addDays(today, -90);
  return activities.filter(item => {
    const date = activityDay(item);
    return date >= start && date <= today && (!item.discipline || item.discipline === discipline) && validRide(item);
  });
}

function weightedSpeed(rides) {
  const minutes = rides.reduce((total, item) => total + Number(item.duration), 0);
  return minutes ? rides.reduce((total, item) => total + Number(item.distance), 0) * 60 / minutes : null;
}

function capacityFor(profile, activities, today) {
  const days = profile.goalMode === "target" && profile.timelineMode === "date"
    ? dayNumber(profile.deadlineDate) - dayNumber(today)
    : clamp(profile.planWeeks, 2, 16) * 7;
  const rides = recentRides(activities, today, profile.discipline);
  const capMinutes = Math.min(getMaximumRideDuration(profile.level), clamp(profile.duration, 30, 210));
  const observed = Math.max(0, ...rides.map(ride => Number(ride.duration)));
  const weeklyReference = Number(profile.weeklyVolume) > 0 ? Number(profile.weeklyVolume) / Math.max(1, Number(profile.frequency) || 1) : 0;
  const distanceReference = Number(profile.referenceDistance) > 0 && Number(profile.referenceSpeed) > 0
    ? Number(profile.referenceDistance) * 60 / Number(profile.referenceSpeed) : 0;
  const reference = observed || Number(profile.referenceMinutes) || distanceReference || weeklyReference || Math.min(45, capMinutes);
  const startMinutes = Math.max(30, Math.min(capMinutes, floorToFive(reference)));
  const emphasis = profile.goalMode === "target" ? profile.targetType : (profile.generalGoal || profile.goal);
  const focus = ["regularity", "regularite", "maintien"].includes(emphasis) ? "regularity"
    : emphasis === "technique" ? "technique"
    : ["distance", "duration", "event", "endurance", "longues-sorties"].includes(emphasis) ? "endurance" : "balanced";
  const preferredStep = profile.intensityPreference === "progressive" ? 2 : profile.intensityPreference === "dynamic" ? 1 : null;
  const stepWeeks = focus === "regularity" ? Math.max(2, preferredStep || 4) : preferredStep || (profile.frequency >= 2 ? 1 : 2);
  const durationGoal = emphasis === "duration" ? Number(profile.targetValue) || capMinutes : capMinutes;
  const practicalCap = Math.min(capMinutes, Math.max(startMinutes, Math.ceil(durationGoal / 5) * 5));
  return {days, weeks: Math.ceil(days / 7), capMinutes: practicalCap, startMinutes, stepWeeks, focus};
}

export function createProgram(profile, activities = [], now = new Date()) {
  const startDate = parisDate(now);
  const capacity = capacityFor(profile, activities, startDate);
  if (!Number.isInteger(capacity.days) || capacity.days < 1 || capacity.days > 112) {
    throw new RangeError("Choisis une échéance entre demain et les 16 prochaines semaines.");
  }
  const plan = buildBasePlan(profile, capacity);
  plan.createdAt = now.toISOString();
  plan.startDate = startDate;
  plan.settings = {level:profile.level, generalGoal:profile.generalGoal, goal:profile.goal, goalMode:profile.goalMode,
    discipline:profile.discipline, availability:profile.availability,ridingPlace:profile.ridingPlace || "both", frequency:profile.frequency,duration:profile.duration,
    terrainPreference:profile.terrainPreference, intensityPreference:profile.intensityPreference, equipment:profile.equipment,
    nutritionEnabled:profile.nutritionEnabled, sessionPreference:profile.sessionPreference, weeklyVolume:profile.weeklyVolume,
    referenceDistance:profile.referenceDistance};
  plan.capMinutes = capacity.capMinutes;
  plan.discipline = profile.discipline;
  plan.referenceMinutes = Number(profile.referenceMinutes) || null;
  plan.referenceDistance = Number(profile.referenceDistance) || null;
  plan.referenceSpeed = Number(profile.referenceSpeed) || null;
  for (const week of plan.weeks) {
    week.startDate = addDays(startDate, (week.weekNumber - 1) * 7);
    week.endDate = addDays(startDate, Math.min(week.weekNumber * 7, capacity.days) - 1);
  }
  if (profile.goalMode === "target") {
    plan.goalDate = addDays(startDate, capacity.days);
    plan.target = {type: profile.targetType, value: Number(profile.targetValue) || null, slots: Math.min(profile.frequency, 4)};
    plan.weeks.at(-1).sessions.push({
      id: `goal-day-${plan.id}`, planId: plan.id, weekNumber: capacity.weeks, kind: "event", day: "Jour J",
      date: plan.goalDate, title: "Jour J", short: plan.title, duration: 0, intensity: "Objectif", segments: [],
      desc: "Vérifie le bilan de préparation avant de décider de maintenir ou d’ajuster ton objectif.",
      goalNote: "Garde les jours qui précèdent ton objectif faciles."
    });
  }
  return refreshProgram(plan, activities, now);
}

export function rideComparison(activity, earlier) {
  if (!activity || !validRide(activity) || activity.conditions !== "normal" || !SPEED_TERRAINS.has(activity.terrain)) return null;
  const date = activityDay(activity);
  if (!date) return null;
  const earliest = addDays(date, -90);
  const comparable = earlier.filter(ride => {
    const rideDate = activityDay(ride);
    return ride.id !== activity.id && rideDate >= earliest && rideDate <= date && validRide(ride)
      && ride.terrain === activity.terrain && ride.discipline === activity.discipline && ride.conditions === "normal"
      && ride.duration >= activity.duration * 0.5 && ride.duration <= activity.duration * 2;
  }).slice(-12);
  if (comparable.length < 3) return null;
  const baseline = weightedSpeed(comparable);
  const speed = activity.distance * 60 / activity.duration;
  return {percent: Math.round(100 * (speed / baseline - 1)), baseline: Math.round(baseline * 10) / 10, count: comparable.length};
}

function orderedRides(activities) {
  return [...activities].sort((a, b) => String(a.date).localeCompare(String(b.date))
    || String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id)));
}

function adaptationSignal(ride, previous, comparison, previousComparison) {
  if (ride.breathing === "inhabituelle") return "breathing_unusual";
  if (ride.breathing === "marquee" && ride.feeling !== "facile") return comparison?.percent <= -8 ? "effort_speed" : "breathing_hard";
  if (ride.feeling === "fatigue") return "fatigue";
  if (ride.feeling === "difficile") return comparison?.percent <= -8 ? "effort_speed" : "effort";
  if (comparison?.percent <= -8) return previousComparison?.percent <= -8 ? "slow_twice" : "slow_once";
  if (ride.feeling === "facile" && previous?.feeling === "facile" && !(previousComparison?.percent <= -8)) return "easy_twice";
  return "steady";
}

function easySession(base, duration, signal) {
  const warmup = 10;
  const cooldown = 10;
  const main = duration - warmup - cooldown;
  const lighter = signal !== "easy_twice";
  return {
    ...base, duration, intensity: "Facile · 2 à 3/10",
    title: lighter ? "Endurance allégée" : "Endurance régulière",
    formatId: lighter ? "active-recovery" : "endurance-regular",
    mainSummary: `${main} min faciles · effort 2 à 3/10`,
    short: lighter ? "Retrouver des sensations confortables" : "Prolonger doucement l’effort facile",
    focus: "Pédaler à une allure qui laisse parler en phrases complètes",
    desc: lighter ? "Choisis une sortie simple. Si tu es encore fatigué, reporte-la." : "Garde ton allure facile pendant les minutes ajoutées.",
    goalNote: "La durée s’adapte à tes retours. Garde une marge de confort pendant la sortie.",
    segments: [
      {role: "warmup", name: "Échauffement", minutes: warmup, instruction: "Commence très tranquillement et monte progressivement jusqu’à un effort facile."},
      {role: "main", name: "Endurance facile", minutes: main, instruction: "Reste à 2 ou 3 sur 10. Ralentis si tu ne peux plus parler en phrases complètes.",
        blocks:[continuousBlock(main*60,"Endurance facile","Reste à une allure qui permet de parler en phrases complètes.","2 à 3/10")]},
      {role: "cooldown", name: "Retour au calme", minutes: cooldown, instruction: "Pédale très facilement, puis termine détendu."}
    ]
  };
}

function cleanSession(session) {
  const {original, adjustment, ...base} = session;
  return original || base;
}

function feedback(plan, activities, today, schedule) {
  const rides = orderedRides(activities);
  const eligible = rides.map((ride, index) => ({ride, index})).filter(({ride}) => {
    const date = activityDay(ride);
    return date >= plan.startDate && date >= addDays(today, -14) && date <= today
      && (!ride.discipline || ride.discipline === plan.discipline) && ride.feeling;
  });
  const last = eligible.at(-1);
  const previous = eligible.at(-2);
  const done = new Set(rides.map(ride => ride.sessionId));
  const lastSession = plan.weeks.flatMap(week => week.sessions).find(session => session.id === last?.ride.sessionId);
  let adjusted = null;
  let comparison = null;
  let signal = "pending";
  if (last) {
    comparison = rideComparison(last.ride, rides.slice(0, last.index));
    const previousComparison = previous && rideComparison(previous.ride, rides.slice(0, previous.index));
    signal = adaptationSignal(last.ride, previous?.ride, comparison, previousComparison);
  }
  const reductions = {breathing_unusual: 0.8, fatigue: 0.8, effort_speed: 0.85, breathing_hard: 0.9, effort: 0.9, slow_twice: 0.9};
  const options = [];
  for (const week of plan.weeks) {
    for (const [index,session] of week.sessions.entries()) {
      const base = cleanSession(session);
      const date = Object.hasOwn(schedule,session.id) ? schedule[session.id] : "";
      if (done.has(session.id) || plan.missed?.includes(session.id) || base.kind!=="ride" || (date ? date<today : week.endDate<today)) continue;
      if (lastSession && !date && (week.weekNumber<lastSession.weekNumber || (week.weekNumber===lastSession.weekNumber && index<=week.sessions.findIndex(s=>s.id===lastSession.id)))) continue;
      if (signal==="easy_twice" && (base.title!=="Endurance régulière" || base.duration>=plan.capMinutes || (plan.goalDate && dayNumber(plan.goalDate)-dayNumber(date || week.endDate)<7))) continue;
      options.push({base,date:date || (week.startDate>today?week.startDate:today),booked:Boolean(date)});
    }
  }
  options.sort((a,b)=>a.date.localeCompare(b.date) || Number(b.booked)-Number(a.booked));
  const candidate = last && (signal in reductions || signal==="easy_twice") ? options[0]?.base : null;
  const weeks = plan.weeks.map(week=>({...week,sessions:week.sessions.map(session=>{
    if (done.has(session.id)) return session;
    const base=cleanSession(session);
    if (!candidate || base.id!==candidate.id) return base;
    const minutes=signal==="easy_twice"?Math.min(plan.capMinutes,base.duration+5):Math.max(30,floorToFive(base.duration*reductions[signal]));
    adjusted={id:base.id,before:base.duration,after:minutes};
    return {...easySession(base,minutes,signal),original:base,adjustment:signal};
  })}));
  return {weeks, feedback: {signal, comparison, adjusted, activityId: last?.ride.id || null}};
}

function readiness(plan, activities, today) {
  const target = plan.target;
  if (!target) return null;
  const date = plan.goalDate;
  if (!target.value) return {status: "unknown", title: "Cap à préciser", text: "Il manque une distance, une durée ou un rythme de sorties pour estimer la faisabilité."};
  const rides = activities.filter(ride => {
    const day = activityDay(ride);
    return day >= plan.startDate && day <= date && day <= today && (!ride.discipline || ride.discipline === plan.discipline);
  });
  const distanceTarget = target.type === "distance" || target.type === "event";
  const regularity = target.type === "regularity";
  const valueOf = ride => Number(distanceTarget ? ride.distance : ride.duration);
  const achieved = regularity ? plan.weeks.some(week =>
    dayNumber(week.endDate) - dayNumber(week.startDate) === 6
    && rides.filter(ride => activityDay(ride) >= week.startDate && activityDay(ride) <= week.endDate).length >= target.value
  ) : rides.some(ride => (target.type !== "event" || ride.terrain !== "indoor") && valueOf(ride) >= target.value);
  if (achieved) return {status: "done", title: "Objectif atteint", text: "Tes sorties enregistrées montrent que tu as atteint ce cap."};
  if (today > date) return {status: "out", title: "Échéance passée", text: "Tes sorties enregistrées n’atteignent pas encore le cap. Tu peux choisir une nouvelle échéance ou un objectif intermédiaire."};
  if (regularity) {
    const doneIds = new Set(rides.map(ride => ride.sessionId));
    const feasible = plan.weeks.some(week => {
      if (week.endDate < today || dayNumber(week.endDate) - dayNumber(week.startDate) !== 6) return false;
      const daysLeft = dayNumber(week.endDate) - dayNumber(week.startDate > today ? week.startDate : today) + 1;
      const logged = rides.filter(ride => activityDay(ride) >= week.startDate && activityDay(ride) <= week.endDate).length;
      const upcoming = week.sessions.filter(session => session.kind === "ride" && !plan.missed?.includes(session.id) && !doneIds.has(session.id)).length;
      return logged + Math.min(daysLeft, upcoming) >= target.value;
    });
    return feasible ? {status: "possible", title: "Accessible avec tes créneaux", text: "Une semaine complète te donne assez de créneaux pour ce rythme."}
      : {status: "out", title: "Hors de portée dans ce cycle", text: "Le calendrier et tes créneaux ne permettent pas ce nombre de sorties sur une semaine complète. Réduis la fréquence ou prévois une échéance plus lointaine."};
  }
  const history = recentRides(activities, today, plan.discipline);
  const outdoor = history.filter(ride => ride.terrain !== "indoor" && ride.conditions !== "affected");
  const evidence = distanceTarget ? outdoor : history;
  if (!evidence.length) {
    const reference = distanceTarget && Number(plan.referenceDistance) > 0
      ? `Ton repère initial de ${numberLabel(plan.referenceDistance)} km est bien enregistré, mais il reste déclaratif.`
      : "Aucune sortie réelle n’est encore enregistrée dans ton carnet.";
    return {status: "unknown", title: "Première sortie à confirmer", text: `${reference} Valide une première sortie pour que Cadencio estime ton cap sans tirer de conclusion trop tôt.`};
  }
  const actual = Math.max(0, ...evidence.map(valueOf));
  const remaining = plan.weeks.filter(week => week.endDate >= today).flatMap(week => week.sessions);
  const done = new Set(activities.map(ride => ride.sessionId));
  const scheduled = Math.max(0, ...remaining.filter(session => session.kind === "ride" && !plan.missed?.includes(session.id) && !done.has(session.id)).map(session => session.duration));
  const rate = (outdoor.length >= 2 ? weightedSpeed(outdoor) : null) || plan.referenceSpeed;
  if (distanceTarget && !rate && actual < target.value) return {status: "unknown", title: "Repère de vitesse manquant", text: "Ajoute deux sorties en extérieur ou une vitesse habituelle pour estimer la distance visée."};
  const referenceMinutes = Math.max(plan.referenceMinutes || 0, ...evidence.map(ride => Number(ride.duration)), 0);
  const penalty = ["fatigue", "effort_speed", "slow_twice"].includes(plan.feedback?.signal) ? 5 : 0;
  const projection = Math.max(0, scheduled - penalty);
  const estimated = distanceTarget ? Math.floor(projection * rate / 60 * (projection > referenceMinutes ? 0.9 : 1)) : projection;
  const declared = distanceTarget ? Number(plan.referenceDistance) || 0 : Number(plan.referenceMinutes) || 0;
  const capacity = Math.max(actual, declared, estimated);
  const unit = distanceTarget ? "km" : "min";
  const detail = `À cette échéance, tes repères donnent environ ${numberLabel(capacity)} ${unit} pour ${numberLabel(target.value)} ${unit} visés.`;
  if (target.value > capacity) return {status: "out", title: "Hors de portée au rythme actuel", text: `${detail} Vise un cap intermédiaire ou décale l’échéance si tu peux aussi dégager des créneaux adaptés.`};
  return {status: "possible", title: "Objectif envisageable", text: `${detail} L’estimation peut évoluer avec tes prochaines sorties et les conditions du jour.`};
}

export function refreshProgram(plan, activities = [], now = new Date(), schedule = {}) {
  if (!plan?.startDate || !Array.isArray(plan.weeks)) return plan;
  const today = parisDate(now);
  const next = {...plan, ...feedback(plan, activities, today, schedule)};
  return {...next, readiness: readiness(next, activities, today)};
}

export function feedbackText(signal) {
  return ({breathing_unusual: "Tu as signalé une respiration inhabituelle. La prochaine séance est allégée. Ne reprends pas un effort soutenu si la gêne continue.",
    breathing_hard: "Ta respiration était plus difficile que prévu. La prochaine séance reste facile pour retrouver un effort contrôlé.",
    fatigue: "Tu as indiqué de la fatigue après ta sortie. La prochaine séance privilégie la récupération.",
    effort_speed: "L’effort était plus difficile et la vitesse a baissé sur des parcours comparables.",
    effort: "L’effort était plus difficile que prévu. La prochaine sortie reste facile.",
    slow_twice: "Deux sorties comparables en retrait invitent à alléger la prochaine séance.",
    slow_once: "La vitesse a baissé sur une sortie comparable. La durée reste stable en attendant un autre repère.",
    easy_twice: "Deux sorties faciles permettent d’envisager cinq minutes d’endurance supplémentaires, dans le temps disponible.",
    steady: "Tes derniers retours invitent à garder le programme actuel.",
    pending: "Enregistre une sortie et indique ton ressenti pour personnaliser les prochaines séances."})[signal] || "";
}
