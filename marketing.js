const preferenceKey = "cadencio-campaign-permission";
const visitKey = "cadencio-campaign-visit";
const allowedSources = new Set(["google", "instagram", "strava", "club"]);
const allowedCampaigns = new Set(["recherche_velo", "sorties_longues", "lancement", "club_pilote"]);

export function campaignFields(source, campaign) {
  return allowedSources.has(source) && allowedCampaigns.has(campaign) ? {source, campaign} : null;
}

export function getCampaign() {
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
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(campaign)
  });
  if (response.ok && localStorage.getItem(preferenceKey) === "yes") {
    sessionStorage.setItem(visitKey, JSON.stringify(campaign));
  }
}

export function initCampaignPreferences() {
  const dialog = document.getElementById("preferences");
  if (!dialog) return;
  document.querySelectorAll("[data-campaign-preferences],#open-preferences").forEach(button => {
    button.addEventListener("click", () => {
      dialog.returnValue = "";
      dialog.showModal();
    });
  });
  dialog.addEventListener("close", () => {
    if (!["yes", "no"].includes(dialog.returnValue)) return;
    localStorage.setItem(preferenceKey, dialog.returnValue);
    if (dialog.returnValue === "no") sessionStorage.removeItem(visitKey);
    if (dialog.returnValue === "yes") recordLandingVisit().catch(() => {});
  });
  if (location.pathname === "/") recordLandingVisit().catch(() => {});
}
