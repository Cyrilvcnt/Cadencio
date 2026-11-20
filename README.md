# VéloPulse — version 1.0 (HTML, CSS et JavaScript séparés, sans Node.js)

Cette version peut être utilisée en local sans installer Node.js ni npm.

## Démarrer le site sur ton ordinateur

1. Décompresse le ZIP.
2. Ouvre le dossier `velopulse-site-v10`.
3. Double-clique sur `index.html`.
4. Le site s'ouvre dans ton navigateur.

Le code est maintenant séparé pour que tu puisses le consulter et le modifier facilement :
- `index.html` : la structure et le contenu des pages ;
- `style.css` : les couleurs, espacements, tailles et mise en page ;
- `script.js` : les interactions, comptes locaux, programmes, objectifs, activités et sauvegardes ;
- `assets/` : les images utilisées sur le site ;
- `functions/` : la fonction serveur utilisée pour la génération IA une fois le site publié sur Cloudflare Pages.

Les programmes de démonstration, les profils locaux, les activités, les objectifs et les statistiques fonctionnent dans le navigateur.

## Enregistrer les données dans un fichier sur l'ordinateur

1. Crée un compte ou connecte-toi à VéloPulse.
2. Pendant la création du profil, ou plus tard dans **Profil**, repère la zone **Fichier de données de VéloPulse**.
3. Clique sur **Choisir mon fichier de données** ou **Choisir / reconnecter le fichier**.
4. Dans la fenêtre qui s'ouvre, choisis l'emplacement et le nom `velopulse-donnees.json`, puis valide.
5. VéloPulse écrit dans ce fichier les données de tous les comptes connus dans ce navigateur. Les prochaines modifications enregistrées dans l'application mettent le fichier à jour automatiquement.

La mise à jour directe utilise l'API File System Access, disponible notamment dans les versions récentes de Chrome et Edge. Le navigateur peut redemander l'autorisation après sa fermeture : dans ce cas, ouvre **Profil** et clique sur **Choisir / reconnecter le fichier**. L'accès au fichier n'est jamais accordé sans ton action.

Si ton navigateur ne prend pas en charge cette fonction, utilise **Télécharger une copie** : cela crée un fichier JSON à télécharger manuellement après tes changements. Firefox et Safari ne prennent actuellement pas en charge `showSaveFilePicker()`. Voir la compatibilité navigateur dans la documentation MDN : https://developer.mozilla.org/fr/docs/Web/API/Window/showSaveFilePicker

### Ce que contient le fichier

Le fichier regroupe, compte par compte : l'adresse e-mail, le profil, les préférences d'entraînement, les objectifs, les programmes, les séances validées, les activités et les statistiques enregistrées. **Les mots de passe et leurs empreintes cryptographiques ne sont pas copiés dans le fichier.** Le fichier est une sauvegarde lisible, pas un système de connexion à un autre ordinateur.

Garde ce fichier dans un emplacement privé, ne le publie pas et ne le partage pas : il contient des informations personnelles sur les profils et les activités.

## Important sur les comptes

Le compte de cette version est un **compte local de démonstration**. L'adresse e-mail, un sel et une empreinte du mot de passe sont conservés dans le stockage local du navigateur ; le mot de passe en clair n'est pas enregistré. Les données restent aussi dans le navigateur en plus du fichier JSON. Cela ne constitue pas une authentification sécurisée pour un site public : les comptes ne se synchronisent pas entre appareils et peuvent être effacés avec les données du navigateur.

La zone **Mes sauvegardes** du profil permet également de télécharger une sauvegarde du compte actif ou de restaurer une sauvegarde de ce compte.

## Génération IA facultative (sans Node.js sur ton PC)

Le ZIP contient une fonction Cloudflare Pages dans `functions/api/generate-plan.js`. Elle appelle Gemini côté serveur. La clé reste dans les secrets Cloudflare et n'est jamais écrite dans `index.html`.

