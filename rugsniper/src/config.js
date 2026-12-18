// Réglages par défaut du bot. Tout est modifiable dans l'onglet « Réglages ».
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

// Blockchains analysées. id = identifiant DexScreener, gecko = réseau GeckoTerminal, goplus = identifiant GoPlus (anti-rug EVM).
// Le trading RÉEL n'est branché que sur Solana (Jupiter) : les autres chaînes sont analysées et tradées en simulation.
export const CHAINS = [
  { id: 'solana', label: 'Solana', gecko: 'solana', goplus: null },
  { id: 'base', label: 'Base', gecko: 'base', goplus: '8453' },
  { id: 'bsc', label: 'BNB Chain', gecko: 'bsc', goplus: '56' },
  { id: 'ethereum', label: 'Ethereum', gecko: 'eth', goplus: '1' },
  { id: 'arbitrum', label: 'Arbitrum', gecko: 'arbitrum', goplus: '42161' },
  { id: 'polygon', label: 'Polygon', gecko: 'polygon_pos', goplus: '137' },
  { id: 'avalanche', label: 'Avalanche', gecko: 'avax', goplus: '43114' },
  { id: 'optimism', label: 'Optimism', gecko: 'optimism', goplus: '10' },
];
export const chainLabel = id => CHAINS.find(c => c.id === id)?.label || id;

