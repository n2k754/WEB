# 🎯 RugSniper — bot de sniping de memecoins Solana (app mobile)

Application mobile installable (PWA) qui :

1. **scanne le marché en direct** via l’API DexScreener (nouveaux profils, boosts) + les nouveaux pools GeckoTerminal ;
2. **note chaque token** (âge, market cap, liquidité, volume 5 min, achats/ventes, momentum, réseaux) ;
3. **vérifie les pièges à rug on-chain** : mint authority et freeze authority révoquées, concentration des holders (top 10, plus gros holder) ;
4. **achète automatiquement** les meilleurs candidats : tokens pump.fun via PumpPortal, les autres via Jupiter (PumpSwap, Raydium, Meteora…) ;
5. **décide lui-même des prix** : pour chaque token, le bot estime le *gain possible* (score, place pour monter, flux acheteur, jeunesse) et le *risque* (volatilité), n'achète que si gain ≥ 2 × risque, refuse de courir après un prix qui a déjà bondi pendant l'analyse (ou qui chute), puis fixe sa propre **cible, son stop, son trailing et sa durée** pour cette position ;
6. **revend automatiquement** : TP1 puis stop remonté au prix d'entrée, cible, trailing, sortie si l'élan retombe, durée max (prolongée si le token reste fort), et **sortie d’urgence anti-rug** (liquidité retirée, chute brutale, pression vendeuse).

L’idée « sniper les rugs » : entrer tôt sur les tokens qui ont du flux acheteur et sortir *avant* que le dev ou les gros holders ne vident la liquidité.

## Installation sur le téléphone

1. Ouvre le lien dans **Safari** (iPhone) ou **Chrome** (Android) — pas dans TikTok/Instagram :
   - tout de suite : **https://raw.githack.com/n2k754/web/claude/adoring-wright-3zpgtz/docs/index.html**
   - ou, après activation de GitHub Pages (Settings → Pages → Source « Deploy from a branch » → branche `claude/adoring-wright-3zpgtz`, dossier `/docs` → Save, puis 1 à 2 min d’attente) : **https://n2k754.github.io/WEB/**
2. Android : bouton **📲 Installer** dans l’app, ou menu ⋮ → *Installer l’application*.
   iPhone : bouton Partager → *Sur l’écran d’accueil*.
3. L’icône RugSniper apparaît sur ton écran d’accueil.

## 🎯 Tableau de bord Sniper : wallet et PnL en direct (téléphone et Mac)

C'est l'écran d'accueil : onglet **🎯 Sniper** sur le téléphone, `http://localhost:7777` sur le Mac (le cerveau est passé sur `/cerveau`, la vue experte reste sur `/expert`). Le même code sert les deux.

- **Wallet en direct** : valeur totale (SOL libre + positions au prix du moment), en SOL ou en $. Courbe **Direct** (un point par seconde sur 15 min), **1 h**, **24 h** ou **Tout**, avec la ligne du capital de départ ; survole la courbe pour voir la valeur à chaque instant.
- **PnL** : total (depuis le départ, en SOL, % et $), **aujourd'hui**, et **latent** (positions encore ouvertes). Les trades fermés comptent **frais compris** (frais de réseau, dépôt du compte).
- **Positions ouvertes** : mise, valeur, PnL, objectif (« vise x2 », « x2 ✓ · vise x3 »), bouton Vendre, et Tout vendre.
- **PnL par trade** (40 derniers), **lancements pump.fun en direct** (acheté / sain / écarté, avec la raison), **historique** (multiplicateur, raison de la vente) et **journal**.
- **Réglages du sniper** sur le même écran : sniping auto, 100 % sniping, mise max (% du capital), paliers de vente (x2,3,10), stop loss, slippage, positions max.

## 🧠 Écran « Cerveau » (mobile)

C'est l'onglet d'ouverture de l'app. Chaque memecoin analysé est un neurone, et le bot les juge tous en même temps :
- 🩷 rose : position ouverte ;
- 🟢 vert : prometteur ;
- 🟠 orange : en observation ;
- 🔴 rouge : danger ;
- ⚫ gris : écarté.

Touche un neurone pour voir pourquoi le bot l'achète ou non, avec des liens vers pump.fun, Padre et DexScreener. Sur une position, tu peux aussi la vendre.

L'écran montre aussi le solde, le résultat net frais compris, la courbe du capital, les positions, les raisons pour lesquelles il n'achète pas, la carte « Est-ce que ça marche ? » et le journal en direct.

Le bot n'achète que si le gain possible vaut le risque et les frais. Il revend selon son plan : prise de profit, stop remonté au prix d'entrée, cible, suiveur, élan qui retombe, sorties anti-rug. Sur téléphone, il ne tourne que **tant que l'app est ouverte** : l'écran reste allumé, mais si l'app passe en arrière-plan, le bot est en pause.

## Bot 100 % automatique

- **Démarrage automatique** à l’ouverture de l’app (Réglages → Automatisation).
- **Wallet gardé déverrouillé sur ce téléphone** (option à la création/au déverrouillage) : plus de PIN,
  le mode réel reprend tout seul à chaque ouverture.
- **Pas besoin de RPC Solana pour trader** : les contrôles anti-rug passent par l’audit des tokens Jupiter
  (+ RugCheck), et les swaps par Jupiter *order → execute* (Jupiter diffuse et confirme la transaction).
  Secours : RPC des réglages, puis RPC publics, puis ancienne API Jupiter.