Pour tester localement en double-cliquant sur `index.html`, la génération utilise le programme de démonstration. L'appel IA ne fonctionnera qu'une fois le site publié sur une plateforme qui exécute les fonctions Cloudflare Pages.

Configuration à faire avec un parent ou un adulte responsable (aucun Node.js n'est requis sur ton PC) :

1. Créer un dépôt GitHub privé et y ajouter le contenu du dossier à la racine : `index.html`, `assets/`, `functions/`, `README.md` et `CHANGELOG.md`.
2. Dans Cloudflare, ouvrir **Workers & Pages > Create application > Pages > Connect to Git** et sélectionner ce dépôt.
3. Choisir le préréglage **None**. Pour un site HTML sans compilation, utiliser la commande de build `exit 0` et le dossier de sortie `.`.
4. Dans les paramètres du projet Pages, ajouter une variable secrète nommée `GEMINI_API_KEY` avec la clé Gemini.
5. Relancer le déploiement. La route `/api/generate-plan` sera alors disponible.

Attention : ne mets jamais la clé API dans le code du site, dans un fichier public ou dans un dépôt Git. Ne partage pas la clé. Un adulte doit gérer le compte API et la facturation éventuelle ; ne crée pas de compte en déclarant un âge inexact. Les quotas gratuits et les conditions du fournisseur peuvent changer.

## Améliorations de cette version

- Ajout d'un fichier JSON regroupant les données de tous les comptes utilisés dans le navigateur.
- Mise à jour automatique du fichier après les sauvegardes de l'application, lorsque le navigateur autorise l'accès direct aux fichiers.
- Mémorisation locale de l'autorisation de fichier pour éviter de devoir le sélectionner à chaque fois ; une nouvelle autorisation peut être demandée par le navigateur.
- Téléchargement JSON de secours si l'API d'accès aux fichiers n'est pas disponible.
- Les mots de passe et leurs empreintes ne sont pas inclus dans le fichier de données.
- Maintien des comptes locaux, de la sauvegarde/restauration, du programme flexible, du Jour J, des activités et du ressenti.
- Fonctionnement local sans Node.js.

## Limites avant une mise en ligne publique

Le mode local n'est pas un système de comptes en ligne. Le fichier JSON n'est pas chiffré ; garde-le privé. Avant d'ouvrir VéloPulse à d'autres personnes, il faudra remplacer les comptes locaux par une authentification et une base de données adaptées, ajouter une politique de confidentialité, des fonctions de suppression/export des données, des protections anti-abus et vérifier les conditions des fournisseurs d'IA. Le générateur propose des indications générales : il ne remplace pas les conseils d'un entraîneur ou d'un professionnel de santé. Les sensations, la récupération et la sécurité passent avant le programme.

## Sources utiles

- Compatibilité et sécurité de `showSaveFilePicker()` : https://developer.mozilla.org/fr/docs/Web/API/Window/showSaveFilePicker
- Documentation Cloudflare Pages Functions : https://developers.cloudflare.com/pages/functions/
- Tarifs et quotas Gemini API : https://ai.google.dev/gemini-api/docs/pricing


## Ajustement visuel de la version 0.9

- Remplacement du visuel de course par une illustration minimaliste de parcours cycliste, avec route sinueuse, repères et reliefs verts.
- L’image est stockée localement dans `assets/velopulse-route.webp` et chargée avec un chemin relatif pour rester visible lorsque `index.html` est ouvert directement depuis le dossier extrait.


## Organisation du code — V10

Le HTML, le CSS et le JavaScript sont dans trois fichiers distincts. Pour modifier l'apparence, travaille dans `style.css`. Pour modifier la structure des pages, travaille dans `index.html`. Pour comprendre les interactions et la logique de l'application, consulte `script.js`. Les fichiers `assets/` et `functions/` doivent rester à leur place pour ne pas casser les images ou la génération IA hébergée.

La barre latérale dispose maintenant d'un défilement indépendant lorsque la hauteur de l'écran est trop petite : le bloc Premium et le profil ne sont plus écrasés ou coupés. Sur mobile, la barre de navigation basse garde son fonctionnement.
