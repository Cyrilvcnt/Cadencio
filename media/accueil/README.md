# Vidéo de la page d’accueil

1. Dans ton logiciel de montage, choisis un projet horizontal **16:9**. Exporte **8 à 15 secondes** en **MP4 (H.264)**, sans son, en **1280 × 720** ou **1920 × 1080**. Vise un fichier de moins de **5 Mo** et garde-le sous **25 Mo** pour pouvoir passer par GitHub et Cloudflare Pages.
2. Libère la partie gauche pour le titre et garde le sujet près du centre, légèrement à droite. Sur téléphone, les côtés sont recadrés. Si ta prise de vue est verticale (9:16), place-la dans le projet 16:9 et ajuste le cadrage à la main. Si le sujet est trop coupé, utilise une prise horizontale.
3. Nomme la vidéo `hero.mp4`. Exporte une image fixe du montage au format WebP et nomme-la `hero-poster.webp`. Le site utilise cette image avant la lecture et pour les personnes qui préfèrent limiter les animations.
4. Dans ce dossier GitHub, clique sur **Add file → Upload files**. Ajoute les deux fichiers ensemble, puis clique sur **Commit changes** sur la branche `main`.
5. Attends que le déploiement de production soit terminé dans Cloudflare Pages, puis recharge [cadencio.eu](https://cadencio.eu/) sur ordinateur et téléphone. Le site affiche automatiquement la vidéo quand les deux fichiers sont présents. Tu retrouveras le bandeau bleu avec la carte « Vidéo en préparation » si tu retires les deux fichiers du dossier.
