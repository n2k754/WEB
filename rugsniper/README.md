# 🎯 RugSniper — bot de sniping de memecoins Solana (app mobile)

Application mobile installable (PWA) qui :

1. **scanne le marché en direct** via l’API DexScreener (nouveaux profils, boosts) + les nouveaux pools GeckoTerminal ;
2. **note chaque token** (âge, market cap, liquidité, volume 5 min, achats/ventes, momentum, réseaux) ;
3. **vérifie les pièges à rug on-chain** : mint authority et freeze authority révoquées, concentration des holders (top 10, plus gros holder) ;
4. **achète automatiquement** les meilleurs candidats via Jupiter (route pump.fun, PumpSwap, Raydium, Meteora…) ;
5. **revend automatiquement** : take profit en 2 temps, trailing stop, stop loss, durée max, et **sortie d’urgence anti-rug** (liquidité retirée, chute brutale, pression vendeuse).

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
- Bandeau « Nouvelle version disponible » quand l’app hébergée a été mise à jour.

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

## 🖥️ Version PC (terminal de trading)

Même bot, mais sur ton ordinateur, avec un tableau de bord néon multi-panneaux et une analyse beaucoup plus large.

**Installation (Windows)**
1. Installe **Node.js LTS** : https://nodejs.org (bouton « LTS », tout par défaut).
2. Télécharge le projet en ZIP : https://github.com/n2k754/web/archive/refs/heads/claude/adoring-wright-3zpgtz.zip, puis dézippe-le.
3. Double-clique **`RugSniper-PC.bat`**. La première fois, il installe ses composants (1 à 2 min), puis ouvre http://localhost:7777.

Sur Mac : double-clique `RugSniper-PC.command` (clic droit → Ouvrir la première fois). En ligne de commande : `cd rugsniper && npm install --omit=dev && npm run pc`.

**Ce que la version PC ajoute**
- **Analyse massive** : jusqu’à 1 200 tokens suivis en même temps, 240 ré-analysés à chaque scan, 6 contrôles anti-rug en parallèle (réglable).
- **Flux pump.fun en direct** (PumpPortal) : chaque nouveau token et chaque migration est capté à la seconde et analysé dès qu’il a 1 minute.
- **Actualité & narratives** : Cointelegraph, CoinDesk, Decrypt, Google News, Reddit (r/solana, r/memecoins…) et les tendances CoinGecko sont lus toutes les 5 min. 16 thèmes (IA, politique, chiens, chats, fêtes…) reçoivent une « chaleur » de 0 à 100. Un token qui colle à un thème chaud gagne jusqu’à +15 points de score. L’anti-rug reste obligatoire.
- **Tableau de bord** : portefeuille, SOL/USD live, tracker IA (meilleur multiplicateur, série gagnante, confiance, latence), réseau neuronal / carte de liquidité (chaque point est un token analysé), courbe de capital, flux d’ordres, distribution des scores, narratives, actualité, positions et journal.

Le serveur n’écoute que sur ton PC (127.0.0.1). Aucune autre machine ni aucun site web ne peut le piloter. Le wallet est chiffré dans `rugsniper/data/`. Garde ce dossier pour toi et sauvegarde ta clé privée.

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
| `src/engine.js` | boucle scan → achat → suivi → vente |
| `src/wallet.js` | wallet chiffré par PIN |
| `src/main.js` | interface |