export const DEFAULTS = {
  // --- Mode ---
  settingsVersion: 17,
  autoStart: true,            // le bot démarre tout seul à l'ouverture de l'app
  mode: 'paper',              // 'paper' = simulation, 'live' = vrais SOL
  signer: 'bot',              // 'bot' = wallet du bot (100 % auto), 'phantom' = ton Phantom (tu valides chaque trade)
  phantomAddress: '',         // ton adresse Phantom (destination des retraits, suivi du solde)
  paperStartSol: 1,

  // --- Réseau ---
  rpcUrl: 'https://api.mainnet-beta.solana.com',
  jupiterBase: 'https://lite-api.jup.ag/swap/v1',
  jupiterApiKey: '',
  useGecko: true,             // source supplémentaire « nouveaux pools » (GeckoTerminal)

  // --- Blockchains analysées (trading réel : Solana seulement) ---
  // Concentré sur les memecoins Solana : toute la capacité d'analyse va à Solana. Les autres chaînes restent activables.
  chain_solana: true, chain_base: false, chain_bsc: false, chain_ethereum: false,
  chain_arbitrum: false, chain_polygon: false, chain_avalanche: false, chain_optimism: false,

  // --- Cadence ---
  scanSec: 2,                 // analyse des tokens suivis (sniping : plus c'est rapide, plus on entre tôt)
  discoverSec: 5,             // recherche de nouveaux tokens (les sources ne publient pas plus vite)
  pollSec: 1,                 // suivi des positions ouvertes (prix en quasi temps réel)

  // --- Taille / risque ---
  tradeSol: 0.05,             // mise utilisée seulement si le capital est inconnu ou si le bot ne décide pas de la mise
  sizeAuto: true,             // le bot décide de la mise de chaque trade
  maxTradePct: 10,            // mise max par trade = 10 % du capital (1 SOL → 0,1 SOL) ; le bot mise 40 à 100 % de ce plafond selon la qualité du token
  maxPositions: 5,            // positions ouvertes en même temps (toujours respecté, même garde-fous désactivés)
  reserveSol: 0.02,           // jamais dépensé (frais réseau, dépôts des comptes de tokens ouverts)
  dailyLossLimitSol: 0.3,     // coupe-circuit : stop si perte du jour >= ce montant
  slippageBps: 1500,          // 15 %
  priorityMaxLamports: 2_000_000, // 0.002 SOL max de priority fee (sorties urgentes : rug, créateur qui vend)
  priorityPctOfStake: 1.5,    // priority fee d'un ordre normal = 1,5 % de la mise (pump.fun la fait payer en entier à chaque ordre)
  priorityMinLamports: 100_000, // 0.0001 SOL au minimum, pour passer vite quand même
  closeAccounts: true,        // après une vente totale, ferme le compte du token : ~0,002 SOL de dépôt reviennent au wallet

  // --- Filtres d'entrée (marché) ---
  ageMinMin: 0,               // sniper : on accepte les tokens dès leur apparition
  ageMaxMin: 30,              // au-delà, ce n'est plus un lancement
  scaleUsdBySol: true,        // seuils en $ (market cap, liquidité, volume) indexés sur le prix du SOL (référence 150 $)
  mcapMin: 8_000,
  mcapMax: 250_000,
  liqMin: 6_000,              // ignoré pour les courbes pump.fun (pas de LP retirable)
  vol5mMin: 2_000,
  buys5mMin: 15,
  buySellRatioMin: 1.15,
  change5mMin: -5,
  change5mMax: 150,
  requireSocials: false,
  minScore: 62,               // score minimum (le bot l'ajuste selon le marché, ses résultats et le nombre de positions)
  confirmScans: 2,            // le bot attend N observations du prix avant d'acheter (0 = achat immédiat)
  maxH1Pct: 400,              // refuse un token déjà monté de plus de X % sur 1 h
  selective: true,            // mode très sélectif : seulement les meilleurs memecoins (voir src/selective.js)
  riskLimits: false,          // garde-fous (perte max/jour, trades/jour, pause après pertes, plafonds de positions et d'exposition). false = aucune limite
  maxTradesPerDay: 0,         // nombre max de trades par jour : 0 = illimité (aucune limite, même avec les garde-fous)
  maxLossStreak: 5,           // garde-fou : pause après N pertes d'affilée
  lossPauseMin: 20,           // durée de cette pause (min)
  maxExposurePct: 70,         // garde-fou : part max du capital engagée en positions
  maxLossTradePct: 4,         // budget de risque : perte max d'un trade (si le stop saute) en % du capital
  maxEntriesPerScan: 5,       // nouveaux achats max par cycle : toutes les places libres peuvent se remplir en même temps (les meilleurs d'abord)
  bestPick: true,             // n'achète que les meilleurs candidats (comparés à ceux des 20 dernières minutes)
  bestPickTop: 50,            // « top X % » exigé quand toutes les places sont libres (plus exigeant quand elles se remplissent)
  autoSlots: true,            // nombre de positions adapté au capital : chaque mise doit rester rentable malgré les frais
  maxFeePct: 8,               // frais max acceptés par trade (transactions + dépôt du compte de token), en % de la mise
  radarMax: 150,              // memecoins affichés dans le cerveau (les derniers analysés)
  watchMax: 500,              // tokens suivis en même temps
  scanBatch: 210,             // tokens ré-analysés à chaque cycle (7 requêtes DexScreener)
  pumpLive: true,             // flux pump.fun en direct : chaque nouveau token est capté à la seconde
  pumpTape: true,             // prix pump.fun trade par trade : analyse dès la création, sortie à chaque trade
  pumpFastEntry: true,        // rafale d'achats sur un token suivi → analysé tout de suite (sans attendre le cycle)
  pumpDevSellExit: true,      // le créateur vend → vente immédiate de 100 % (et plus aucun achat de ce token)
  pumpTrade: true,            // réel : achat/vente des tokens pump.fun directement via PumpPortal (Jupiter en secours)
  pumpOnly: true,             // Solana : uniquement les memecoins pump.fun, achetés sur pump.fun (courbe ou PumpSwap) via PumpPortal
  padreUrl: 'https://trade.padre.gg/trade/solana/{mint}', // lien « Ouvrir sur Padre » ({mint} = adresse du token)
  pumpTrackMin: 20,           // minutes de suivi trade par trade de chaque nouveau token
  pumpTrackMax: 300,          // tokens suivis trade par trade en même temps

  // --- Sniping pump.fun : achat dans les premières minutes, revente avant le rug (voir src/snipe.js) ---
  snipeOn: true,              // décider sur le flux en direct pendant les premières minutes de chaque token pump.fun
  snipeMaxAgeSec: 180,        // fenêtre de sniping (s) : au-delà, le token passe par l'analyse classique
  snipeMinAgeSec: 4,          // quelques secondes de flux avant de juger
  snipeMinBuyers: 8,          // acheteurs différents sur 60 s
  snipeMinBuySol: 1.5,        // SOL achetés sur 60 s
  snipeMaxSellPct: 35,        // ventes ≤ 35 % des achats (en SOL, 60 s)
  snipeMaxTopBuyerPct: 35,    // un seul portefeuille ≤ 35 % des achats
  snipeMaxDevPct: 10,         // le créateur détient ≤ 10 % de l'offre
  snipeMaxBundle: 3,          // portefeuilles qui achètent dans les 2 s après la création (bundle)
  snipeMaxBundleSol: 3,
  snipeMaxCurvePct: 50,       // courbe pump.fun remplie à 50 % max (sinon trop tard)
  snipeMinScore: 60,
  snipeOnly: true,            // 100 % sniping : le bot n'achète QUE des tokens pump.fun tout neufs (pas de tendances ni d'analyse classique)
  snipeTargetX: 2,            // tout vendre dès que la mise est multipliée par 2 (sauf exceptions ci-dessous)
  snipeStopPct: 20,           // exception : stop à −20 %
  snipeTrailActPct: 50,       // exception : après +50 %, un recul de snipeTrailPct depuis le plus haut fait vendre (gains protégés)
  snipeTrailPct: 20,
  snipeMoonbagPct: 20,        // exception : à la cible, si ça monte encore fort, 20 % sont gardés…
  snipeMoonTrailPct: 15,      // …et revendus au premier recul de 15 %
  snipeMoonMaxX: 5,           // …ou à ×5
  snipeMaxHoldMin: 8,         // exception : durée max d'un snipe
  snipeMaxChasePct: 15,       // prix monté de plus de 15 % pendant les vérifications : pas d'achat
  snipeDeadSec: 20,           // plus aucun achat depuis 20 s : sortie
  // Sniping AU LANCEMENT (2 à 20 s après la création) sur les infos pump.fun du token, et ventes dès que le bénéfice est menacé
  snipeLaunch: true,
  snipeLaunchMinSec: 2,       // secondes de flux minimum (pour voir les achats groupés du créateur)
  snipeLaunchMaxSec: 20,      // au-delà : sniping classique (foule mesurée sur 60 s)
  snipeLaunchMinBuyers: 2,    // acheteurs réels (hors créateur) déjà présents
  snipeLaunchMinBuySol: 0.3,
  snipeLaunchNeedX: true,     // compte X obligatoire dans les infos pump.fun du token
  snipeLaunchMinSocials: 1,
  snipeLaunchMinScore: 60,
  snipeMaxCreatorCoins: 3,    // créateur qui a lancé 3 autres tokens ou plus en 24 h : refusé (API pump.fun)
  snipeLockActPct: 25,        // passé +25 %…
  snipeLockPct: 6,            // …vendu s'il retombe à +6 % (frais couverts) : un gain ne redevient pas une perte
  snipeMinProfitPct: 15,      // en bénéfice d'au moins 15 %, vendu dès que l'élan se retourne (pump.fun ou X)
  snipeFadeSec: 8,            // …plus aucun achat depuis 8 s
  // Infos X et pump.fun
  socialOn: true,             // lire les infos pump.fun du token (X, Telegram, site) à sa création
  pumpApi: true,              // API du site pump.fun (non officielle) : créateur en série, commentaires
  xOn: true,                  // API X (clé à ajouter sur le PC, payante à l'usage) : posts qui citent le token
  xMaxPerHour: 60,            // plafond d'appels X par heure (≈ 0,005 $ l'appel)
  xHoldSec: 60,               // position ouverte : posts X relus toutes les 60 s
  snipeRugcheck: false,       // attendre RugCheck avant un snipe (plus lent ; il ne sait presque rien d'un token de quelques secondes)

  // --- Chasse : tous les memecoins Solana ---
  huntNew: true,              // sniping : tokens tout juste sortis (âge ≤ ageMaxMin)
  huntTrend: true,            // tendances : memecoins déjà établis qui repartent (volume qui accélère, acheteurs dominants)
  trendAgeMaxH: 0,            // âge max d'un token « tendance » en heures (0 = aucun : tout memecoin qui repart)
  trendMcapMin: 100_000,
  trendMcapMax: 50_000_000,
  trendLiqMin: 40_000,        // liquidité minimale ($) : on doit pouvoir revendre sans casser le prix
  trendVol5mMin: 8_000,       // volume 5 min minimal ($)
  trendBuys5mMin: 40,         // achats minimum sur 5 min
  trendAccelMin: 1.2,         // volume des 5 dernières min ≥ X × le rythme moyen de l'heure
  trendKeepMin: 30,           // un token « tendance » reste suivi X min après sa dernière apparition dans les tendances

  // --- Mission & Bitcoin multi-marchés ---
  btcMarkets: true,           // veille Bitcoin sur 50+ marchés (plateformes + DEX) et écarts de prix
  missionGoal: 10,            // objectif affiché (×10) : progression réelle, jamais promise
  botCostUsd: 0,              // coûts fixes du bot à rembourser (0 : pas d'IA payante, API gratuites)

  // --- Analyse technique façon TradingView (bougies 1 min GeckoTerminal) ---
  useTA: true,                // EMA, VWAP, RSI, MACD, volume + vetos (dump, pic, RSI extrême) avant chaque achat
  taWaitSec: 6,               // attente max de la note technique ; au-delà, le bot décide avec ses autres contrôles

  // --- Filtres anti-rug (on-chain) ---
  requireMintRevoked: true,
  requireFreezeRevoked: true,
  top10MaxPct: 30,
  topHolderMaxPct: 10,
  rejectIfCheckFails: true,
  evmMaxTaxPct: 10,           // chaînes EVM : taxe achat/vente max (%), via GoPlus
  useRugcheck: true,          // rapport RugCheck.xyz avant chaque achat
  rugcheckMaxScore: 50,       // score de risque normalisé max (0 = sûr, 100 = très risqué)
  rugcheckRejectCritical: true, // rejeter si risque critique (freeze, mint, LP non verrouillée, holders…)
  rugcheckRequired: false,    // rejeter si RugCheck ne répond pas

  // --- Décisions intelligentes ---
  brainOn: true,              // le bot s'adapte : performance par chaîne, régime de marché, série de pertes/gains
  maxPerChainPct: 60,         // diversification : max X % des positions sur une même blockchain

  // --- Le bot décide des prix ---
  autoPrice: true,            // cible, stop, trailing et durée calculés par le bot pour chaque token (selon le gain possible)
  minRewardRisk: 2.5,         // n'achète que si gain possible ≥ X × risque

  // --- Sorties (utilisées seulement si « Le bot décide des prix » est désactivé) ---
  stopLossPct: 25,
  sellAtX: '2,3,10',          // paliers de vente : x2 (mise récupérée), x3, x10 (tout vendu). Vide = boucle de profit ci-dessous
  quickProfitPct: 20,         // boucle de profit : tout vendre dès +20 % (au moins 1,2 × le stop du trade), puis chercher le suivant. 0 = désactivé
  tp1Pct: 40,
  tp1SellPct: 50,
  tp2Pct: 120,
  trailingActivatePct: 20,
  trailingPct: 20,
  maxHoldMin: 15,

  // --- Détection de rug en position ---
  rugLiqDropPct: 35,          // liquidité qui fond de X % depuis l'entrée
  rugTickDropPct: 30,         // chute brutale entre deux ticks
  rugEarlyExit: true,         // pump.fun : vendre AVANT le rug (gros vendeur, réserve qui se vide, créateur qui vend)
  rugWhaleSellPct: 12,        // un seul portefeuille vend ≥ X % de la réserve SOL en 30 s → sortie
  rugNetOutPct: 20,           // ≥ X % de la réserve SOL sortie (ventes − achats) en 30 s → sortie
  devSellExitPct: 5,          // le créateur vend ≥ X % de ses tokens → sortie immédiate
  rugSellPressure: 3,         // ventes 5 min > X × achats et position perdante
};

