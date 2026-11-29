# Mode d'emploi : projeter des vidéos sur des surfaces avec le Raspberry Pi

Ce guide s'adresse à quelqu'un qui n'a **jamais fait de vidéo-mapping**. Pas besoin de connaître la vidéo : on explique chaque mot.

---

## 1. L'idée en 30 secondes

Le Raspberry Pi lit des vidéos et les envoie par câble HDMI vers un écran ou un vidéoprojecteur.

Au lieu d'afficher une vidéo en plein écran, on la met dans une ou plusieurs **fenêtres** (des rectangles). On peut ensuite **déformer** chaque fenêtre en tirant ses quatre coins, pour qu'elle colle exactement à une surface réelle : une vraie fenêtre, un cadre, une porte, un mur de travers…

Tout se règle depuis un navigateur web, sur un téléphone ou un ordinateur. Rien à installer sur ton appareil.

```
Ton téléphone / ordinateur ──(réseau)──► Raspberry Pi ──(câble HDMI)──► projecteur ──► tes surfaces
   page web de réglage                    lit les vidéos
```

---

## 2. Ce qu'il te faut

- Le **Raspberry Pi** (avec son alimentation et sa carte SD). Si le système n'est pas encore installé, voir le [README](../README.md).
- **1 ou 2 écrans / vidéoprojecteurs** HDMI. Le Pi 5 a deux petites prises *micro-HDMI* : il faut des câbles micro-HDMI vers HDMI.
- Le Pi et ton téléphone (ou ordinateur) sur **le même réseau** (Wi-Fi ou câble).
- Tes **vidéos**.

---

## 3. Allumer et se connecter

1. Branche d'abord les **écrans / projecteurs**, **puis** le Pi. (Le Pi détecte les écrans au démarrage.)
2. Attends environ une minute : le Pi démarre tout seul et prépare l'image de sortie.
3. Sur ton téléphone ou ordinateur, ouvre dans le navigateur :

   **`http://videopi1.local:3000/`**

   Si ça ne marche pas, remplace `videopi1.local` par l'adresse IP du Pi (tu la trouves dans la liste des appareils de ta box, ou dans la carte *Raspberry Pi* de la page une fois connecté), par exemple `http://192.168.1.25:3000/`.

4. Tu dois voir un badge orange **PORT 1** et un voyant vert **connected** en haut à gauche.

> Tout ce que tu règles est **enregistré automatiquement** et revient au prochain allumage.
> Si ton Pi porte un autre nom que `videopi1`, utilise ce nom à la place.

---

## 4. Visite de la page

| Où | Ce que c'est |
|---|---|
| **En-tête** | `▶ All` / `⏸ All` (tout lancer / tout mettre en pause), `Grid`, `Blackout`, `Mire`, `Open output` |
| **Grande zone noire (à gauche)** | L'**aperçu** de ce que le projecteur affiche. C'est là que tu déplaces et déformes tes fenêtres. Elle reste à l'écran quand tu fais défiler le panneau de droite. |
| **Sous l'aperçu** | **Zoom** (voir §7.12), l'interrupteur **Simple mode**, **Precision**, **Live video** et la taille du **Canvas** |
| **Panneau de droite, en 5 onglets** | Un seul onglet est affiché à la fois, pour que la page reste courte (le dernier onglet ouvert est retenu) : |
| &nbsp;&nbsp;↳ **Scenes & windows** | Tes **scènes** (§9), la liste de tes **fenêtres**, et les réglages de la fenêtre sélectionnée : *Playback*, *Source*, *Appearance*, *Mask*, *Geometry* |
| &nbsp;&nbsp;↳ **Simple mode** | Le lecteur plein écran, sans mapping (§7.9) |
| &nbsp;&nbsp;↳ **Media** | Ta bibliothèque de vidéos et de photos |
| &nbsp;&nbsp;↳ **Raspberry** | Température, IP, son, boutons Reboot / Shutdown (voir §12) |
| &nbsp;&nbsp;↳ **Experimental** | Les fonctions pas finies, éteintes par défaut : **Master / follower** (§10.c) et **Span** (§10.b) |

---

## 5. Le vocabulaire en clair

