# Mettre Cadencio en ligne avec Cloudflare Pages

Le dépôt contient les sources et le Worker Cloudflare déjà compilé dans `_worker.js`. La configuration Pages existante peut donc conserver le préréglage **None**, la commande de build `exit 0` et le dossier de sortie `.`.

## 1. Créer la base privée

Crée une base Cloudflare D1, puis ajoute-la au projet Pages avec le nom de liaison exact `DB`. Applique les migrations dans l’ordre.

```sh
npx wrangler d1 execute NOM_DE_LA_BASE --remote --file drizzle/0000_cadencio.sql
npx wrangler d1 execute NOM_DE_LA_BASE --remote --file drizzle/0001_checkout.sql
npx wrangler d1 execute NOM_DE_LA_BASE --remote --file drizzle/0002_training_calendar.sql
npx wrangler d1 execute NOM_DE_LA_BASE --remote --file drizzle/0003_account_access.sql
```

Sur une base déjà utilisée, sauvegarde-la et applique uniquement les migrations qui ne l’ont pas encore été. Ne rejoue pas un fichier SQL déjà appliqué.

## 2. Activer les comptes par e-mail et mot de passe

Ajoute ces variables dans **Workers & Pages → ton projet → Settings → Variables and Secrets**.

| Nom | Type | Valeur |
| --- | --- | --- |
| `AUTH_MODE` | texte | `email` |
| `SITE_ORIGIN` | texte | l’adresse HTTPS finale, sans chemin |
| `SITE_PUBLIC` | texte | `1` quand le site peut être indexé |
| `MAIL_FROM` | texte | l’expéditeur validé chez Resend |
| `RESEND_API_KEY` | secret | clé API Resend |
| `RATE_LIMIT_SECRET` | secret | valeur aléatoire longue |
| `PUBLIC_OPERATOR_NAME` | texte | nom du responsable du site |
| `PUBLIC_OPERATOR_EMAIL` | texte | adresse de contact |

Le premier formulaire demande l’e-mail et un mot de passe. Cadencio envoie ensuite un lien pour confirmer l’adresse. Les connexions suivantes utilisent l’e-mail et le mot de passe. La récupération crée un lien temporaire qui invalide les anciennes sessions.

Les mots de passe restent dans D1 sous forme d’empreintes PBKDF2-SHA512 salées. Aucun mot de passe lisible, fichier de mots de passe ou secret n’est présent dans GitHub ou envoyé au navigateur.

## 3. Télécharger la liste des utilisateurs

Ajoute `ADMIN_EXPORT_SECRET` comme secret Cloudflare d’au moins 32 caractères. L’export ne contient aucune empreinte de mot de passe, note sportive, session ou autorisation externe.

```powershell
$headers = @{ Authorization = "Bearer VOTRE_SECRET_ADMIN_LONG" }
Invoke-WebRequest -Uri "https://votre-domaine.fr/api/admin/users.csv" -Headers $headers -OutFile "cadencio-utilisateurs.csv"
```

Le fichier CSV contient l’e-mail, le prénom ou pseudo, la pratique, le niveau, les disponibilités, l’objectif, le nombre d’activités et l’offre actuelle.

## 4. Préparer Google AdSense

Le bandeau publicitaire est visible dans l’offre gratuite avant l’activation et indique son futur emplacement. Quand ton compte AdSense et ton bloc responsive sont prêts, ajoute les variables suivantes.

| Nom | Exemple |
| --- | --- |
| `PUBLIC_ADSENSE_CLIENT` | `ca-pub-1234567890123456` |
| `PUBLIC_ADSENSE_SLOT` | `1234567890` |
| `PUBLIC_ADSENSE_ENABLED` | `1` |

Cadencio génère alors `/ads.txt`, charge le script officiel AdSense dans le bandeau et masque l’annonce pour Premium. Configure aussi la plateforme de gestion du consentement demandée par Google pour les visiteurs concernés, puis contrôle le domaine depuis AdSense avant d’activer la variable.

Tu peux utiliser un partenaire direct avec `PUBLIC_SPONSOR_NAME`, `PUBLIC_SPONSOR_DESCRIPTION` et `PUBLIC_SPONSOR_URL`. Le partenaire direct prend la place d’AdSense.

## 5. Vérifier le premier déploiement

1. Vérifie que le déploiement Git Cloudflare utilise bien la branche `main` et le dossier `.`.
2. Vérifie la liaison D1 `DB` et les quatre migrations.
3. Ouvre `/inscription`, crée un compte et confirme l’e-mail réel.
4. Déconnecte-toi, puis reconnecte-toi avec le mot de passe.
5. Ajoute une sortie, actualise la page et vérifie qu’elle reste présente.
6. Télécharge l’export administrateur avec PowerShell.
7. Quand AdSense est activé, ouvre `/ads.txt` et contrôle le bandeau sur téléphone et ordinateur.

Les réglages de Gemini, Strava, Stripe et d’un partenaire direct restent facultatifs et sont détaillés dans `README.md` et `.env.example`.