const KEY = 'rs.settings.v1';

// Anciennes valeurs par défaut remplacées : migrées seulement si l'utilisateur ne les avait pas changées.
const MIGRATIONS = {
  2: { ageMaxMin: [45, 60], vol5mMin: [3000, 2000], buys5mMin: [20, 15], minScore: [60, 55] },
  3: { scanSec: [10, 6], ageMinMin: [1, 0], ageMaxMin: [60, 30] },
  4: { scanSec: [6, 4], maxPositions: [3, 8] },
  5: { pollSec: [3, 2] },
  8: { scanSec: [4, 2], pollSec: [2, 1] },
  7: { minScore: [55, 62], minRewardRisk: [2, 2.5] },
  // 9 : priorité aux memecoins Solana (les autres chaînes et les actions US sont coupées, réactivables dans Réglages)
  // 10 : bot de sniping, 5 positions simultanées max
  10: { maxPositions: [8, 5] },
  11: { maxTradesPerDay: [40, 0], stocksMaxTrades: [3, 0] }, // plus de nombre max de trades par jour
  12: { reserveSol: [0.03, 0.02] }, // petit capital : moins de SOL immobilisé (le dépôt des comptes est récupéré)
  13: { ageMinMin: [0, 3] },
  14: { maxTradePct: [25, 10] },     // mises proportionnelles au capital : 10 % max par trade
  15: { maxEntriesPerScan: [2, 5] }, // plusieurs memecoins achetés en même temps
  16: {},
  17: { ageMinMin: [3, 0] },      // sniping réactivé : les tokens tout neufs peuvent être achetés
  9: { chain_base: [true, false], chain_bsc: [true, false], chain_ethereum: [true, false], chain_arbitrum: [true, false],
    chain_polygon: [true, false], chain_avalanche: [true, false], chain_optimism: [true, false], stocksOn: [true, false] },
};

