# Lancement de Cadencio

## Première diffusion

Commence avec des publications organiques et des clubs cyclistes. La page d’arrivée donne à voir l’adaptation avant l’inscription. Envoie les liens ci-dessous sur le domaine public une fois le parcours d’inscription vérifié.

| Canal | URL à compléter avec le domaine public |
| --- | --- |
| Instagram | `/?utm_source=instagram&utm_medium=social&utm_campaign=lancement#exemple` |
| Groupe ou club Strava | `/?utm_source=strava&utm_medium=community&utm_campaign=lancement#exemple` |
| Club pilote ou vélociste | `/?utm_source=club&utm_medium=partner&utm_campaign=club_pilote#exemple` |
| Google Ads, plan vélo | `/?utm_source=google&utm_medium=cpc&utm_campaign=recherche_velo` |
| Google Ads, endurance | `/?utm_source=google&utm_medium=cpc&utm_campaign=sorties_longues` |

**Publication courte**

> Ton plan vélo devrait-il changer après une sortie plus difficile que prévu ? Dans Cadencio, tu fixes un objectif, puis tes sorties et ton ressenti aident à ajuster la prochaine séance. Essaie l’exemple interactif avant de créer ton premier programme gratuit.

**Message pour un club qui souhaite présenter l’outil à ses membres**

> Bonjour, Cadencio aide les cyclistes à préparer un cap avec un programme de séances détaillées. Chaque sortie peut être enregistrée avec sa distance, sa durée et son ressenti. Est-ce que quelques membres souhaiteraient tester le premier programme et nous dire où le suivi pourrait être amélioré ?

## Google Ads

Le fichier `google-ads.csv` fournit deux annonces responsives et leurs mots-clés de départ. Remplace `https://exemple.fr` par l’adresse publique et reporte les annonces dans deux groupes de la même campagne Réseau de Recherche. Le fichier sert de fiche de saisie. Vérifie la zone francophone à couvrir et le budget dans le compte Google Ads avant toute activation.

- **Plan vélo** vise les recherches sur la construction d’un programme.
- **Endurance** vise les recherches sur la préparation de sorties longues.
- **Exclusions initiales à valider** Spinning, exerciseur, réparation, emplois, moto.
- **Mesure du résultat** Compare les visites consenties et les profils finalisés pour chaque campagne. La part de visiteurs ayant accepté la mesure influence les chiffres.
- **Création** Réutilise le visuel `assets/hero.webp` pour présenter le site et renvoie vers la démonstration.

Les titres et descriptions du fichier respectent les limites de 30 et 90 caractères des annonces responsives. [Format Google Ads](https://support.google.com/google-ads/answer/17092074?hl=fr).

## Lire les résultats

La table `campaign_daily` regroupe les compteurs par jour, source et campagne. Les inscriptions sont comptées à la finalisation du profil. Ce sont des mesures internes partielles, car elles dépendent de l’accord du visiteur.

```sql
SELECT source, campaign, SUM(visits) AS visites, SUM(onboardings) AS profils
FROM campaign_daily
WHERE day >= date('now', '-30 days')
GROUP BY source, campaign
ORDER BY profils DESC, visites DESC;
```

Aucun pixel publicitaire n’est chargé. Le réglage de mesure est disponible dans le pied de page et la page de confidentialité. [Règles de consentement CNIL](https://www.cnil.fr/fr/cookies-et-autres-traceurs/que-dit-la-loi).

## Emplacement sponsor

Un vélociste ou un organisateur de randonnée peut réserver le bandeau « Publicité » affiché sur l’accueil des comptes gratuits. Pour afficher le bandeau, configure `PUBLIC_SPONSOR_NAME`, `PUBLIC_SPONSOR_DESCRIPTION` et `PUBLIC_SPONSOR_URL` après accord avec le partenaire. Le lien est identique pour tous les comptes gratuits.

Pour AdSense, l’ouverture impliquerait l’examen du domaine par Google et la configuration du consentement applicable au format publicitaire. [Examen du site AdSense](https://support.google.com/adsense/answer/12169212?hl=fr) · [Exigences de consentement Google](https://support.google.com/adsense/answer/13554116).