| Mot | Ce que ça veut dire |
|---|---|
| **Canevas** (*Canvas*) | La surface totale que le projecteur affiche. Sa taille en pixels doit être celle du projecteur : en général **1920 × 1080** (Full HD). |
| **Fenêtre** (*Window*) | Un rectangle qui contient une vidéo. Tu peux en avoir plusieurs, chacune avec sa vidéo. |
| **Keystone / déformation** | Tirer les 4 coins d'une fenêtre pour qu'elle colle à une surface, même de biais ou en perspective. |
| **Playlist** | La liste des vidéos qu'une fenêtre joue l'une après l'autre. |
| **Scène** | Une « photo » de ce qui joue et de l'apparence des fenêtres, qu'on rappelle d'un clic. |
| **Mire** | Un motif de test affiché dans une fenêtre pour la caler (quadrillage, barres de couleur…). |
| **Masque** (*Mask*) | Une forme qui découpe l'image d'une fenêtre : ce qui est hors de la forme n'est pas projeté (voir §7.11). |
| **Maître / suiveur** (*Master / follower*) | Une fenêtre « suiveuse » attend, puis démarre quand une fenêtre « maître » atteint un temps choisi (expérimental, voir §10.c). |
| **Blackout** | Noir total immédiat sur la sortie (utile si quelque chose se passe mal pendant un spectacle). |
| **Fit** | Comment la vidéo remplit sa fenêtre : recadrée, avec bandes noires, ou étirée. |
| **Port 1 / Port 2** | Les deux sorties HDMI du Pi. Chacune a sa propre page de réglage (voir §10). |

---

## 6. Préparer tes vidéos

Le Raspberry Pi 5 lit le format le plus courant (H.264) avec son processeur, pas avec une puce dédiée. Plusieurs grosses vidéos en même temps peuvent donc le faire saccader. La règle d'or :

> **Une vidéo ne doit pas être plus grande que la fenêtre qui l'affiche.**
> Une vidéo 4K dans une petite fenêtre gaspille de la puissance pour rien.

Réglages de départ conseillés :

- format **MP4** (codec **H.264**) ;
- **30 images par seconde** ;
- largeur proche de la taille réelle de la fenêtre sur le projecteur : **960 px** pour une fenêtre moyenne, **1280 px** pour une grande ;
- **sans son** si tu n'en as pas besoin.