export function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; }
  const s = { ...DEFAULTS, ...saved };
  const from = Number(saved.settingsVersion) || 1;
  for (let v = from + 1; v <= DEFAULTS.settingsVersion; v++) {
    for (const [k, [oldV, newV]] of Object.entries(MIGRATIONS[v] || {})) if (s[k] === oldV) s[k] = newV;
  }
  s.settingsVersion = DEFAULTS.settingsVersion;
  return s;
}

export function saveSettings(s) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

// Description des champs pour générer le formulaire de réglages.
export const FIELDS = [
  ['Automatisation', [
    ['autoStart', 'Démarrer le bot automatiquement à l’ouverture', 'bool'],
    ['jupiterApiKey', 'Clé API Jupiter (optionnelle, portal.jup.ag)', 'text'],
  ]],
  ['Blockchains analysées (réel : Solana seulement)', CHAINS.map(c => [`chain_${c.id}`, c.label, 'bool'])],
  ['Réseau', [
    ['phantomAddress', 'Ton adresse Phantom', 'text'],
    ['rpcUrl', 'RPC Solana (Helius/QuickNode conseillé)', 'text'],
    ['jupiterBase', 'API Jupiter de secours (v1)', 'text'],
    ['useGecko', 'Source « nouveaux pools » GeckoTerminal', 'bool'],
    ['scanSec', 'Analyse des tokens toutes les (s, min 1,5)', 'num'],
    ['discoverSec', 'Recherche de nouveaux tokens toutes les (s)', 'num'],
    ['pollSec', 'Suivi positions toutes les (s, min 1)', 'num'],
  ]],
  ['Taille & risque', [
    ['paperStartSol', 'Capital simulation (SOL)', 'num'],
    ['sizeAuto', 'Le bot décide de la mise de chaque trade', 'bool'],
    ['tradeSol', 'Mise si le capital est inconnu (SOL)', 'num'],
    ['maxTradePct', 'Mise max par trade (% du capital, ex. 10 % de 1 SOL = 0,1 SOL)', 'num'],
    ['maxPositions', 'Positions simultanées max', 'num'],
    ['autoSlots', 'Nombre de positions adapté au capital', 'bool'],
    ['maxFeePct', 'Frais max par trade (% de la mise)', 'num'],
    ['reserveSol', 'Réserve frais (SOL)', 'num'],
    ['dailyLossLimitSol', 'Perte max / jour (SOL)', 'num'],
    ['maxLossTradePct', 'Perte max par trade (% du capital, si stop)', 'num'],
    ['selective', 'Mode très sélectif (moins de trades, meilleure qualité)', 'bool'],
    ['riskLimits', 'Garde-fous activés (décoché = trades illimités, aucune limite de pertes)', 'bool'],
    ['maxTradesPerDay', 'Trades max par jour (0 = illimité)', 'num'],
    ['maxLossStreak', 'Garde-fou : pause après N pertes d’affilée', 'num'],
    ['lossPauseMin', 'Durée de cette pause (min)', 'num'],
    ['maxExposurePct', 'Garde-fou : capital max engagé (%)', 'num'],
    ['slippageBps', 'Slippage (bps, 1500 = 15 %)', 'num'],
    ['priorityMaxLamports', 'Priority fee max (lamports), sorties urgentes', 'num'],
    ['priorityPctOfStake', 'Priority fee normale (% de la mise)', 'num'],
    ['priorityMinLamports', 'Priority fee min (lamports)', 'num'],
    ['closeAccounts', 'Récupérer le dépôt (~0,002 SOL) en fermant le compte après la vente', 'bool'],
  ]],
  ['Mission & Bitcoin', [
    ['btcMarkets', 'Veille Bitcoin sur 50+ marchés (écarts de prix)', 'bool'],
    ['missionGoal', 'Objectif affiché (×)', 'num'],
    ['botCostUsd', 'Coûts du bot à rembourser ($)', 'num'],
  ]],
  ['Choix du meilleur token', [
    ['bestPick', 'N’acheter que les meilleurs candidats (classement)', 'bool'],
    ['bestPickTop', 'Top X % exigé (places libres)', 'num'],
    ['watchMax', 'Tokens suivis en même temps', 'num'],
    ['scanBatch', 'Tokens ré-analysés par cycle', 'num'],
    ['pumpLive', 'Flux pump.fun en direct', 'bool'],
  ]],
  ['Sniping pump.fun (premières minutes)', [
    ['snipeOn', 'Sniping sur le flux pump.fun en direct', 'bool'],
    ['snipeOnly', '100 % sniping (rien d’autre n’est acheté)', 'bool'],
    ['snipeTargetX', 'Tout vendre quand la mise est multipliée par (×)', 'num'],
    ['snipeMaxAgeSec', 'Fenêtre de sniping (s)', 'num'],
    ['snipeMinBuyers', 'Acheteurs différents min (60 s)', 'num'],
    ['snipeMinBuySol', 'SOL achetés min (60 s)', 'num'],
    ['snipeMaxSellPct', 'Ventes max (% des achats)', 'num'],
    ['snipeMaxTopBuyerPct', 'Plus gros acheteur max (% des achats)', 'num'],
    ['snipeMaxDevPct', 'Part du créateur max (% de l’offre)', 'num'],
    ['snipeMaxBundle', 'Achats groupés au lancement max (portefeuilles)', 'num'],
    ['snipeMaxCurvePct', 'Courbe remplie max (%)', 'num'],
    ['snipeMinScore', 'Note sniping min', 'num'],
    ['snipeStopPct', 'Exception : stop (%)', 'num'],
    ['snipeTrailActPct', 'Exception : gains protégés à partir de (+%)', 'num'],
    ['snipeTrailPct', 'Exception : recul depuis le plus haut qui fait vendre (%)', 'num'],
    ['snipeMoonbagPct', 'Exception : part gardée si ça monte encore à la cible (%)', 'num'],
    ['snipeMaxHoldMin', 'Exception : durée max (min)', 'num'],
    ['snipeDeadSec', 'Exception : vendre si plus d’achat depuis (s)', 'num'],
    ['snipeRugcheck', 'Snipe : attendre RugCheck (plus lent)', 'bool'],
    ['snipeLaunch', 'Sniper dès le lancement (2–20 s) sur les infos pump.fun', 'bool'],
    ['snipeLaunchNeedX', 'Lancement : compte X obligatoire', 'bool'],
    ['snipeLaunchMinBuyers', 'Lancement : acheteurs min', 'num'],
    ['snipeLaunchMinScore', 'Lancement : note min', 'num'],
    ['snipeMaxCreatorCoins', 'Refuser un créateur qui a lancé N tokens en 24 h', 'num'],
    ['snipeLockActPct', 'Bénéfice verrouillé à partir de (+%)', 'num'],
    ['snipeLockPct', '…vendu s’il retombe à (+%)', 'num'],
    ['snipeMinProfitPct', 'Vendre si l’élan se retourne, dès (+%)', 'num'],
    ['socialOn', 'Lire les infos pump.fun (X, Telegram, site)', 'bool'],
    ['pumpApi', 'API pump.fun (créateur en série, commentaires)', 'bool'],
    ['xOn', 'Utiliser l’API X (clé sur ce PC)', 'bool'],
    ['xMaxPerHour', 'API X : appels max par heure', 'num'],
  ]],
  ['Chasse : tous les memecoins Solana', [
    ['huntNew', 'Sniping : tokens tout juste sortis', 'bool'],
    ['huntTrend', 'Tendances : memecoins établis qui repartent', 'bool'],
    ['trendAgeMaxH', 'Tendances : âge max (heures, 0 = aucun)', 'num'],
    ['trendMcapMin', 'Tendances : market cap min ($)', 'num'],
    ['trendMcapMax', 'Tendances : market cap max ($)', 'num'],
    ['trendLiqMin', 'Tendances : liquidité min ($)', 'num'],
    ['trendVol5mMin', 'Tendances : volume 5 min min ($)', 'num'],
    ['trendBuys5mMin', 'Tendances : achats 5 min min', 'num'],
    ['trendAccelMin', 'Tendances : accélération du volume min (×)', 'num'],
  ]],
  ['pump.fun en temps réel', [
    ['pumpTape', 'Prix pump.fun trade par trade (entrée et sortie instantanées)', 'bool'],
    ['pumpFastEntry', 'Analyse immédiate sur rafale d’achats', 'bool'],
    ['pumpDevSellExit', 'Vente immédiate si le créateur vend', 'bool'],
    ['pumpOnly', 'Uniquement les memecoins pump.fun, achetés sur pump.fun', 'bool'],
    ['pumpTrade', 'Réel : trader via pump.fun (PumpPortal), Jupiter en secours', 'bool'],
    ['padreUrl', 'Lien Padre ({mint} = adresse du token)', 'text'],
    ['pumpTrackMin', 'Suivi trade par trade de chaque token (min)', 'num'],
    ['pumpTrackMax', 'Tokens suivis trade par trade', 'num'],
  ]],
  ['Analyse technique (façon TradingView)', [
    ['useTA', 'Analyse technique avant chaque achat (EMA, VWAP, RSI, MACD, volume)', 'bool'],
    ['taWaitSec', 'Attente max de la note technique (s)', 'num'],
  ]],
  ['Entrée : marché (DexScreener)', [
    ['ageMinMin', 'Âge pair min (min)', 'num'],
    ['ageMaxMin', 'Âge pair max (min)', 'num'],
    ['scaleUsdBySol', 'Seuils en $ ajustés au prix du SOL (réf. 150 $)', 'bool'],
    ['mcapMin', 'Market cap min ($)', 'num'],
    ['mcapMax', 'Market cap max ($)', 'num'],
    ['liqMin', 'Liquidité min ($)', 'num'],
    ['vol5mMin', 'Volume 5 min min ($)', 'num'],
    ['buys5mMin', 'Achats 5 min min', 'num'],
    ['buySellRatioMin', 'Ratio achats/ventes min', 'num'],
    ['change5mMin', 'Variation 5 min min (%)', 'num'],
    ['change5mMax', 'Variation 5 min max (%)', 'num'],
    ['requireSocials', 'Exiger site / X / Telegram', 'bool'],
    ['minScore', 'Score minimum (0-100)', 'num'],
    ['confirmScans', 'Observations du prix avant achat (0 = immédiat)', 'num'],
    ['maxH1Pct', 'Refuser si déjà +X % sur 1 h', 'num'],
    ['maxEntriesPerScan', 'Nouveaux achats max par cycle', 'num'],
  ]],
  ['Entrée : anti-rug (on-chain)', [
    ['requireMintRevoked', 'Mint authority révoquée', 'bool'],
    ['requireFreezeRevoked', 'Freeze authority révoquée', 'bool'],
    ['top10MaxPct', 'Top 10 holders max (%)', 'num'],
    ['topHolderMaxPct', 'Plus gros holder max (%)', 'num'],
    ['rejectIfCheckFails', 'Rejeter si vérif impossible', 'bool'],
    ['evmMaxTaxPct', 'Autres chaînes : taxe achat/vente max (%)', 'num'],
  ]],
  ['RugCheck', [
    ['useRugcheck', 'Analyser chaque token avec RugCheck', 'bool'],
    ['rugcheckMaxScore', 'Score de risque max (0-100)', 'num'],
    ['rugcheckRejectCritical', 'Rejeter les risques critiques', 'bool'],
    ['rugcheckRequired', 'Rejeter si RugCheck ne répond pas', 'bool'],
  ]],
  ['Décisions intelligentes', [
    ['brainOn', 'Le bot s’adapte (marché, résultats, chaque blockchain)', 'bool'],
    ['maxPerChainPct', 'Max de positions sur une même chaîne (%)', 'num'],
  ]],
  ['Vente automatique en profit', [
    ['sellAtX', 'Vendre à x… (ex. 2,3,10 · vide = vendre dès +X %)', 'text'],
  ]],
  ['Le bot décide des prix', [
    ['autoPrice', 'Le bot fixe lui-même cible / stop / trailing selon le gain possible', 'bool'],
    ['minRewardRisk', 'Acheter seulement si gain possible ≥ X × risque', 'num'],
  ]],
  ['Sorties fixes (si le bot ne décide pas)', [
    ['stopLossPct', 'Stop loss (%)', 'num'],
    ['quickProfitPct', 'Si pas de paliers : tout vendre dès (+%) (0 = non)', 'num'],
    ['tp1Pct', 'Take profit 1 (%)', 'num'],
    ['tp1SellPct', 'Part vendue au TP1 (%)', 'num'],
    ['tp2Pct', 'Take profit 2 : tout vendre (%)', 'num'],
    ['trailingActivatePct', 'Trailing activé à partir de (%)', 'num'],
    ['trailingPct', 'Trailing stop (% sous le plus haut)', 'num'],
    ['maxHoldMin', 'Durée max en position (min)', 'num'],
  ]],
  ['Détection de rug (sortie d’urgence)', [
    ['rugLiqDropPct', 'Liquidité retirée (%)', 'num'],
    ['rugTickDropPct', 'Chute brutale en 1 tick (%)', 'num'],
    ['rugEarlyExit', 'pump.fun : vendre avant le rug (gros vendeurs, réserve qui se vide)', 'bool'],
    ['rugWhaleSellPct', 'Un portefeuille vend ≥ X % de la réserve en 30 s', 'num'],
    ['rugNetOutPct', 'Réserve sortie ≥ X % en 30 s', 'num'],
    ['devSellExitPct', 'Le créateur vend ≥ X % de ses tokens → sortie', 'num'],
    ['rugSellPressure', 'Pression vendeuse (× achats)', 'num'],
  ]],
];
