# Cadencio V16

Cadencio est un carnet d’entraînement vélo. L’offre gratuite inclut le premier programme, son adaptation, la planification des séances, un objectif actif et un mois d’historique détaillé. Les comptes ayant déjà davantage de données les conservent. Premium ajoute les cycles supplémentaires, jusqu’à dix objectifs actifs, douze mois d’historique détaillé, les comparaisons, un bilan Gemini approfondi, les exports et un espace sans publicité.

## Installation sous Windows

1. Fais un clic droit sur le ZIP, choisis **Extraire tout**, puis ouvre le dossier intérieur qui contient `package.json`.
2. Double-clique sur `index.html` pour explorer la vitrine. La photo, les polices, le CSS et le JavaScript de présentation sont livrés avec des chemins relatifs. Le fichier classique `public-landing.js` contient les interactions de la vitrine.
3. Installe Node.js LTS 22.13 ou plus récent depuis [nodejs.org](https://nodejs.org/fr/download). Double-clique sur **LANCER-CADENCIO.cmd** pour démarrer l’application et ouvrir le navigateur. Tu peux aussi ouvrir PowerShell ou l’invite de commandes dans le dossier qui contient `package.json` et exécuter directement `node scripts/dev.mjs`.
4. Ouvre http://127.0.0.1:4173/. Conserve la fenêtre du serveur ouverte. Indique ton adresse e-mail puis utilise le lien de connexion affiché dans la page en mode local. Le premier lien crée le compte ; les suivants retrouvent le même carnet.
5. Arrête le serveur avec **Ctrl + C**. En cas de port déjà occupé, ferme la précédente instance ou utilise `node scripts/dev.mjs --port 4180`, puis ouvre http://127.0.0.1:4180/.

Le lancement local utilise les modules intégrés à Node.js. Le paquet téléchargé inclut déjà le script de présentation compilé. Pour reconstruire les fichiers après modification ou préparer un hébergement, lance ces commandes dans le même dossier.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
```

Le fichier **guide.html** contient le guide d’utilisation hors ligne.

## Inventaire de la V15 et changements

Les 12 tests de la V15 validaient la création du plan, la comparaison des vitesses, le regroupement des répétitions, le minuteur, les sessions par lien, l’isolation des comptes, les révisions concurrentes, le calendrier Premium et les webhooks Stripe simulés. Les sauvegardes, les objectifs, la saisie manuelle et le tableau de bord existaient déjà. L’interface utilisait une navigation sombre et verte. Le calendrier était enfoui dans Premium, l’onboarding tenait sur un seul formulaire et le retrait d’un objectif était immédiat. Le bouton Strava expliquait seulement une recopie manuelle.

La V16 introduit une identité alpine bleu encre, cobalt et mandarine. Le tableau de bord montre la prochaine séance, les dates placées, l’activité réelle et le cap personnel. Le calendrier semaine/mois et le déplacement des séances passent dans l’offre gratuite. Une séance peut rester libre, être déplacée, réalisée avec une sortie associée ou indiquée comme non réalisée. Les cycles gardent leur historique lors des mises à jour. La page Objectifs permet de modifier, terminer, rouvrir et supprimer avec confirmation. Les graphiques et les comparaisons utilisent les données du compte.

## Comptes, stockage et sauvegardes

| Environnement | Identité | Stockage |
| --- | --- | --- |
| Aperçu privé Sites | Identité ChatGPT fournie par la plateforme | Base Cloudflare D1 du site |
| Hébergement autonome | Adresse confirmée par un lien de connexion temporaire | Base D1 reliée à cet hébergement |
| Serveur sur ordinateur | Même système de compte, liens d’essai affichés localement | Fichier `.local-data/cadencio.sqlite` |
| Ancienne V13 | Compte créé dans le navigateur d’origine | Ancien stockage local du navigateur |

La migration `0003_account_access.sql` est additive. Les identifiants des utilisateurs, les données sportives et les abonnements présents en V15 sont conservés. Cadencio n’utilise plus ses colonnes historiques liées aux mots de passe : les anciennes empreintes sont effacées lors de la prochaine demande de lien. Un cookie HttpOnly et une empreinte de jeton côté serveur identifient la session. Les liens expirent après 15 minutes et sont utilisables une seule fois ; les sessions autonomes expirent après 30 jours.

Aucun mot de passe n’est demandé, enregistré ou exporté. La base D1 conserve seulement l’adresse e-mail, les jetons temporaires sous forme d’empreinte, les sessions et les données du carnet.

### Export administrateur des utilisateurs

Définis un secret Cloudflare `ADMIN_EXPORT_SECRET` d’au moins 32 caractères, différent des autres secrets. L’URL `/api/admin/users.csv` produit un fichier CSV contenant les adresses e-mail, le profil d’entraînement, le nombre d’activités et l’offre actuelle. Elle exclut les empreintes de mots de passe, les notes sportives, les jetons de session et les jetons Strava. Le téléchargement exige l’en-tête HTTP `Authorization: Bearer` et il est limité à dix demandes par quart d’heure.

Sous PowerShell, utilise cette commande en remplaçant le domaine et le secret.

```powershell
$headers = @{ Authorization = "Bearer VOTRE_SECRET_ADMIN_LONG" }
Invoke-WebRequest -Uri "https://votre-domaine.fr/api/admin/users.csv" -Headers $headers -OutFile "cadencio-utilisateurs.csv"
```

Dans D1, `training_accounts` contient profil, cycle, archives, séances datées, sorties et objectifs par utilisateur. Une vérification de révision protège les modifications entre appareils. Le volume total des données d’entraînement est limité à 1,75 Mo par compte. Le navigateur conserve la session et, avec accord, les préférences liées aux campagnes. Effacer les cookies ferme la session. Sur le même serveur et avec la même identité, les données sont retrouvées après reconnexion. Pour V13, exporte depuis le navigateur d’origine avant d’effacer ses données.

**Profil → Mes sauvegardes** permet l’export et la restauration JSON. Exporte le carnet de destination avant de le remplacer. Pour importer aussi les mesures de fréquence cardiaque ou de calories, autorise leur conservation avant de restaurer. Le JSON ne contient aucun identifiant de connexion, jeton de service ou autorisation Premium. Pour une sauvegarde locale de tous les comptes, arrête le serveur et copie tout le dossier `.local-data`. Restaure le dossier au même emplacement serveur arrêté. Pour un hébergement D1 que tu administres, exporte avant migration avec `npx wrangler d1 export NOM_DE_BASE --remote --output sauvegarde.sql`. Restaure et vérifie d’abord cette copie dans une base distincte.

## Essai Premium et droits existants

En V15, `PREMIUM_PREVIEW=1` ouvrait automatiquement les outils. En V16, ce réglage rend seulement disponible un bouton d’essai dans l’aperçu privé ou sur le serveur local de test. Le bouton **Essayer les outils pendant 1 h** ouvre un essai identifié. **Quitter l’aperçu**, la déconnexion et l’expiration le ferment. Un nouveau compte est gratuit. Les droits vérifiés des abonnements réels existants restent distincts du test. Pour afficher le bouton chez toi, utilise `node scripts/dev.mjs --premium-preview`. Le serveur de développement doit rester sur ton ordinateur, car il y affiche les liens de vérification.

## Programme et conseils

Le programme tient compte du niveau, du temps disponible, de la fréquence, du cap et de la date éventuelle. Les cycles couvrent au maximum seize semaines. Pour une échéance plus lointaine, choisis un cap intermédiaire. Les phases de travail et de récupération sont chronométrées individuellement, avec une présentation groupée pour les répétitions identiques. On peut rouler à l’aide de son souffle et de son ressenti.

Le moteur Cadencio utilise le ressenti et la respiration perçue déclarés pour ajuster une prochaine sortie. Il compare les vitesses quand au moins trois sorties antérieures, sur une période de 90 jours, sont comparables en pratique, durée, terrain et conditions. Il tient compte de baisses répétées, de retours faciles successifs ou d’une respiration signalée comme inhabituelle. Le bilan du cap distingue cible atteinte, objectif envisageable, repères insuffisants et cap hors de portée au rythme actuel. Il s’agit d’une estimation. La durée réellement roulée et la distance renseignée servent au calcul de la vitesse moyenne. Une sortie dont la distance est inconnue reste enregistrable avec son temps et son ressenti.

Dans **Mon programme → Adapter mes disponibilités**, le premier clic calcule un aperçu chiffré des changements. La confirmation adapte les séances libres à venir et archive le plan précédent. Les séances déjà datées ou réalisées gardent leur place. La création d’un nouveau cycle Premium demande également confirmation.

## Hébergement autonome sans ChatGPT

Le partage du site privé se règle dans Sites. Pour proposer des comptes Cadencio autonomes sur ton domaine, déploie ce projet dans Cloudflare Pages avec le Worker fourni.

1. Dans ton compte Cloudflare, crée le projet Pages et une base D1 dédiée. Relie-la au Worker avec le nom de liaison `DB`. Pour une base neuve, applique les quatre fichiers de `drizzle/` dans l’ordre, avec `npx wrangler d1 execute NOM_DE_BASE --remote --file drizzle/NOM_DU_FICHIER.sql`. Sur une V15 existante, applique uniquement la nouvelle migration après sauvegarde. Les fichiers déjà appliqués ne doivent pas être rejoués.
2. Configure `AUTH_MODE=email`, `SITE_ORIGIN` avec l’adresse HTTPS du site, `MAIL_FROM` avec l’expéditeur validé chez Resend, et les secrets `RESEND_API_KEY` et `RATE_LIMIT_SECRET`. Utilise un secret aléatoire long pour les limites par adresse IP. Les variables de production se règlent sur l’hébergement. Le fichier `.env.example` sert d’inventaire. Le serveur local garde ses propres valeurs de test. La connexion autonome fonctionne uniquement par lien e-mail.
3. Utilise `npm run build` et le répertoire de sortie `dist/pages`. En déploiement direct, utilise `npx wrangler pages deploy dist/pages --project-name NOM_DU_PROJET`. Le mode `AUTH_MODE=sites` est réservé à la passerelle Sites de confiance.
4. Configure le responsable dans `PUBLIC_OPERATOR_NAME`, l’adresse administrative dans `PUBLIC_OPERATOR_EMAIL` et l’adresse visible dans `PUBLIC_CONTACT_EMAIL` (`contact@cadencio.eu`). Complète les documents d’exploitation et teste la création puis la reconnexion par e-mail depuis une boîte réelle. Active `SITE_PUBLIC=1` pour permettre l’indexation du domaine final.

Les identités Sites et e-mail sont distinctes, même avec une adresse identique. Pour transférer ton carnet entre elles, utilise la sauvegarde JSON depuis le profil.

## Connexion Strava facultative

La vue gratuite consulte à la demande les sorties vélo des 30 derniers jours, dans la limite des 300 dernières activités renvoyées. Elle demande `activity:read` et respecte les activités accessibles avec ce consentement. Les sorties « Moi uniquement » nécessiteraient une autorisation plus large. La vue déduplique par identifiant Strava et date la dernière lecture. Aucune activité API n’est copiée dans l’historique, les graphiques, Gemini ou les exports Cadencio. Le serveur conserve seulement le lien d’autorisation, ses dates et les jetons chiffrés AES-GCM. Une déconnexion révoque le jeton chez Strava. L’ajout manuel reste disponible.

1. Depuis le compte Strava du propriétaire, crée une application dans les [paramètres API](https://www.strava.com/settings/api). La création nécessite un abonnement développeur éligible chez Strava. Déclare ton domaine HTTPS de rappel. Le retour OAuth de Cadencio est `https://TON-DOMAINE/auth/strava`.
2. Ajoute les secrets serveur `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` et `STRAVA_TOKEN_KEY`. Pour générer la clé AES de 32 octets, utilise `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Conserve-la dans le gestionnaire de secrets de l’hébergeur. Changer cette clé exige de gérer les liaisons existantes.
3. Sur ton domaine autonome, connecte d’abord le compte développeur depuis **Profil → Activités Strava**. Essaye une lecture puis une révocation. Strava limite initialement la capacité de l’application. Le tableau de bord permet une extension jusqu’à dix athlètes, puis Strava examine les demandes plus larges.
4. Pour recevoir aussi les révocations initiées dans Strava, configure `STRAVA_CALLBACK_KEY` et `STRAVA_VERIFY_TOKEN` avec deux secrets aléatoires distincts de 32 caractères minimum. Enregistre auprès de Strava un abonnement webhook au rappel HTTPS public `/notifications/strava/VALEUR_DE_STRAVA_CALLBACK_KEY`, avec le jeton de vérification. Renseigne l’identifiant retourné dans `STRAVA_SUBSCRIPTION_ID`. La route confirme le challenge et retire la liaison lors d’un événement de révocation valide. Aucune donnée de sortie n’est conservée après la consultation.

[Guide de démarrage](https://developers.strava.com/docs/getting-started/) · [OAuth](https://developers.strava.com/docs/authentication/) · [Quotas et capacité](https://developers.strava.com/docs/rate-limits/) · [Webhooks](https://developers.strava.com/docs/webhooks/) · [Règles officielles d’utilisation](https://www.strava.com/legal/api_policy).

## Gemini, Stripe et publicité

**Gemini.** En production, une clé secrète `GEMINI_API_KEY` valide est nécessaire pour créer un programme. Cadencio utilise `gemini-3.5-flash-lite` par défaut pour les offres gratuite et Premium. `GEMINI_MODEL` peut sélectionner l’un des trois modèles Flash-Lite pris en charge, mais une ancienne valeur non-Lite est ignorée. Si le modèle choisi atteint son quota, devient indisponible ou rencontre une panne temporaire, le serveur essaie successivement les autres modèles de la chaîne `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` et `gemini-2.5-flash-lite`. Le modèle disponible personnalise chaque séance à partir du profil sportif complet et de l’objectif, dans un canevas de calendrier et de durées verrouillé par Cadencio. La création est annulée si tous les modèles sont indisponibles ou renvoient un programme incomplet : aucun repli silencieux n’est présenté comme une création IA. La même chaîne répond ensuite aux questions limitées au programme. Le serveur transmet un contexte réduit sans identité, notes libres, mesures physiologiques brutes ni données Strava. L’écran Programme teste réellement l’appel Google et indique le modèle Flash-Lite qui a répondu. Le coût dépend du modèle, du tarif et de ton quota Google. [Tarifs Gemini](https://ai.google.dev/gemini-api/docs/pricing).

**Stripe.** `BILLING_MODE=off` garde les ventes fermées. Pour le bac à sable, crée un prix récurrent, active le portail client et configure `BILLING_MODE=test`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` et `STRIPE_WEBHOOK_SECRET`. Enregistre `/api/stripe/webhook` pour `checkout.session.completed` et `customer.subscription.created`, `updated`, `deleted`. La signature et le statut relu chez Stripe déterminent l’accès. Le passage au paiement réel se fait après tes démarches de commercialisation et la validation de ton compte marchand. [Configuration Stripe](https://docs.stripe.com/get-started/account/set-up).

**Publicité.** L’offre gratuite prévoit un bandeau clairement identifié sur le tableau de bord et un emplacement intégré sur les pages Programme, Progression, Activités et Calendrier. Une seule annonce est visible sur la page active et les emplacements secondaires ne s’affichent qu’après la configuration AdSense. Aucun format publicitaire maison ne recouvre l’interface. Pour Google AdSense, crée d’abord ton compte et ton bloc responsive, puis configure `PUBLIC_ADSENSE_CLIENT` avec la valeur `ca-pub-…`, `PUBLIC_ADSENSE_SLOT` avec l’identifiant numérique du bloc et enfin `PUBLIC_ADSENSE_ENABLED=1`. Les membres Premium ne reçoivent aucune annonce. Pour un format plein écran occasionnel, utilise uniquement les annonces Vignette officielles dans Auto ads avec une fréquence raisonnable (par exemple 10 minutes). La configuration Google doit également inclure le recueil du consentement requis pour tes visiteurs, notamment avec une plateforme de gestion du consentement certifiée par Google dans l’Espace économique européen. Vérifie le fichier `ads.txt` demandé par AdSense sur ton domaine avant activation. [Préparer le consentement AdSense](https://support.google.com/adsense/answer/13554116)

Le même espace peut afficher un partenaire direct avec `PUBLIC_SPONSOR_NAME`, `PUBLIC_SPONSOR_DESCRIPTION` et `PUBLIC_SPONSOR_URL`. Un partenaire direct configuré prend la place du bloc AdSense. L’attribution des campagnes demande le consentement. Aucune campagne achetée ou diffusion externe n’est déclenchée par l’installation.