- Une source anti-rug indisponible ne bloque plus le token définitivement : il est réessayé plus tard.
- Bandeau « Nouvelle version disponible » **uniquement** quand une version plus récente est réellement servie (version, page et code vérifiés) ; jamais pour une ancienne copie en cache.
- **Multi-blockchains** : le bot analyse en même temps Solana, Base, BNB Chain, Ethereum, Arbitrum, Polygon, Avalanche et Optimism (Réglages → *Blockchains analysées*). Anti-rug EVM via GoPlus (honeypot, taxes, code fermé, propriétaire caché…). **Le trading réel reste limité à Solana** ; les autres chaînes se tradent en simulation.
- **Décisions intelligentes** (`src/brain.js`, désactivable dans Réglages) : le bot apprend de ses propres trades. Poids de capital par blockchain selon sa performance (pause de 45 min d'une chaîne qui perd nettement), qualité de chaque source de découverte, régime de marché (largeur du radar : marché froid = seuil +8 et mises ×0.7), série de pertes/gains (mises ×0.6/×0.4 après 3/5 pertes), diversification (max 60 % des positions sur une chaîne, pas de clone du même symbole). Tout est visible dans le panneau *AI BRAIN* et dans le log d'achat (🧠).
- **Bonnes décisions, au bon moment** (`src/quality.js`, `src/timing.js`) : chaque token passe un entonnoir avant l'achat. (1) *Qualité* : refus des tokens déjà explosés (> +400 % en 1 h), en chute, à liquidité ridicule face au market cap, à micro-transactions ou volume 5 min délirant (wash trading), ou dominés par les vendeurs ; bonus/malus selon l'accélération du volume. (2) *Timing* : le bot garde l'historique des prix de chaque token et attend une confirmation (2 observations ≥ 3 s) ; il n'achète ni un pic isolé (« j'attends un repli »), ni un token qui retombe de plus de 10 % de son pic, ni une liquidité qui fond ; bonus sur un petit repli dans une tendance haussière. (3) *Cerveau* : seuil relevé à mesure que les positions s'ouvrent, et malus pour les profils (âge / market cap / élan) qui ont déjà fait perdre le bot. (4) Au plus 2 nouveaux achats par cycle : les meilleurs scores d'abord. Une position qui stagne (±4 % sans jamais dépasser +10 %) est vendue pour libérer la place. Score min. 62 et gain/risque min. 2,5 par défaut (réglables). L'entonnoir est visible dans *AI BRAIN*.
- **Vitesse** : analyse des tokens suivis toutes les 2 s (recherche de nouveaux tokens toutes les 5 s, indépendante), suivi des positions toutes les secondes, re-vérification des tokens en attente de confirmation toutes les 2,5 s. L'anti-rug (Jupiter / RugCheck / GoPlus) est lancé pendant l'attente de confirmation et mis en cache 90 s : à l'achat il est déjà fait ; le solde est lu en parallèle du prix frais. Le bot ne vise que les memecoins (market cap 8 k$ – 250 k$, tokens de moins de 30 min) ; aucun scanner de cryptos établies.
- **Skills de day trading adaptés aux memecoins** (inspirés du pack `Jakeschincariol/day-trader-skill`, réécrits en JS pour le bot) : *trader-risk* → `src/riskgate.js`, garde-fou PASS/BLOCK avant chaque achat (perte max du jour, trades max/jour, pause après N pertes d'affilée, exposition max du capital). **Désactivé par défaut** (`riskLimits: false`) : trades illimités, seul l'argent disponible limite le nombre de positions. Réactivable dans Réglages → « Garde-fous activés » ; *trader-budget* → plafond de mise pour que la perte si le stop saute reste ≤ X % du capital (`maxLossTradePct`) ; *trader-timemachine* → `src/simulate.js`, 10 000 séquences tirées dans tes vrais trades (chance de profit, pire/meilleur 5 %, risque de drawdown, jamais une prédiction) ; *trader-alerts* → alertes d'achat, de vente, de garde-fou et de perte max (vibration + notification). *trader-scanner / entry / exit* existent déjà (`risk.js`, `timing.js`, `plan.js`) ; *trader-broker* = le mode simulation / réel. Non repris : news, analyst et pelosi (actions américaines, sans équivalent pour les memecoins).
- **Serveur 24 h/24** (`server/`, `Dockerfile`, `SERVER.md`) : même moteur que l'app, en simulation uniquement, tableau de bord protégé par jeton, reprise automatique après redémarrage. Voir `SERVER.md` pour le déploiement.
- **Plusieurs positions en parallèle** (8 par défaut) : analyses, achats et ventes partent en même temps, avec réservation du solde pour ne jamais dépasser le maximum.
- **Dashboard néon** (inspiré d'une vidéo) : streak, carte de liquidité en bulles, courbe d'equity, order flow, analytics, log d'exécution.
- **Mode sniper** : scan toutes les 4 s, tokens de 0 à 30 min, re-analyse toutes les 8 s pour les tokens de moins de 10 min, priorité aux plus frais.
- Réglages → *Le bot décide des prix* : désactive-le pour revenir aux seuils fixes (TP/SL) de la section *Sorties fixes*.

## Démarrer

1. **Teste d’abord en Simulation** (par défaut) : mêmes données live, mêmes règles, solde fictif. Regarde l’onglet *Journal*.
2. Onglet **Réglages → RPC Solana** : mets une URL RPC gratuite [Helius](https://helius.dev) (`https://mainnet.helius-rpc.com/?api-key=…`). Le RPC public limite vite les requêtes, et les vérifications anti-rug en ont besoin.
3. Onglet **Wallet** → *Créer un wallet bot*, choisis un PIN, sauvegarde la clé privée.
4. **Alimenter depuis Phantom** : le bouton ouvre Phantom avec un transfert prérempli (Solana Pay).
5. Passe en mode **Réel**, puis **▶ Démarrer le bot**. Le bot trade dès qu’il y a des fonds au-dessus de la réserve.

## Écran « Connexion de ton bot » et journal par service

Au lancement, l’app teste réellement chaque service et affiche le résultat :

| Service | Ce que l’app fait avec |
|---|---|
| **DexScreener** | scan des nouveaux tokens toutes les 10 s, prix des positions toutes les 3 s |
| **RugCheck** | rapport de risque (`api.rugcheck.xyz`) avant chaque achat : rejet si score trop haut ou risque critique |
| **Phantom** | connexion de ton compte (navigateur Phantom), solde, envoi de SOL vers le bot, retraits, ou signature directe des trades |
| **pump.fun** | exécution des achats et des ventes (via PumpPortal), flux des nouveaux tokens en direct |
| **Padre** | bouton « Ouvrir sur Padre » sur chaque memecoin, pour suivre le token ou trader à la main |
| **TradingView** | graphiques seulement (aucun ordre ne passe par TradingView) |

Sur l’onglet Bot, touche une tuile de service pour voir uniquement ses actions.

## Onglet Marché (memecoins en direct)

- **Nouveaux** : nouveaux pools Solana (GeckoTerminal) + nouveaux profils DexScreener
- **Tendance** : pools tendance GeckoTerminal + tokens les plus boostés DexScreener
- **Boostés** : derniers boosts et top boosts DexScreener
- **Vus par le bot** : tous les tokens analysés par le bot, avec leur score et les raisons
- **Recherche** : n’importe quel token Solana par nom, symbole ou adresse

Les prix se rafraîchissent toutes les 12 s (la ligne clignote vert/rouge). Touche un token pour son graphique,
son rapport RugCheck et un bouton **Acheter** : ensuite le bot gère la sortie (TP, stop loss, trailing, anti-rug).

Les requêtes sont espacées (DexScreener ≤ 60/min, GeckoTerminal ≤ 15/min) et une source qui refuse est mise
en pause automatiquement (15 s, 30 s, 60 s…) sans jamais bloquer le suivi des prix des positions ouvertes.

## 🖥️ Version PC (terminal de trading)

Même bot, mais sur ton ordinateur, avec un tableau de bord néon multi-panneaux et une analyse beaucoup plus large.

**Installation (Windows)**
1. Installe **Node.js LTS** : https://nodejs.org (bouton « LTS », tout par défaut).
2. Télécharge le projet en ZIP : https://github.com/n2k754/web/archive/refs/heads/claude/adoring-wright-3zpgtz.zip, puis dézippe-le.
3. Double-clique **`RugSniper-PC.bat`**. La première fois, il installe ses composants (1 à 2 min), puis ouvre http://localhost:7777.

**Installation sur Mac (MacBook Air / Pro, puce Apple M1 à M4 ou Intel)**

Méthode recommandée : elle évite le message de macOS « Apple n'a pas pu confirmer… protéger votre Mac ». Ouvre le **Terminal** (Cmd + Espace, tape « Terminal », Entrée), colle cette ligne, puis appuie sur Entrée :

```
curl -fsSL https://raw.githubusercontent.com/n2k754/web/claude/adoring-wright-3zpgtz/install-mac.sh | bash
```

Le script (`install-mac.sh`, à la racine du dépôt) :
- installe RugSniper dans `~/RugSniper` ;
- installe Node.js dans `~/RugSniper/node` si le Mac ne l'a pas : sans mot de passe, et après vérification de l'empreinte officielle ;
- crée **RugSniper** sur le Bureau, puis lance le bot.

Ensuite, un double-clic sur **RugSniper** (Bureau) suffit. Pour mettre à jour, relance la même ligne. Le wallet et les réglages (`rugsniper/data`) sont conservés. macOS bloque les fichiers téléchargés par un navigateur, mais pas ceux que le Terminal télécharge ou crée.

Méthode manuelle (zip) :
1. Installe **Node.js LTS** : https://nodejs.org/fr/download, le fichier « macOS Installer (.pkg) ».
2. Dézippe le projet : il donne un dossier `RugSniper`.
3. Double-clique **`RugSniper-Mac.command`**. Si macOS refuse (« développeur non identifié ») :
   - ouvre **Réglages Système → Confidentialité et sécurité**, puis clique **Ouvrir quand même** en bas, à côté de RugSniper-Mac.command ;
   - ou, dans le Terminal : `xattr -cr ~/Downloads/RugSniper` (retire la quarantaine du dossier dézippé), puis double-clic ;
   - ou ouvre le Terminal, tape `bash ` (avec l'espace), glisse le fichier `RugSniper-Mac.command` dans la fenêtre, puis appuie sur Entrée.
4. La première fois, il installe ses composants (1 à 2 min), puis ouvre http://localhost:7777 dans Safari ou Chrome.

Pendant que le bot tourne, le Mac ne se met pas en veille (`caffeinate`). Garde la fenêtre Terminal ouverte : la fermer arrête le bot. Sur batterie, rabattre l'écran endort quand même le Mac, donc branche le chargeur. Relancer le fichier quand le bot tourne déjà ouvre simplement le tableau de bord. L'affichage s'adapte aux écrans de MacBook 13 et 14 pouces.

En ligne de commande (Mac ou Linux) : `cd rugsniper && npm install --omit=dev && npm run pc`.

**Vue « cerveau » (écran d’accueil)**
http://localhost:7777 ouvre une vue simple, pensée pour être comprise d’un coup d’œil :
- **Choix du marché** en un clic : 🚀 memecoins Solana (pump.fun), 🌐 memecoins multi-chaînes, 📈 actions US, 💱 Forex (Double Structure, analyse seulement). Un seul marché tourne à la fois. Changer de marché arrête les autres moteurs. Les positions memecoins déjà ouvertes restent surveillées et vendues selon les règles.
- **Un gros bouton DÉMARRER / ARRÊTER** et une phrase qui dit ce que fait le bot (« Le cerveau analyse 120 memecoins Solana : 19 prometteurs, 3 positions ouvertes »).
- **Chaque crypto (ou action, ou paire Forex) est un neurone** dans un cerveau à deux hémisphères. Au centre se trouve le noyau de décision : plus un neurone en est proche, plus le bot est près d’acheter. Gros neurone = bonne note. Vert = acheté, cyan = prometteur, jaune = en observation, gris = écarté, rouge = danger. Les influx électriques qui circulent entre les neurones montrent l’activité. Quand le bot est arrêté, le cerveau « dort ».
- **Clic sur un neurone** : explication en français simple (pourquoi il est retenu ou écarté, liquidité, volume, note), lien vers le graphique et bouton « Vendre maintenant » pour une position.
- **Journal en clair** : « Achat de GOAT pour 0,05 SOL », « Vente de PNUT : +0,031 SOL ».

- **« Pourquoi il n’achète pas ? »** : diagnostic en clair. Il signale d’abord ce qui peut bloquer le bot : bot arrêté, wallet verrouillé, solde trop faible, toutes les places prises, flux pump.fun coupé ou vérification anti-rug impossible. Sinon, il donne les raisons qui écartent les memecoins en ce moment et les tokens « presque achetés ».

**Seuils indexés sur le prix du SOL.** Les seuils en dollars (market cap, liquidité, volume) ont été calibrés pour un SOL à 150 $. Le bot les ajuste au prix du moment : avec un SOL à 58 $, ils sont multipliés par 0,39. Sans cet ajustement, un même lancement pump.fun « vaut » 2,6 fois moins de dollars, et presque rien ne passait. Réglage : `scaleUsdBySol`.

Le tableau de bord complet (tous les panneaux et tous les réglages) reste disponible via **Vue experte →**, à l’adresse http://localhost:7777/expert.

**Ce que la version PC ajoute**
- **Analyse massive** : jusqu’à 1 200 tokens suivis en même temps (multi-chaînes), 180 ré-analysés toutes les 2 s, 220 affichés sur la carte de liquidité (réglable). Le moteur est le même que sur mobile : cerveau adaptatif, qualité, timing et garde-fous.
- **Flux pump.fun en direct** (PumpPortal) : chaque nouveau token et chaque migration est capté à la seconde et analysé dès sa création, trade par trade (voir « pump.fun en temps réel »).
- **Actualité & narratives** : Cointelegraph, CoinDesk, Decrypt, Google News, Reddit (r/solana, r/memecoins…) et les tendances CoinGecko sont lus toutes les 5 min. 16 thèmes (IA, politique, chiens, chats, fêtes…) reçoivent une « chaleur » de 0 à 100. Un token qui colle à un thème chaud gagne jusqu’à +15 points de score. L’anti-rug reste obligatoire.
- **Tableau de bord** : portefeuille, SOL/USD live, tracker IA (meilleur multiplicateur, série gagnante, confiance, latence), réseau neuronal / carte de liquidité (chaque point est un token analysé), courbe de capital, flux d’ordres, distribution des scores, narratives, actualité, positions et journal.

Le serveur n’écoute que sur ton PC (127.0.0.1). Aucune autre machine ni aucun site web ne peut le piloter. Le wallet est chiffré dans `rugsniper/data/`. Garde ce dossier pour toi et sauvegarde ta clé privée.

## 🔁 Boucle de profit : plusieurs memecoins en même temps, revendus en bénéfice, en continu

Tant que tu ne l'arrêtes pas, le bot répète la même boucle :
1. **Il achète plusieurs memecoins en même temps** : jusqu'à 5 positions (`maxPositions`). Toutes les places libres peuvent se remplir dans le même cycle (`maxEntriesPerScan` = 5), les meilleurs candidats d'abord.
2. **Il revend automatiquement en profit, par paliers x2 / x3 / x10** (`sellAtX`, voir ci-dessous).
3. **Dès qu'une place se libère**, il cherche tout de suite le memecoin suivant.

Le stop et les sorties anti-rug restent actifs. Un bot qui ne vendrait **qu'en profit** garderait les tokens qui s'effondrent jusqu'à zéro : ses places seraient bloquées et la boucle s'arrêterait. Aucun bot ne peut garantir que chaque trade finit en profit.

### 💰 Vente automatique à x2, x3, x10

Réglage `sellAtX` (Réglages → « Vente automatique en profit »), par défaut `2,3,10` :

| Le token atteint | Le bot vend | Ce qu'il reste |
|---|---|---|
| **x2** (+100 %) | 50 % : ta mise est récupérée | 50 %, stop remonté au prix d'entrée |
| **x3** (+200 %) | la moitié du reste (25 % de départ) | 25 % |
| **x10** (+900 %) | tout | — |

- Tu peux mettre d'autres paliers : `1.5,2,5`, `2,5,10,20`… (décimales avec un point). Au 1er palier, le bot vend de quoi récupérer ta mise (x2 → 50 %, x3 → 33 %) ; le reste se répartit, et tout est vendu au dernier palier. S'il saute plusieurs paliers d'un coup, il vend les parts correspondantes en une fois.
- Entre deux paliers, un **stop suiveur** protège le gain : avant x2, il vend si le token retombe de 25 % sous son plus haut (après au moins +40 %) ; après x2, le reste suit à 35 % sous le plus haut et a plus de temps pour viser x10.
- Le stop et l'anti-rug restent actifs. **La plupart des memecoins n'atteignent jamais x2**, et très peu font x10 : beaucoup de trades se termineront par le stop suiveur (petit profit) ou par le stop (perte).
- Champ **vide** = ancienne boucle : tout vendre dès **+20 %** (`quickProfitPct`, au moins 1,2 × le stop). `quickProfitPct` = 0 en plus revient aux sorties du plan : TP1 partiel, cible, suiveur.

**Sur Mac**, la boucle tourne tant que la fenêtre du bot est ouverte : le Mac ne se met pas en veille. En cas d'erreur imprévue, le bot redémarre tout seul en 5 s et reprend ses positions. **Sur téléphone**, elle tourne tant que l'app est ouverte au premier plan.

## Sniping pump.fun : acheter dans les premières secondes, revendre avant le rug

Pendant les 3 premières minutes de chaque token pump.fun, le bot décide sur le **flux en direct** (trade par trade). Il n'attend ni DexScreener ni bougies : un token de 30 secondes n'en a pas encore. Tous les seuils sont en SOL.

**Il achète quand** le lancement montre un intérêt réel :
- au moins 8 acheteurs différents et 1,5 SOL d'achats en 60 s (10 acheteurs en mode très sélectif) ;
- des achats qui accélèrent, avec peu de ventes (au plus 35 % des achats) ;
- une courbe pump.fun remplie à moins de 50 %, sinon c'est trop tard.

L'achat du créateur ne compte pas comme de l'intérêt.

**Il refuse les pièges typiques d'un rug, avant d'acheter :**
- le créateur garde plus de 10 % de l'offre (8 % en mode sélectif) : il pourrait tout vendre d'un coup ;
- des **achats groupés** juste après la création (« bundle », plus de 3 portefeuilles dans les 2 premières secondes) : souvent le créateur qui s'achète lui-même ;
- un seul portefeuille fait plus de 35 % des achats ;
- plus personne n'achète depuis 15 s, ou le créateur a déjà vendu.

**Il achète tout de suite.** Un token sur la courbe pump.fun n'a ni mint authority ni freeze authority : le programme les verrouille. RugCheck ne sait presque rien d'un token de quelques secondes, donc le bot ne l'attend pas (réglage `snipeRugcheck` pour l'exiger quand même).

**100 % sniping (par défaut, `snipeOnly`).** Le bot n'achète que ça : ni tendances ni analyse classique. Il n'interroge même plus DexScreener pour découvrir des tokens, tout vient du flux pump.fun. Si tu désactives ce réglage, un token de plus de 3 minutes passe par l'analyse classique décrite plus bas.

**Revente : par paliers x2 / x3 / x10** (`sellAtX`, voir « Vente automatique à x2, x3, x10 » plus haut ; champ vide → tout vendu dès ×`snipeTargetX`), sauf exceptions :
- **Danger, il vend avant ×2** :
  - les alarmes de rug d'abord : créateur qui vend, gros portefeuille ou foule qui vide la réserve, chute brutale ;
  - stop à −20 % ;
  - plus personne n'achète depuis 20 s ;
  - 8 min au maximum.
- **Gains qui fondent, il vend avant ×2** : après +50 %, un recul de 20 % depuis le plus haut fait tout vendre.
- **Sans paliers, si ça monte encore fort à ×2** (achats qui accélèrent, peu de ventes) : il vend 80 % et garde 20 %. Ce reste est vendu au premier recul de 15 %, à ×5, ou si plus personne n'achète. Dans la vue cerveau, les neurones en sniping ont un anneau rose. Tous les seuils se règlent dans **Réglages → Sniping pump.fun**.

Limites :
- le bundle n'est détectable que pour les tokens vus dès leur création ;
- des achats du même bloc peuvent arriver avant l'abonnement au token ;
- aucun filtre n'arrête tous les rugs. Teste en simulation avant de passer en réel.

## Sniping au lancement, infos X et pump.fun, revente dès qu'il y a du bénéfice

**Au lancement (2 à 20 s après la création, `snipeLaunch`).** Il n'y a pas encore de foule à mesurer. Le bot juge donc ce que le créateur a préparé, à partir des infos du token sur pump.fun (fichier IPFS lu à la création, plusieurs passerelles en même temps) :
- un **compte X** renseigné (obligatoire par défaut, `snipeLaunchNeedX`), plus Telegram, site et description ;
- le créateur garde peu de l'offre et n'a pas fait d'achats groupés dans les 2 premières secondes ;
- au moins 2 vrais acheteurs (hors créateur), 0,3 SOL d'achats et pas de ventes ;
- le créateur n'est pas un **lanceur en série** : 3 autres tokens ou plus en 24 h, il est refusé (2 en mode sélectif) ;
- note de lancement d'au moins 60 (70 en mode sélectif).

Si le lancement ne passe pas, le token reste suivi et peut encore être acheté par le sniping classique quand la foule arrive.

**Infos X (option, clé à toi).** Vue experte → bouton **Clé X** : colle le *Bearer Token* d'une app créée sur console.x.com. La clé reste sur ton PC (`data/xapi.json`, ou la variable `X_BEARER_TOKEN`) et n'est envoyée qu'à X. Le bot compte alors, minute par minute, les posts qui citent l'adresse du token :
- buzz qui monte : bonus à l'achat ;
- buzz qui retombe (moins de la moitié des 5 min d'avant) alors que la position est en bénéfice : revente.

L'API X est **payante à l'usage**, environ 0,005 $ par appel. Les appels sont plafonnés à 60 par heure (`xMaxPerHour`), soit 0,30 $/h au plus. Sans clé, le bot utilise seulement les infos pump.fun.

**API du site pump.fun (`pumpApi`).** Elle sert pour les autres tokens du créateur et les commentaires. Elle n'est **pas officielle** : si elle change ou refuse, le bot continue sans elle, ce n'est jamais une raison de refuser un token.

**Revente dès qu'il y a du bénéfice** (en plus de « tout vendu à ×2 ») :
- **bénéfice verrouillé** : passé +25 %, la position est vendue si elle retombe à +6 %, donc frais couverts ;
- **bénéfice encaissé** : à partir de +15 %, tout est vendu dès que l'élan se retourne, c'est-à-dire :
  - plus aucun achat depuis 8 s ;
  - les ventes dépassent les achats sur 20 s ;
  - ou X en parle beaucoup moins.

Dans la vue cerveau, la fiche d'un memecoin montre ses liens X, Telegram et site, les posts X, le créateur et les commentaires pump.fun. Un token jugé au lancement est marqué 🚀 dans sa fiche.

Limites :
- un compte X renseigné ne prouve rien : un escroc peut mettre le lien d'un compte connu ;
- quelques secondes après le lancement, presque personne n'a encore posté l'adresse sur X ;
- acheter au lancement est le moment le plus risqué : la plupart des tokens pump.fun ne décollent jamais.

## pump.fun en temps réel (achat et vente réactifs)

Le bot suit les memecoins pump.fun **trade par trade** (WebSocket PumpPortal), sans attendre DexScreener :

- **Dès la création** : chaque nouveau token est suivi pendant ses 20 premières minutes (réglable), jusqu’à 300 à la fois. Prix de la courbe, achats/ventes, volume, nombre d’acheteurs et part de la courbe remplie sont calculés en direct.
- **Entrée réactive** : une rafale d’achats (3 en 10 s) déclenche l’analyse du token tout de suite, sans attendre le cycle suivant. Les tokens suivis en direct sont revus toutes les 3 s, sans coût réseau.
- **Sortie instantanée** : une position pump.fun est réévaluée **à chaque trade** (stop, cibles, trailing, rug), au plus toutes les 150 ms, au lieu d’une fois par seconde.
- **Créateur qui vend** : au-delà de 10 % de ses tokens vendus, plus aucun achat ; au-delà de 20 %, la position est vendue à 100 % immédiatement.
- **Exécution réelle** : les tokens pump.fun (courbe ou PumpSwap) sont achetés et vendus via l’API locale de PumpPortal. PumpPortal construit la transaction, le bot la signe sur ton appareil (la clé ne sort jamais) et l’envoie au RPC. Si PumpPortal ne répond pas, Jupiter prend le relais ; si l’ordre est déjà parti, jamais de second ordre.
- **Coût** : PumpPortal prend une petite commission sur chaque trade de son API locale (autour de 0,5 %, à vérifier sur pumpportal.fun), en plus des frais Solana. Le réglage « Réel : trader via pump.fun » la coupe (Jupiter seulement).
- Si le flux est coupé, le bot repasse automatiquement sur DexScreener.

Réglages : groupe **pump.fun en temps réel**.

## Deux chasses en même temps : sniping et tendances

Le bot analyse en continu tous les memecoins Solana qu'il trouve, en deux familles :
- **🍼 Tout juste sortis (sniping)** : chaque création pump.fun est captée à la seconde. Le token entre dans l'analyse dès sa première rafale d'achats. S'ajoutent les nouveaux pools GeckoTerminal et les profils et boosts DexScreener. Ces tokens sont suivis pendant `ageMaxMin` (30 min).
- **🔥 Tendances** : memecoins déjà établis, d'âge quelconque, qui repartent. Ils viennent des tendances Solana de GeckoTerminal (5 min, 1 h, 6 h, 24 h, en rotation toutes les 30 s, en tâche de fond) et des tokens suivis qui ont dépassé 30 min. Critères (`trendCheck`, `src/risk.js`) : volume des 5 dernières minutes au moins 1,2 fois le rythme de l'heure, acheteurs dominants, au moins 40 achats en 5 min, liquidité d'au moins 40 000 $ et au moins 3 % de la market cap (pour écarter les faux volumes), hausse saine (1 h positive, ni chute ni chandelle verticale), market cap de 100 k$ à 50 M$.

Les deux familles passent ensuite par le même circuit : qualité, analyse technique, timing, anti-rug, gain/risque, classement et mode sélectif. Les sorties sont les mêmes aussi : stop, prises de profit, suiveur, sortie d'urgence en cas de rug ou de vente du créateur. Dans la vue cerveau, un anneau orange marque les tendances.

Réglages → « Chasse : tous les memecoins Solana » : activer ou désactiver chaque chasse, et ajuster les seuils des tendances.

## Vendre avant le rug (pump.fun, trade par trade) et 5 positions max

Sur chaque token pump.fun en position, le bot regarde chaque trade et vend **immédiatement**, sans attendre que le prix s'effondre, si :
- **un seul portefeuille** revend au moins 12 % de la réserve SOL de la courbe en 30 s (un initié ou une baleine qui sort, `rugWhaleSellPct`) ;
- **la foule** vide la réserve : ventes moins achats d'au moins 20 % de la réserve en 30 s (`rugNetOutPct`) ;
- **le créateur** vend au moins 5 % de ses tokens (`devSellExitPct`). En mode sélectif, la moindre vente du créateur (1 %) empêche l'achat.

Les mêmes signaux empêchent d'acheter un token qu'on est en train de vider. S'y ajoutent les sorties d'urgence classiques : liquidité retirée, chute brutale, pression vendeuse. Réglages → « Détection de rug ».

**Aucune limite de trades par jour** (`maxTradesPerDay` = 0, illimité, même si tu réactives les garde-fous ; idem pour les actions US). **5 positions simultanées au maximum** (`maxPositions`, 5 par défaut). Ce plafond est toujours respecté, même avec les garde-fous désactivés. Avec un petit capital, le bot en ouvre moins : chaque mise doit rester rentable malgré les frais.

## Mode très sélectif et « Est-ce que ça marche ? »

**Mode très sélectif** (activé par défaut, Réglages → « Mode très sélectif ») : le bot n'achète que les meilleurs memecoins. Ses seuils s'appliquent par-dessus tes réglages, et c'est toujours le plus exigeant qui compte (`src/selective.js`) :
- note ≥ 74, au moins 30 acheteurs en 5 min, achats ≥ 1,5 × ventes, volume 5 min ≥ 5 000 $, liquidité ≥ 10 000 $ (hors courbes pump.fun) ;
- gain possible ≥ 3 × le risque, et seulement le top 25 % des candidats récents ;
- pas de token déjà à +200 % sur 1 h ni en pleine chandelle verticale (+80 % en 5 min) ;
- le créateur vend ne serait-ce que 1 % de ses tokens : écarté.

Tes valeurs ne sont jamais écrasées : décoche le mode et elles reviennent.

**Sniping plus rapide sur pump.fun** : un token qui vient de naître entre dans l'analyse dès sa première rafale d'achats, sans attendre le cycle suivant. Les tokens pump.fun sont revus toutes les 1 à 1,5 s, avec une confirmation de prix en 1,2 s, puisque leur prix est suivi trade par trade.

**Est-ce que ça marche ?** (vue cerveau, sur PC) : résultat net frais compris, % de trades gagnants, gain moyen et perte moyenne, rapport gains ÷ pertes, 20 derniers trades, et un verdict honnête. Il n'y a pas de verdict avant 20 trades, et la vue compare les trades pris en mode sélectif à ceux d'avant. Le critère, c'est le **résultat net**, pas le % de gagnants : 19 petits gains et 1 grosse perte font 95 % de gagnants… et un compte perdant. Aucune stratégie ne garantit de gagner.

## Le meilleur token, avec une mise adaptée à ton capital

- **Beaucoup de tokens en même temps** :
  - téléphone : 500 tokens suivis, 210 ré-analysés toutes les 2 s ;
  - PC : 1 200 tokens suivis, 240 ré-analysés toutes les 2 s ;
  - flux **pump.fun en direct** sur les deux : chaque nouveau token est capté à la seconde.
- **Classement** : chaque candidat qui passe tous les filtres reçoit un rang : score final, plus qualité du pari (gain possible / risque), plus fraîcheur. Le bot le compare aux candidats des 20 dernières minutes et n’achète que ceux du **haut du classement** :
  - top 50 % quand toutes les places sont libres ;
  - top 20 % environ pour la dernière place.

  Il garde ainsi son capital pour les meilleures occasions au lieu d’acheter les premiers venus. Les autres apparaissent en « pas le meilleur ».
- **Frais réduits pour les petits capitaux** (pensé pour 0,2 SOL) :
  - **Dépôt récupéré** : acheter un token ouvre un compte qui bloque environ 0,002 SOL. Après une vente totale, le bot ferme ce compte vide et les 0,002 SOL reviennent au wallet. Avant, ils étaient perdus à chaque trade. Réglage : `closeAccounts`.
  - **Priority fee proportionnée** : via pump.fun, elle est payée en entier à chaque ordre. Elle vaut maintenant 1,5 % de la mise (0,00075 SOL pour 0,05 SOL), au lieu de 0,002 SOL fixes. Les sorties urgentes (rug, créateur qui vend) gardent le maximum pour passer en priorité. Réglages : `priorityPctOfStake`, `priorityMinLamports`, `priorityMaxLamports`.
  - Résultat pour une mise de 0,05 SOL : les frais fixes d'un aller-retour passent d'environ 0,006 SOL (12 %) à 0,0015 SOL (3 %). Les commissions de pump.fun et le slippage s'y ajoutent toujours.
  - La réserve passe de 0,03 à 0,02 SOL : moins de capital immobilisé.
- **Mise proportionnelle au capital** : jamais plus de **10 % du capital par trade** (`maxTradePct`), par exemple 1 SOL de capital → 0,1 SOL maximum. Dans ce plafond, le bot mise de 40 % (token limite) à 100 % (meilleurs tokens) selon la note, le gain possible / risque et la largeur du stop. Exemples :

  | Capital | Meilleur token | Token moyen | Token limite |
  |---|---|---|---|
  | 0,4 SOL | 0,038 SOL | 0,027 SOL | 0,016 SOL |
  | 1 SOL | 0,096 SOL | 0,069 SOL | 0,04 SOL |
  | 5 SOL | 0,48 SOL | 0,35 SOL | 0,2 SOL |

  Le capital monte, les mises montent (intérêts composés). Il baisse, elles baissent : le bot ne mise jamais plus pour « se refaire ». S'ajoutent les plafonds de prudence :
  - 1,5 % de la liquidité du token ;
  - perte au stop ≤ 4 % du capital ;
  - solde disponible.

  Les frais fixes ne doivent pas dépasser 8 % de la mise (`maxFeePct`) et la mise minimale est 0,01 SOL. En dessous d'environ 0,1 SOL de capital, aucune mise n'est possible sans dépasser 10 % : le bot n'achète pas, et le journal dit pourquoi.
- **Nombre de positions selon le capital** : 5 au maximum (`maxPositions`). L'app affiche la mise max par trade et le nombre de places pour ce capital.
- **Baisser les frais** : diminue « Priority fee max » dans Réglages. La mise minimale rentable baisse aussi, ce qui aide pour un petit capital.
- La **simulation** paie maintenant les mêmes frais qu’en réel, dépôt du compte de token compris. Ses résultats sont donc honnêtes pour un petit capital.

## Analyse technique « façon TradingView » et décisions logiques

Avant chaque achat, le bot lit les **bougies 1 minute** du token (GeckoTerminal) et calcule les indicateurs de TradingView :
- **EMA** rapide/lente : tendance ;
- **VWAP** : prix moyen payé par le marché ;
- **RSI** et **MACD** : élan ;
- **volume** : qui pousse, acheteurs ou vendeurs.

Comme la « note technique » de TradingView, chaque indicateur vote (▲ achat, • neutre, ▼ vente). La note va de −1 à +1 : *Vente forte → Achat fort*.

- **Vetos**, jamais d’achat dans ces cas :
  - dump en cours (bougie à −15 %) ;
  - chute de plus de 30 % depuis le plus haut de 10 min ;
  - 3 bougies rouges ;
  - RSI > 92 ;
  - prix à plus de 60 % au-dessus du VWAP ;
  - **essoufflement** : RSI ≥ 85 ou prix étiré au-dessus du VWAP, avec un volume en baisse.
- **Note négative** : refus (« technique ✗ »). **Note positive** (≥ +0,25) : elle confirme l’entrée tout de suite, sans attendre plusieurs observations du prix. Le bot entre donc plus tôt.
- **Jamais bloquant** : si GeckoTerminal est lent ou en pause, le bot attend la note au plus `taWaitSec` (6 s), puis décide avec ses autres contrôles. Il ne fait rien d’autre attendre.
- **Contrôle des données** : une note est ignorée si ses bougies sont trop peu nombreuses, périmées, ou incohérentes avec le prix DexScreener (écart > 25 %).

Chaque décision finale garde sa **liste de contrôles** : marché ✓, qualité ✓, technique ✓, timing ✓, cerveau ✓, gain/risque ✓, anti-rug ✓, prix frais ✓, mise ✓. La version PC l’affiche dans « Décisions logiques », à côté du graphique TradingView (DexScreener) du token et de la jauge de la note. Deux erreurs ont été corrigées en passant :
- un token pouvait apparaître « acheté » avant les vérifications de place et de solde ;
- le bot pouvait acheter sans prix frais après une analyse anti-rug longue. Il ne le fait plus : il ne paie jamais un prix qu’il ne connaît pas.

## Mission du bot et Bitcoin sur 50+ marchés

**Panneau « Mission · capital confié au bot »** (mobile et PC). Il vérifie honnêtement, à partir du capital au démarrage :

- **Rembourser ses frais de trading** : chaque achat et chaque vente comptent leurs frais réels (transaction + priorité, et 0,002 SOL de dépôt de compte de token à l'achat sur Solana, rendu quand le compte est fermé après la vente). La case est cochée quand les gains bruts dépassent les frais payés.
- **Rembourser ses coûts** : 0 $ par défaut, car le bot n'utilise ni IA payante ni API payante. Si tu paies un serveur ou un abonnement, indique-le dans Réglages → Mission & Bitcoin.
- **Faire mieux que l'investissement passif** : comparaison avec « garder ses SOL » et « acheter du Bitcoin au départ ».
- **Objectif ×10** : barre de progression sans extrapolation. Elle montre où tu en es, pas une promesse.

Après un dépôt ou un retrait en réel, touche **Nouveau départ** pour que le calcul reste juste.

**Panneau « Bitcoin · marchés live »**. Le bot lit le prix du Bitcoin sur les plateformes d'échange (CoinGecko) et sur les pools DEX de BTC « emballé » (cbBTC, WBTC… via DexScreener). Il affiche :

- le prix médian ;
- l'écart max entre marchés ;
- les meilleurs écarts « acheter ici → vendre là », avec le gain **après frais**.

Les frais comptés sont 0,1 % par côté, le spread, 0,3 % pour un pool DEX et 0,5 % de bridge quand les deux marchés sont sur des chaînes différentes.

C'est de la **détection seulement**. Profiter d'un écart demande :

- des comptes approvisionnés sur les deux plateformes ;
- des transferts ;
- d'agir avant les robots spécialisés, qui referment ces écarts en millisecondes.

Le bot ne trade donc pas ces écarts : il trade les memecoins. Tu peux masquer ce panneau dans Réglages.

## Day trader actions US automatique (version PC)

> **Désactivé par défaut** : le bot se concentre sur les memecoins Solana. Pour l'activer : Réglages → « Actions US » → « Activer le day trader actions US ».

Le bot PC trade aussi les **actions américaines**, tout seul, pendant la séance de Wall Street (15 h 30 à 22 h, heure de Paris). Il reprend la méthode des skills « Day Trader » de Jake Schincariol (licence MIT), réécrite en JavaScript pour tourner dans le bot sans Python. Chaque minute, il enchaîne :

1. **Scanner** : il surveille ta liste d'actions et attend qu'une bougie de 5 minutes **clôture au-dessus du range des 15 premières minutes** (cassure d'ouverture).
2. **Plan de sortie** : stop au milieu du range, objectif à 2 fois le risque, et tout est clôturé à 15 h 55 (New York).
3. **Time Machine** : il rejoue le reste de la séance **10 000 fois** à partir des bougies de l'action sur 60 jours. Il rejoue aussi la même règle sur chaque séance passée. Pas d'achat si c'est un pile ou face.
4. **Taille** : nombre d'actions entières, limité par ta perte max par trade, ta part max et tes liquidités.
5. **Risque** : perte max par trade et par jour, nombre de trades, fenêtre horaire, marché ouvert, une action par jour. Le contrôle donne PASS ou BLOCK.
6. **Ordre** : un ordre « bracket » chez Alpaca (achat, stop et objectif posés en même temps chez le courtier), ou un achat simulé.

**Modes** (boutons du panneau « Actions US ») :

- **Simulation** (par défaut) : aucun compte, données Yahoo Finance gratuites, argent fictif.
- **Alpaca papier** : un compte gratuit sur alpaca.markets, en argent fictif chez un vrai courtier. Clique sur « Clés Alpaca » et colle les clés du compte *Paper*.
- **Alpaca réel** : uniquement après avoir tapé « REEL ». Le bot passe alors ses ordres seul. Teste d'abord plusieurs semaines en papier.

Les clés Alpaca restent sur ton PC (`rugsniper/data/alpaca.json`, ou les variables `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY`). Elles ne sont jamais renvoyées au navigateur.

À savoir :

- **Avec 25 $**, beaucoup d'actions sont trop chères pour une action entière. Alpaca refuse les fractions dans un ordre bracket. Le bot ignore donc les actions trop chères, et une perte max de 1 $ par trade n'autorise que des stops serrés.
- Ouvrir un compte Alpaca dépend de ton pays : vérifie que la France est acceptée.
- La règle « pattern day trader » (25 000 $) a été supprimée par la FINRA en 2026, mais certains courtiers l'appliquent encore pendant la transition. Active « Respecter la règle pattern day trader » si c'est ton cas.
- Les chiffres du Time Machine viennent du passé de l'action : ce n'est pas une prédiction. Une annonce de résultats, une nouvelle ou une suspension peuvent tout changer.
- Les données viennent de Yahoo Finance (non officiel, peut avoir du retard) ou d'Alpaca (flux IEX gratuit).

## Forex · stratégie Double Structure (version PC, analyse seulement)

Le bot applique automatiquement la checklist « Double Structure » (swing Forex, d'après la vidéo publique de Benjamin Deleuze) sur 16 paires, à chaque clôture de bougie (H1 par défaut, de 30 min à 4 h) :

1. structure 1 : tendance nette (sommets descendants ou creux montants) et sa ligne, qui doit coller au prix ;
2. structure 2 : consolidation, double creux/sommet ou épaule-tête-épaule, détachée ou 2-en-1 ;
3. zone psychologique calée sur les impacts les plus récents, sans clôture au-delà ;
4. EMA 100 du bon côté, clôture franche hors de la zone entre 8 h et 21 h (Paris), sans réintégration ;
5. SL selon Dow, TP sur la clôture du début de la ligne de structure 1, ratio initial ≥ 2,5.

Verdicts : VALIDÉ, À ATTENDRE (avec le niveau de déclenchement), INVALIDÉ, INDÉTERMINABLE, avec la checklist de chaque paire et un lien TradingView. Chaque signal validé est suivi dans un **journal simulé** (1 % par trade, plafonds 2 % / jour, 4 % / semaine, 12 % / mois), en R.

Le bot **ne passe aucun ordre Forex** : la méthode est une méthode d'analyse. Actualités, spread et swap restent à vérifier par toi. Données : Yahoo Finance (gratuites, H2/H4 regroupées depuis H1). Réglages : groupe « Double Structure · Forex ».

## Contrôle avant le réel

Avant de passer en argent réel, le bot vérifie ce que la simulation prouve vraiment. Le contrôle est affiché dans le panneau Mission, dans l'onglet Wallet et dans la confirmation du mode réel :

1. **Échantillon** : au moins 20 trades simulés terminés.
2. **Bénéfice net** : positif après tous les frais, y compris ceux de l'achat et le dépôt du compte de token.
3. **Sans le coup de chance** : encore positif sans le meilleur trade.
4. **Régularité** : chacun des trois tiers de la période est gagnant. Ça doit marcher à chaque fois, pas une seule fois.
5. **Pire chute** : le capital simulé n'a jamais perdu plus de 35 %.
6. **Garde-fous** : perte max par jour ≤ 35 % du capital, mise ≤ 30 %, pause après une série de pertes. S'ils sont désactivés (réglage par défaut), ce point reste rouge : le passage au réel demande alors ta confirmation.
7. **Capital réel** : il permet au moins une mise rentable malgré les frais.

Si un point est rouge, le bot le dit clairement. Tu peux passer outre, mais en connaissance de cause.

Ces règles viennent de deux fiches « Agentic » d'un pack de notes (Load a Brain) : la revue des risques avant la mise en service d'un agent qui dépense de l'argent, et les tests d'agents. On juge le résultat, et ça doit marcher à chaque série. Le pack lui-même n'est pas inclus : sa licence interdit de le republier.

## Où le bot trade : pump.fun (et Padre pour regarder)

- **Les ordres passent par pump.fun.** Réglage **« Uniquement les memecoins pump.fun »**, actif par défaut : le bot ne suit et n'achète que les tokens nés sur pump.fun, encore sur la courbe ou passés sur PumpSwap. Il les achète sur pump.fun via PumpPortal, avec une transaction signée sur ton ordinateur par le wallet du bot. Si PumpPortal ne répond pas, il n'achète pas (pas de détour par Jupiter). Pour **vendre**, Jupiter reste en secours, afin de toujours pouvoir sortir d'une position.
- **TradingView ne passe aucun ordre.** Il n'a jamais servi qu'aux graphiques.
- **Padre** (trade.padre.gg) est un terminal de trading manuel : il n'offre pas d'accès public pour qu'un bot y passe des ordres. Chaque memecoin a donc un bouton **« Ouvrir sur Padre ↗ »** (vue cerveau et vue experte), pour voir le token et ses trades en direct ou trader à la main. Le lien se règle dans Réglages → pump.fun en temps réel (`{mint}` = adresse du token).

## Pourquoi pas directement Phantom ou TradingView ?

- **Phantom** demande une validation manuelle pour *chaque* transaction. Deux choix dans l’onglet Wallet : **« Mon Phantom »** (ouvre RugSniper dans le navigateur intégré de Phantom ; le bot prépare les trades et tu les valides) ou **« Wallet bot »** (100 % automatique, recommandé pour sniper). Tu l’alimentes et tu le vides depuis Phantom, et tu peux **l’importer dans Phantom** (*Ajouter un compte → Importer une clé privée*) pour y voir les trades du bot.
- **TradingView** sert aux graphiques et aux alertes. Il ne peut pas exécuter de swaps sur les DEX (aucun courtier TradingView ne trade les memecoins Solana). Les tokens de quelques minutes n’y sont même pas encore listés, et ses alertes webhook demandent un abonnement payant plus une adresse publique. Le bot fait donc **lui-même l’analyse technique** (voir ci-dessous), puis il trade sur pump.fun via PumpPortal : signature locale et priority fees, la voie la plus rapide.
- **L’app DexScreener** du téléphone n’expose pas ses données aux autres apps. RugSniper lit directement l’API DexScreener (mêmes données). Chaque token a un lien qui ouvre l’app DexScreener.

## Limites à connaître

- **Le bot tourne quand l’app est ouverte au premier plan.** L’écran reste allumé automatiquement. Si tu verrouilles le téléphone ou changes d’app, le système met le bot en pause. Pour du 24h/24, il faudrait un serveur.
- La clé du bot est chiffrée (AES-256, PIN) dans le stockage du navigateur. Ne mets sur ce wallet que ce que tu acceptes de perdre.
- Aucune stratégie n’évite tous les rugs : un dev peut vendre en un seul bloc. Avec les garde-fous désactivés (par défaut), rien n'arrête le bot après une série de pertes : surveille-le, ou coche « Garde-fous activés » pour retrouver le coupe-circuit *Perte max / jour*.

## Développement

```bash
cd rugsniper
npm install
npm test          # tests de la logique (filtres, sorties anti-rug, simulation, wallet)
npm run build     # génère ../docs (servi par GitHub Pages)
```

| Fichier | Rôle |
|---|---|
| `src/dex.js` | DexScreener + GeckoTerminal |
| `src/risk.js` | filtres d’entrée, score, contrôles on-chain, décisions de sortie |
| `src/trader.js` | RPC Solana, Jupiter, trader réel / simulé |
| `desktop/` | version PC : serveur local, flux pump.fun / actualité, tableau de bord |
| `src/narrative.js` | thèmes, chaleur des narratives, bonus de score, lecture RSS |
| `src/engine.js` | boucle scan → achat → suivi → vente (parallèle, multi-chaînes) |
| `src/evm.js` | anti-rug des chaînes EVM (GoPlus) |
| `src/brain.js` | cerveau : poids par chaîne, régime de marché, séries, diversification |
| `src/size.js` | mise variable décidée par le bot |
| `src/plan.js` | cible / stop / trailing décidés par le bot |
| `src/cockpit.js` | panneaux du dashboard |
| `src/wallet.js` | wallet chiffré par PIN |
| `src/main.js` | interface |
