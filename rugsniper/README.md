# 🎯 RugSniper — bot de sniping de memecoins Solana (app mobile)

Application mobile installable (PWA) qui :

1. **scanne le marché en direct** via l’API DexScreener (nouveaux profils, boosts) + les nouveaux pools GeckoTerminal ;
2. **note chaque token** (âge, market cap, liquidité, volume 5 min, achats/ventes, momentum, réseaux) ;
3. **vérifie les pièges à rug on-chain** : mint authority et freeze authority révoquées, concentration des holders (top 10, plus gros holder) ;
4. **achète automatiquement** les meilleurs candidats via Jupiter (route pump.fun, PumpSwap, Raydium, Meteora…) ;
5. **décide lui-même des prix** : pour chaque token, le bot estime le *gain possible* (score, place pour monter, flux acheteur, jeunesse) et le *risque* (volatilité), n'achète que si gain ≥ 2 × risque, refuse de courir après un prix qui a déjà bondi pendant l'analyse (ou qui chute), puis fixe sa propre **cible, son stop, son trailing et sa durée** pour cette position ;
6. **revend automatiquement** : TP1 puis stop remonté au prix d'entrée, cible, trailing, sortie si l'élan retombe, durée max (prolongée si le token reste fort), et **sortie d’urgence anti-rug** (liquidité retirée, chute brutale, pression vendeuse).

L’idée « sniper les rugs » : entrer tôt sur les tokens qui ont du flux acheteur et sortir *avant* que le dev ou les gros holders ne vident la liquidité.

## Installation sur le téléphone

1. Ouvre le lien dans **Safari** (iPhone) ou **Chrome** (Android) — pas dans TikTok/Instagram :
   - tout de suite : **https://raw.githack.com/n2k754/web/claude/adoring-wright-3zpgtz/docs/index.html**
   - ou, après activation de GitHub Pages (Settings → Pages → branche `claude/adoring-wright-3zpgtz`, dossier `/docs`) : **https://n2k754.github.io/web/**
2. Android : bouton **📲 Installer** dans l’app, ou menu ⋮ → *Installer l’application*.
   iPhone : bouton Partager → *Sur l’écran d’accueil*.
3. L’icône RugSniper apparaît sur ton écran d’accueil.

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
- **Skills de day trading adaptés aux memecoins** (inspirés du pack `Jakeschincariol/day-trader-skill`, réécrits en JS pour le bot) : *trader-risk* → `src/riskgate.js`, garde-fou PASS/BLOCK avant chaque achat (perte max du jour, trades max/jour, pause après N pertes d'affilée, exposition max du capital) ; *trader-budget* → plafond de mise pour que la perte si le stop saute reste ≤ X % du capital (`maxLossTradePct`) ; *trader-timemachine* → `src/simulate.js`, 10 000 séquences tirées dans tes vrais trades (chance de profit, pire/meilleur 5 %, risque de drawdown, jamais une prédiction) ; *trader-alerts* → alertes d'achat, de vente, de garde-fou et de perte max (vibration + notification). *trader-scanner / entry / exit* existent déjà (`risk.js`, `timing.js`, `plan.js`) ; *trader-broker* = le mode simulation / réel. Non repris : news, analyst et pelosi (actions américaines, sans équivalent pour les memecoins).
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
| **TradingView** | signaux techniques SOL/USDT et graphiques des positions (moteur TradingView de DexScreener) |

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

## Pourquoi pas directement Phantom ou TradingView ?

- **Phantom** demande une validation manuelle pour *chaque* transaction. Deux choix dans l’onglet Wallet : **« Mon Phantom »** (ouvre RugSniper dans le navigateur intégré de Phantom ; le bot prépare les trades et tu les valides) ou **« Wallet bot »** (100 % automatique, recommandé pour sniper). Tu l’alimentes et tu le vides depuis Phantom, et tu peux **l’importer dans Phantom** (*Ajouter un compte → Importer une clé privée*) pour y voir les trades du bot.
- **TradingView** sert aux graphiques et aux alertes. Il ne peut pas exécuter de swaps sur les DEX Solana : il n’est pas plus rapide. Le plus rapide est la signature locale + Jupiter + priority fees, ce que fait l’app.
- **L’app DexScreener** du téléphone n’expose pas ses données aux autres apps. RugSniper lit directement l’API DexScreener (mêmes données). Chaque token a un lien qui ouvre l’app DexScreener.

## Limites à connaître

- **Le bot tourne quand l’app est ouverte au premier plan.** L’écran reste allumé automatiquement. Si tu verrouilles le téléphone ou changes d’app, le système met le bot en pause. Pour du 24h/24, il faudrait un serveur.
- La clé du bot est chiffrée (AES-256, PIN) dans le stockage du navigateur. Ne mets sur ce wallet que ce que tu acceptes de perdre.
- Aucune stratégie n’évite tous les rugs : un dev peut vendre en un seul bloc. Le coupe-circuit *Perte max / jour* arrête le bot.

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
| `src/engine.js` | boucle scan → achat → suivi → vente (parallèle, multi-chaînes) |
| `src/evm.js` | anti-rug des chaînes EVM (GoPlus) |
| `src/brain.js` | cerveau : poids par chaîne, régime de marché, séries, diversification |
| `src/size.js` | mise variable décidée par le bot |
| `src/plan.js` | cible / stop / trailing décidés par le bot |
| `src/cockpit.js` | panneaux du dashboard |
| `src/wallet.js` | wallet chiffré par PIN |
| `src/main.js` | interface |