Pour convertir une vidéo sur ton ordinateur (avec [ffmpeg](https://ffmpeg.org/)) :

```bash
ffmpeg -i ma_video.mov -vf "scale=960:-2,fps=30" -c:v libx264 -crf 23 -pix_fmt yuv420p -an ma_video.mp4
```

(`-an` retire le son ; enlève-le pour le garder.) Sans ligne de commande, le logiciel gratuit **HandBrake** fait la même chose avec un préréglage « Fast 720p30 ».

Ces valeurs sont des points de départ : surveille les saccades (§14) et ajuste.

---

## 7. Pas à pas : ta première projection

### 7.1 Envoyer une vidéo
Dans la carte **Media**, clique **⬆ Upload** et choisis tes fichiers (plusieurs d'un coup, c'est possible). Ils apparaissent dans la liste. Le **✕** à côté d'un fichier le supprime de la bibliothèque.

### 7.2 Créer une fenêtre
Clique **+ Add window** dans la carte *Windows*. Un rectangle orange apparaît dans l'aperçu. Dans le panneau en dessous, donne-lui un nom.

### 7.3 Mettre une vidéo dedans
Dans la section **Source** du panneau : choisis ta vidéo dans la liste déroulante, puis **Add**. Tu peux aussi coller l'adresse d'une vidéo sur internet (`http(s)://…`, en mp4 ou webm). Ajoute plusieurs vidéos pour faire une playlist.

### 7.4 Régler le canevas
Sous l'aperçu, le champ **Canvas** donne la taille de la sortie. Laisse **1920 × 1080** si ton projecteur est en Full HD. Sinon mets sa résolution réelle.

### 7.5 Caler la fenêtre avec la mire
C'est l'étape clé : aligner la fenêtre sur ta surface réelle.

1. Dans le panneau de la fenêtre, menu **Mire** → choisis **Grid only** (un quadrillage). Il apparaît sur le projecteur, par-dessus la vidéo.
2. **Déplacer** la fenêtre : glisse-la dans l'aperçu.
3. **Déformer** : glisse un des **4 ronds** aux coins jusqu'à ce que le coin projeté tombe sur le coin de ta surface.
4. **Agrandir / réduire** : molette de la souris, ou boutons **− Size / + Size**.
5. **Ajustement fin** : clique sur un rond puis utilise les **flèches du clavier** (avec **Maj** : pas de 10 pixels). Sans rond sélectionné, les flèches déplacent toute la fenêtre.
   **Mode précision** : quand l'aperçu est petit, un tout petit geste de souris déplace beaucoup. Maintiens **Cmd** (Mac) ou **Ctrl** pendant que tu glisses un rond ou une fenêtre : elle bouge environ **7 fois moins** que ta souris. Tu peux aussi cocher **Precision** sous l'aperçu pour rester dans ce mode. Tu peux enclencher ou relâcher la touche en plein glissement, sans saut.
6. **Centrer** la fenêtre : bouton **Center**. **Tout remettre droit** : bouton **Reset keystone**.

Astuce : tamise la lumière de la pièce et règle les coins **un par un**. Quand tout est bon, les lignes du quadrillage sont droites et les carrés ont l'air réguliers sur ta surface.

Dans la section **Geometry**, le menu **Aspect** (16:9, 4:3, 1:1…) fixe le format de la fenêtre. Choisis celui de ta vidéo pour qu'elle ne soit pas déformée.

**La case Ratio** (en haut du panneau de la fenêtre, cochée par défaut) garde ce format **pendant que tu déformes en perspective**. Sans elle, tirer un coin peut écraser ou étirer l'image sans que tu t'en aperçoives. Avec elle, le coin que tu tires **glisse vers la position la plus proche qui garde le bon format** : il ne suit donc pas toujours exactement la souris.

- Pour **tirer un coin librement**, maintiens **Alt** pendant que tu glisses, ou décoche Ratio.
- Ta surface réelle n'a pas le même format que ta vidéo (par exemple 4:3 pour une vidéo 16:9) ? Change d'abord **Aspect**, sinon un coin ne pourra pas atteindre le coin réel.
- En recochant Ratio sur une fenêtre déjà déformée, le programme redresse doucement la forme. Si elle est trop déformée, il refuse : **Reset keystone**, puis recommence.
- Le calcul suppose un projecteur « classique » (rapport de projection 1,3, axe au centre de l'image). C'est très juste pour une perspective modérée, approximatif pour une perspective extrême.

**Vidéos en portrait.** Une fenêtre a un seul format (son **Aspect**). Une vidéo verticale dans une fenêtre horizontale serait coupée en haut et en bas, et arriverait donc en paysage. Pour l'éviter :

- Quand tu ajoutes la **première vidéo** d'une fenêtre, le programme lit son format. Si la fenêtre est encore un rectangle droit, elle **prend le format de la vidéo** (portrait ou paysage) et garde à peu près la même surface. Un message sous la liste « Source » le confirme.
- Si tu avais déjà déformé la fenêtre (calage fait), il n'y touche pas : il te signale que l'image sera coupée et te propose **↺ Reset window**.
- Les formats **Aspect** en portrait (9:16, 3:4, 1:2) ne dépassent plus de l'écran.

**↺ Reset window** (section Geometry) : remise à zéro. La fenêtre redevient un **rectangle droit, centré, au format de la vidéo en cours** (ou à son format actuel s'il n'y a pas de vidéo). Utile quand tu as trop tripoté : tu repars de zéro. Ton calage des coins est perdu (le programme demande confirmation). **Reset keystone** redresse la forme sans la déplacer ni changer son format.

### 7.6 Retirer la mire
Remets le menu **Mire** sur **Off** : la vidéo (qui jouait déjà dessous) apparaît, exactement au même endroit.

### 7.7 Contrôler la lecture
Dans la section **Playback** :

- `⏮` précédent, `⏸ / ▶` pause / lecture, `↺` redémarrer, `⏭` suivant, et la barre pour avancer dans la vidéo ;
- **Speed** : vitesse (0,5× à 2×) ;
- **Mute** et le curseur de volume (les fenêtres sont **muettes par défaut**, voir §11) ;
- **Loop** : *Playlist* (tourne en boucle sur toute la liste), *Single clip* (répète le même clip), *Play once* (une seule fois) ;
- **Shuffle** : ordre aléatoire.

### 7.8 Changer l'apparence
Dans la section **Appearance** : **Fit** (*Fill (crop)* recadre, *Fit (letterbox)* met des bandes noires, *Stretch* étire), **Flip H / Flip V** (miroir), **Opacity**, **Brightness**.

### 7.9 Sans mapping : le lecteur plein écran (« Simple mode »)
Si tu veux juste **une ou plusieurs vidéos en boucle, en plein écran, sans aucune déformation** (comme un lecteur vidéo basique), n'utilise pas les fenêtres : utilise l'onglet **Simple mode** dans le panneau de droite (ou l'interrupteur **Simple mode** sous l'aperçu, à côté du zoom). Ses boutons (lecture, pause, liste…) ne pilotent **que ce lecteur**, jamais tes fenêtres, et ils n'apparaissent que quand l'interrupteur **On** est allumé.

1. Allume **On** dans la carte, puis choisis une vidéo de ta bibliothèque et clique **Add** (répète pour en ajouter plusieurs, ou colle une adresse `http(s)://`). Les boutons ↑ ↓ ✕ de la liste changent l'ordre ou retirent une vidéo, ▶ la lance tout de suite.
2. Dès que **On** est allumé, la vidéo passe en plein écran sur ce projecteur.
3. Règle **Loop** : *Playlist* (toute la liste en boucle, une seule vidéo tourne donc en boucle), *Single clip* (la vidéo en cours en boucle), *Play once* (une fois, puis arrêt à la fin).
4. **Fit** : *Fit (letterbox)* garde le format avec des bandes noires, *Fill (crop)* remplit l'écran en coupant, *Stretch* étire. **Mute**, volume, **Shuffle**, ⏮ ⏸ ⏭ comme sur un lecteur.

**Tes fenêtres mappées sont mises en pause et cachées** tant que le lecteur est allumé (elles ne consomment plus rien) : éteins **On** et ton mapping revient exactement comme avant. Rien n'est effacé.

Le lecteur est **par sortie** : PORT 1 et PORT 2 ont chacun le leur. Il n'est pas disponible pendant le mode *Span* expérimental. On peut aussi l'allumer ou l'éteindre depuis un autre système (HomeSeer, Home Assistant…) avec ces adresses : `http://videopi1.local:3000/api/player/on` et `/api/player/off` (idem sur le port 3001 pour PORT 2). Ces appels doivent envoyer le mot de passe (voir la section 15) : `curl -u :projectionmapper http://videopi1.local:3000/api/player/on`.

### 7.10 Mettre des photos
Tu peux mélanger des **photos** et des vidéos dans la liste d'une fenêtre ou du lecteur plein écran.

1. **Envoie-les** comme une vidéo, avec **⬆ Upload** de la carte **Media** (formats : JPG, PNG, WebP, GIF, AVIF). Elles portent la mention « · photo » dans la liste.
2. **Ajoute-les** à la liste comme une vidéo. Dès qu'une liste contient une photo, une ligne **Seconds per photo** apparaît : c'est le temps que **chaque photo reste à l'écran** avant de passer à l'élément suivant (5 secondes par défaut, de 1 à 3600). Tu peux le changer à tout moment, il s'applique tout de suite. Chaque fenêtre et le lecteur ont leur propre réglage.
3. Une photo se comporte comme une vidéo : elle passe à la suivante quand son temps est écoulé, **Loop**, **Shuffle**, **Fit**, **Flip**, **Brightness** et la déformation en 4 coins marchent pareil. Une photo seule reste affichée. Avec **Play once**, la dernière photo reste affichée à la fin.
4. La **pause** arrête aussi le compte à rebours : en reprenant, la photo finit le temps qu'il lui restait. Le son d'une fenêtre ne concerne que les vidéos.

**Taille.** Une photo de téléphone (12 millions de pixels) est trop lourde pour un Pi : à l'envoi, toute photo de plus de 2200 pixels est **réduite à 1920 pixels sur le grand côté** (les GIF animés ne sont pas touchés). Garde l'original de ton côté. Il n'y a pas de fondu entre deux photos : ça enchaîne sec.

**Format de la fenêtre.** Comme pour une vidéo, la première photo ajoutée à une fenêtre droite et vide donne son format à la fenêtre (une photo en portrait donne une fenêtre en portrait).

---

### 7.11 Découper l'image avec un masque
Quand le format de la vidéo ne colle pas exactement à la forme de la surface, l'image **déborde**. Un **masque** découpe l'image selon une forme que tu dessines : tout ce qui est en dehors n'est pas projeté.

1. Sélectionne la fenêtre, puis va à la section **Mask** (entre *Appearance* et *Geometry*).
2. Allume **Mask on**. Choisis une forme de départ : **Rectangle**, **Ellipse** ou **Triangle**.
3. Clique **✎ Edit shape** : la forme apparaît sur l'aperçu avec des **points blancs**.
   - **glisse un point** pour le déplacer ;
   - **clique sur un bord** pour ajouter un point à cet endroit (jusqu'à 64 points) ;
   - **double-clic** sur un point (ou **Alt + clic**) pour le supprimer (il en reste toujours au moins 3).
4. Clique **✓ Done editing** quand c'est bon. Le masque reste en place, tu peux l'éteindre et le rallumer avec **Mask on** sans perdre ta forme.
5. **Invert** inverse l'effet : l'intérieur de la forme est caché au lieu de l'extérieur. Pratique pour « percer un trou » dans une image.

**Bon à savoir :**
- La forme est dessinée **sur la vidéo**, pas sur l'écran : si tu déformes ensuite les coins de la fenêtre, le masque suit la déformation.
- Un masque ne s'étend jamais en dehors de la fenêtre : si tu veux plus de place, agrandis la fenêtre.
- Les bords sont nets (pas de flou).
- Le masque fait partie du **calage** de la fenêtre, comme ses coins : il n'est **pas** enregistré dans les scènes, donc changer de scène ne le modifie pas.
- Les repères de calage (contour, mire) restent visibles en entier pour t'aider, même en dehors du masque.
- Une fenêtre masquée est transparente en dehors de la forme : elle laisse voir les fenêtres placées dessous.

### 7.12 Zoomer l'aperçu pour être précis
Pour placer un coin au pixel près, **grossis l'aperçu** sans toucher à la fenêtre :

- le curseur **Zoom** sous l'aperçu va de 100 % à 800 %. Le zoom se fait autour du coin sélectionné (sinon autour de la fenêtre sélectionnée) ;
- **Fit** revient à l'image entière ;
- pour **te déplacer** dans l'image zoomée : maintiens la touche **H** (ou **Espace**) et glisse, ou clique sur le bouton **✋ Move** (il reste actif jusqu'à ce que tu le recliques, pratique au trackpad), ou glisse avec le bouton du milieu de la souris ;
- **Ctrl + molette** (ou un pincement au trackpad) zoome aussi, autour du pointeur.

Le zoom ne change que **ce que tu vois** : les fenêtres, leurs coins et le projecteur ne bougent pas. La molette seule, elle, continue d'agrandir la fenêtre sélectionnée. À fort zoom, un déplacement de souris bouge le coin beaucoup moins : c'est ce qui rend le calage précis.

## 8. Les mires en détail

Le menu **Mire** de chaque fenêtre propose :

| Choix | À quoi ça sert |
|---|---|
| **Off** | Pas de mire : on voit la vidéo. |
| **Grid only** | **Le plus simple pour caler.** Un quadrillage fin avec une croix au centre, sur fond transparent : tu vois ta vidéo à travers. |
| **Grid + circle** | Quadrillage, diagonales, nom et taille de la fenêtre, et un **cercle** : s'il paraît bien rond, la proportion est bonne. |
| **Color bars** | Barres de couleur et dégradé de gris, pour régler la luminosité et les couleurs du projecteur. |
| **Checkerboard** | Damier noir et blanc : très lisible pour repérer les déformations. |

Sur toutes les mires, les **coins sont colorés** : rouge en haut à gauche, vert en haut à droite, bleu en bas à droite, jaune en bas à gauche. Si tu as retourné la vidéo (Flip), ça se voit tout de suite.

Le menu **Mire** dans l'**en-tête** applique le même motif à **toutes** les fenêtres d'un coup (il affiche *Mixed* si elles ne sont pas toutes pareilles).

Deux autres aides existent :

- **Grid** (case de l'en-tête) : une grille sur **tout le canevas**, utile pour placer plusieurs fenêtres les unes par rapport aux autres ;
- **Outline** (case dans le panneau de la fenêtre) : le contour orange de la fenêtre, avec son nom.

> **Sécurité :** la mire est une aide de réglage. Elle est **toujours remise à Off quand le Pi redémarre** et **n'est pas enregistrée dans les scènes** : tu ne retrouveras jamais une mire allumée en plein spectacle.

---

## 9. Plusieurs fenêtres et scènes

**Plusieurs fenêtres.** Clique **+ Add window** autant de fois que nécessaire. Chaque fenêtre a sa vidéo, sa playlist et sa déformation. Quand deux fenêtres se chevauchent, les flèches de la liste règlent laquelle est devant : **↓ passe la fenêtre devant**, **↑ l'envoie derrière** (c'est contre-intuitif, les infobulles le rappellent). La case **On** allume ou éteint une fenêtre.

**Scènes.** Une scène retient, pour chaque fenêtre, ce qui joue et comment (playlist, lecture, apparence), mais **pas la position ni la déformation** : changer de scène ne dérègle donc jamais ton calage.

- **+ Save current** (après avoir tapé un nom) enregistre la situation actuelle.
- **▶ Apply** la rappelle. **⟳** l'écrase avec la situation actuelle, **✎** la renomme, **✕** la supprime.

**Commander de l'extérieur.** Un simple lien web suffit (utile pour un bouton, un capteur, une domotique…). En remplaçant `Mon scene` par le nom de ta scène (les espaces s'écrivent `%20`) :

```
http://videopi1.local:3000/api/scenes/Mon%20scene/apply   applique la scène
http://videopi1.local:3000/api/blackout/on                noir total (et /off pour revenir)
http://videopi1.local:3000/api/pause                      tout en pause (et /play)
```

Ces liens demandent **le mot de passe** (section 15). Un système domotique l'envoie avec la requête : `curl -u :projectionmapper "http://videopi1.local:3000/api/blackout/on"`, ou, dans HomeSeer, `http://utilisateur:projectionmapper@videopi1.local:3000/api/blackout/on` (n'importe quel nom d'utilisateur). N'ouvre pas la *page* avec le mot de passe dans l'adresse : utilise la fenêtre de connexion du navigateur.

---

## 10. Deux écrans : PORT 1 et PORT 2

Le Pi 5 a deux sorties HDMI. Chacune a sa **propre page de réglage, totalement indépendante** : ses fenêtres, ses scènes, son canevas. Les deux pages sont repérées par un badge à côté du titre : **PORT 1** (orange) et **PORT 2** (bleu).

1. **Branche le second écran avant** de continuer.
2. Sur la page PORT 1, coche la case **Port 2** dans l'en-tête.
3. Un bouton **Port 2 control** apparaît : clique-le pour ouvrir la page PORT 2 (`http://videopi1.local:3001/`).
4. Règle-la comme la première (canevas à la résolution du 2ᵉ projecteur, fenêtres, vidéos).

Bon à savoir :

- la **bibliothèque de vidéos est partagée** entre les deux ports ;
- décocher **Port 2** l'éteint complètement : le port 1 retrouve alors toute la puissance du Pi ;
- ce choix est mémorisé : si le port 2 est allumé, il se rallume tout seul au prochain démarrage.

---

### 10.b Expérimental : deux projecteurs comme une seule grande image (« Span »)

> **Expérimental, pas fini.** Éteint par défaut. Tant qu'il est éteint, il ne fait rien tourner en plus : pas de processus, pas de calcul supplémentaire.

Si tes deux projecteurs sont **identiques** et placés **côte à côte**, tu peux afficher **une seule grande image** répartie sur les deux, avec un **fondu** dans la bande où elles se chevauchent (en anglais *edge blending*).

1. Sur la page PORT 1, ouvre l'onglet **Experimental** et la carte **Span · 2 projectors**.
2. **Projector width** : la largeur en pixels d'un projecteur (1920 pour du Full HD).
3. **Overlap** : la largeur de la bande où les deux images se recouvrent (par exemple 200 à 300 pixels). 0 = pas de recouvrement ni de fondu.
4. Coche **Enable span** puis **Apply**. Les deux écrans redémarrent (quelques secondes de noir).

Le canevas devient plus large (deux projecteurs moins le recouvrement). Tes fenêtres se placent dessus comme d'habitude : une vidéo peut **traverser la jonction**. La page PORT 2 n'est plus utilisée : le deuxième projecteur affiche la moitié droite.

**Pour caler la jonction :**
1. Place une fenêtre à cheval sur les deux projecteurs et mets sa **Mire** sur « Grid only ».
2. Cale d'abord **physiquement** les projecteurs (zoom, déplacement) au mieux.
3. Coche **Edit projector corners** : l'aperçu montre deux cadres, un par projecteur (**cyan** à gauche, **rose** à droite), avec 4 ronds chacun. Glisse un rond pour déformer **toute l'image** de ce projecteur (keystone), jusqu'à ce que les lignes se raccordent dans la bande de fondu. Le mode précision (Cmd / Ctrl) marche aussi ici. **Reset corners** remet tout droit.
4. **Black lift** (niveau de noir) : un projecteur n'est jamais vraiment noir, donc la bande de recouvrement (deux projecteurs qui s'additionnent) paraît **plus claire** que le reste sur une image noire. Mets une image noire et monte **Black lift** (0 à 64) jusqu'à ce que la bande ne se voie plus. Le réglage agit en direct.

Ce qui est **fait** : le découpage en deux moitiés, le fondu corrigé du gamma (la somme des deux lumières reste constante), le calage des 4 coins de chaque projecteur, la compensation du niveau de noir, la synchronisation des deux lectures (écart d'environ 0,02 seconde en test), le son sur un seul projecteur (celui de gauche).

Limites connues :
- **Tout est testé avec des écrans simulés**, pas avec tes deux projecteurs.
- Le **Black lift** est un gris unique réglé à l'œil : il ne corrige pas une dominante de couleur, ni une différence de noir entre deux projecteurs.
- Si les deux projecteurs ont une luminosité ou des couleurs différentes, le fondu laisse une marche visible : c'est pour ça qu'on part de deux projecteurs identiques.

**Pour revenir en arrière :** décoche **Enable span** puis **Apply**. Le canevas reprend son ancienne taille. **PORT 2 retrouve l'état qu'il avait avant** : s'il était allumé, il le reste ; s'il était éteint, il est éteint. Tes fenêtres gardent leur position : celles qui étaient à droite du canevas d'origine peuvent sortir de l'écran, utilise alors **↺ Reset window**. Ton calage des coins est conservé pour la prochaine fois.

**Coût :** quand il est allumé, c'est la même charge que PORT 2 allumé (deux Chromium). Une vidéo visible sur les deux projecteurs est décodée **deux fois**. Les vidéos qui ne sont que sur un projecteur ne sont jouées que par celui-là.

### 10.c Expérimental : maître et suiveur (« Master / follower »)

> **Expérimental.** Éteint par défaut. Tant que l'interrupteur est éteint, **rien ne change** : toutes tes fenêtres jouent chacune de leur côté, exactement comme avant, et la section de réglage n'apparaît même pas.

L'idée : une fenêtre **maître** joue sa vidéo, et une fenêtre **suiveuse** **attend**, puis **démarre toute seule** quand le maître atteint un moment que tu as choisi (par exemple 9 min 24 s). Utile pour déclencher une image au bon instant d'une longue vidéo, sans rien lancer à la main.

**Mise en place :**
1. Crée tes fenêtres (par exemple A et B) et mets une vidéo dans chacune. A sera le maître, B la suiveuse.
2. Onglet **Experimental** : allume **Enable master / follower**.
3. Onglet **Scenes & windows** : sélectionne B. Une section **Follow a master** est apparue.
4. **Follows** : choisis A. (« nobody » = B joue toute seule, comme d'habitude.)
5. **Clip** : *any clip*, ou une vidéo précise de la liste de A. B ne réagit alors que quand A joue **cette** vidéo.
6. **Start at** : le moment du maître où B démarre, au format `9:24` (ou `1:02:03` pour une heure). Le bouton **⏱ Now** reprend le temps actuel de A : lance A, mets-la en pause au bon moment, clique **⏱ Now**.
7. **Stop at** (facultatif) : un moment où B s'arrête, même si sa vidéo n'est pas finie. Vide = jamais.
8. **Hidden before start** / **Hidden when finished** : B est invisible tant qu'elle n'a pas démarré, et/ou une fois terminée. Décoche pour qu'elle reste affichée (sur sa première image avant le départ, sur sa dernière image à la fin).

**Ce que fait B ensuite** dépend de son réglage **Loop** (§7.7), comme n'importe quelle fenêtre : *Play once* (elle joue une fois, puis s'arrête et se cache), *Single clip* (elle répète sa vidéo), *Playlist* (elle enchaîne sa liste).

**Quand le maître recommence** (il boucle, ou tu le ramènes en arrière avant le moment choisi), B se **remet en attente** à sa première vidéo et repartira au prochain passage. Si tu as choisi une **vidéo précise** dans **Clip** et que le maître passe à une autre, B continue tranquillement ce qu'elle joue. Avec *any clip*, au contraire, chaque nouvelle vidéo du maître compte comme un nouveau départ : B se remet en attente.

**Limites à connaître :**
- Le maître et la suiveuse doivent être sur **la même sortie** (pas de lien entre PORT 1 et PORT 2).
- Désactivé pendant le mode *Span*.
- Le suivi se fait par fenêtre, pas par scène : le choix du maître n'est **pas** enregistré dans les scènes.
- Le déclenchement vérifie le temps du maître environ 10 fois par seconde : compte une précision d'un dixième de seconde, pas à l'image près.
- Si tu supprimes la fenêtre maître, la suiveuse joue de nouveau toute seule.

## 11. Le son

- Les fenêtres sont **muettes par défaut**. Pour entendre une vidéo, décoche **Mute** dans le panneau de la fenêtre.
- La carte **Raspberry Pi** a un menu **Audio out (this display)** pour choisir la sortie du son de **cet écran** :
  - la **carte son** du Pi (HiFiBerry),
  - le **HDMI** (le son sort par le projecteur ou l'écran) : cette sortie n'apparaît que lorsqu'un écran est branché,
  - sur un **Pi 4**, la **prise jack** apparaît aussi.
- Chaque port (PORT 1 et PORT 2) a **son propre** choix de sortie.
- Changer de sortie **redémarre l'image de cet écran** (quelques secondes de noir). C'est normal : le Pi demande confirmation avant.

---

## 12. Surveiller et éteindre le Pi

L'onglet **Raspberry** (carte **Raspberry Pi**) affiche, en direct :

- le nom et l'**adresse IP** du Pi ;
- l'état de chaque **sortie HDMI** (*connected* avec la résolution, ou *disconnected*) ;
- la **température** : **verte** sous 70 °C, grise entre 70 et 80 °C, **rouge** à partir de 80 °C (si elle reste rouge : aère ou ventile le Pi) ;
- la charge du processeur, la mémoire, le disque et la durée depuis l'allumage ;
- un avertissement **⚠** si l'alimentation est trop faible ou si le Pi se bride pour ne pas chauffer.

Deux boutons :

- **Reboot** : redémarre le Pi. Utile si un écran branché après coup reste noir.
- **Shutdown** : éteint le Pi proprement.

> **Éteins toujours avec Shutdown**, attends que la petite LED verte du Pi arrête de clignoter, **puis** débranche. Couper le courant d'un coup peut abîmer la carte SD.

### Changer de réseau Wi-Fi

Dans la même carte, la ligne **Wi-Fi** montre le réseau auquel le Pi est connecté et liste ceux qu'il capte.

1. Choisis le réseau dans la liste (⟳ relance la recherche). **Other / hidden network…** sert pour un réseau dont le nom est caché : tape alors son nom.
2. Tape le mot de passe (laisse vide pour un réseau déjà enregistré), puis **Connect**.
3. Si le Pi change de réseau, la page **cesse de répondre** : c'est normal. Connecte ton ordinateur **au même réseau**, puis rouvre `http://videopi1.local:3000/`.

Si le Pi n'arrive pas à rejoindre le nouveau réseau (mauvais mot de passe, trop loin), il **revient tout seul** au réseau précédent et la page affiche l'erreur.

> Prévois le réseau du lieu **avant** d'y aller, avec le Pi à portée de ton ancien réseau : une fois sur un réseau inconnu, tu ne peux plus le joindre depuis l'ancien.

### Le pointeur de souris

Le pointeur est **invisible** sur les projecteurs. Tu pilotes tout depuis la page web : une souris branchée sur le Pi ne sert à rien.

---

## 13. Au quotidien : la check-list

**Avant la séance**
1. Brancher les écrans / projecteurs, puis le Pi.
2. Ouvrir la page (`http://videopi1.local:3000/`).
3. Vérifier : voyant **connected** vert, HDMI **connected** dans la carte Raspberry Pi.
4. Si un recalage est nécessaire : mire **Grid only**, ajuster les coins, remettre sur **Off**.
5. Lancer ta scène (**▶ Apply**).

**Après la séance**
1. Bouton **Shutdown**, attendre l'arrêt de la LED verte.
2. Débrancher.

---

## 14. Dépannage

| Ce que tu vois | Ce qu'il faut essayer |
|---|---|
| **La page ne s'ouvre pas** | Ton appareil est-il sur le même réseau que le Pi ? Le Pi est-il allumé depuis plus d'une minute ? Essaie l'adresse IP à la place de `videopi1.local`. |
| **Écran noir, pas d'image** | Dans la carte *Raspberry Pi*, la sortie est-elle *connected* ? Sinon vérifie le câble micro-HDMI, le port, et que l'écran est allumé sur la bonne entrée. Si tu l'as branché après le démarrage : bouton **Reboot**. |
| **« no output connected » sous le lecteur** | Aucune sortie n'est connectée à cette page : l'écran n'est pas branché ou n'est pas détecté (voir ligne précédente). |
| **La vidéo ne démarre pas** | Un message **⚠** s'affiche sous « Now ». Le plus souvent le format n'est pas lisible : convertis la vidéo en MP4 H.264 (voir §6). |
| **La vidéo saccade** | Sous le lecteur, « dropped X/Y frames » compte les images perdues. Réduis la taille de la vidéo (§6), passe-la à 30 images/s, joue moins de vidéos en même temps, éteins le port 2 si tu ne l'utilises pas, et vérifie la température et le ⚠ de la carte Raspberry Pi. |
| **Pas de son** | **Mute** décoché ? Volume levé ? Bonne sortie dans **Audio out** ? Pour le HDMI, l'écran doit être branché et capable de jouer du son. |
| **L'image est décalée ou déformée** | Ouvre **Geometry** : **Reset keystone** remet la fenêtre droite, puis recale avec la mire. Vérifie aussi que **Canvas** correspond à la résolution du projecteur. |
| **Le port 2 n'affiche rien** | Le 2ᵉ écran était-il branché **avant** d'activer Port 2 ? Sinon **Reboot**. Vérifie aussi qu'il est bien *connected* dans la carte Raspberry Pi. |
| **Une mire reste allumée** | Menu **Mire** de l'en-tête sur **Off** (il coupe toutes les mires). |

---

## 15. Pour aller plus loin

- **Mot de passe** : la page, l'API et les vidéos sont protégées par **un mot de passe partagé**. Par défaut c'est **`projectionmapper`** : le navigateur le demande une fois puis s'en souvient (le nom d'utilisateur n'a pas d'importance). **Change-le** : il est sur la première ligne du fichier `password.txt` dans le dossier du projet sur le Pi. Par exemple, depuis ton ordinateur : `ssh videopi1 "echo 'mon nouveau mot de passe' > ~/pi-projection-mapper/password.txt"`. C'est pris en compte **tout de suite**, sans redémarrer. Un fichier vide = pas de mot de passe. Un rappel s'affiche dans la carte Raspberry Pi tant que tu gardes celui par défaut. Si tu l'oublies, relis le fichier sur le Pi. L'écran branché sur le Pi lui-même n'est jamais bloqué.
- **Sécurité** : le mot de passe circule en clair sur ton réseau (HTTP) : il tient à l'écart les curieux et les pages web étrangères, pas un pirate qui écoute le réseau. Garde le Pi sur un réseau de confiance et ne l'expose pas sur internet.
- **Sauvegarde** : tes réglages sont dans `data/state.json` et tes vidéos dans `media/` (dans le dossier du projet sur le Pi). Pour sauvegarder, copie ces deux éléments.
- **Installer un nouveau Pi** : voir le [README](../README.md) (une seule commande, `scripts/install.sh`).
- **Alléger un Pi qui ne fait que projeter** : `sudo scripts/optimize.sh` (facultatif ; `--dry-run` pour voir sans rien changer). Il coupe ce qui ne sert pas ici : le partage de fichiers Samba, le Bluetooth, les mises à jour automatiques (plus de mise à jour surprise pendant une projection : à toi de les lancer) et l'économie d'énergie du Wi-Fi. Le processeur est déjà en mode performance. Sans redémarrage, sûr à relancer.

> **État des tests :** ce guide a été écrit avant les premiers essais avec de vrais écrans. Si une étape ne se passe pas comme décrit (détection HDMI, son HDMI, fluidité de plusieurs vidéos), c'est utile de le noter : le comportement réel prime sur ce texte.
