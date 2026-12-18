// RugSniper PC : moteur de trading + tableau de bord local (http://localhost:7777).
// Lancement : node desktop/server.js   (ou double-clic sur RugSniper-PC.bat à la racine du dépôt)
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installStorage } from './storage.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.RUGSNIPER_DATA || join(HERE, '..', 'data');
const PORT = Number(process.env.PORT) || 7777;
mkdirSync(DATA, { recursive: true });
installStorage(join(DATA, 'storage.json'));

// Imports après le stockage : le moteur partagé lit localStorage.
const { loadSettings, saveSettings, DEFAULTS, FIELDS, CHAINS } = await import('../src/config.js');
const { Engine } = await import('../src/engine.js');
const { keypairSigner, LiveTrader, Rpc } = await import('../src/trader.js');
const { fetchPairs, solUsd, configureRate } = await import('../src/dex.js');
const { ladderOf } = await import('../src/risk.js');
configureRate({ geckoGapMs: 2500 }); // IP du PC (pas de 4G partagée) : bougies pour l'analyse technique plus fréquentes
const { narrativeBoost, THEMES } = await import('../src/narrative.js');
const { minStakeSol, roundTripCostSol } = await import('../src/costs.js');
const W = await import('../src/wallet.js');
const { BtcWatch } = await import('../src/btcmarkets.js');
const { computeMission } = await import('../src/mission.js');
const { goLiveCheck } = await import('../src/golive.js');
const { perfStats } = await import('../src/perf.js');
const { walletPnl, aimText } = await import('../src/pnl.js');
const { netPnl } = await import('../src/golive.js');
const { Feeds } = await import('./feeds.js');
const { StockEngine, STOCK_DEFAULTS, STOCK_FIELDS } = await import('../src/stocks/engine.js');
const { DSWatch, DS_DEFAULTS, DS_FIELDS } = await import('../src/dstruct/watch.js');

// ------------------------------------------------------------------ réglages PC
const DESKTOP_DEFAULTS = {
  market: 'sol',           // marché choisi dans la vue « cerveau » : sol | multi | stocks | forex
  watchMax: 1200,          // tokens suivis en même temps (le téléphone : 500)
  scanBatch: 240,          // tokens ré-analysés par cycle (8 requêtes DexScreener, dans la limite de 300/min)
  radarMax: 220,           // tokens affichés sur la carte de liquidité
  useNarratives: true,
  narrativeMaxBonus: 15,
  ...STOCK_DEFAULTS,       // day trader actions US (PC seulement)
  ...DS_DEFAULTS,          // stratégie Double Structure sur le Forex (analyse et journal simulé)
};
const DESKTOP_FIELDS = [['PC : carte & narratives', [
  ['radarMax', 'Tokens affichés sur la carte', 'num'],
  ['useNarratives', 'Bonus narratives & actualité', 'bool'],
  ['narrativeMaxBonus', 'Bonus narrative max (points)', 'num'],
]], STOCK_FIELDS, DS_FIELDS];
let settings = { ...loadSettings() };
// Première ouverture sur PC : valeurs PC (plus de tokens en même temps que sur le téléphone). Ensuite, tes réglages priment.
if (!settings.desktopInit) { Object.assign(settings, DESKTOP_DEFAULTS); settings.desktopInit = 1; }
for (const [k, v] of Object.entries(DESKTOP_DEFAULTS)) if (settings[k] === undefined) settings[k] = v;
settings.signer = 'bot';
saveSettings(settings);

// ------------------------------------------------------------------ état
const logs = [];
// Clés Alpaca : sur ce PC seulement (fichier du dossier data, ou variables APCA_API_KEY_ID / APCA_API_SECRET_KEY). Jamais renvoyées au navigateur.
const ALPACA = join(DATA, 'alpaca.json');
function alpacaKeys() {
  if (process.env.APCA_API_KEY_ID && process.env.APCA_API_SECRET_KEY) return { keyId: process.env.APCA_API_KEY_ID, secret: process.env.APCA_API_SECRET_KEY };
  try { return JSON.parse(readFileSync(ALPACA, 'utf8')); } catch { return null; }
}
// Clé de l'API X (Bearer token) : sur ce PC seulement (dossier data, ou variable X_BEARER_TOKEN). Jamais renvoyée au navigateur.
const XAPI = join(DATA, 'xapi.json');
function xKey() {
  if (process.env.X_BEARER_TOKEN) return process.env.X_BEARER_TOKEN.trim();
  try { return JSON.parse(readFileSync(XAPI, 'utf8')).token || null; } catch { return null; }
}
const logKey = e => `${e.svc}|${e.level}|${String(e.msg).replace(/[\d.,]+/g, '#')}`;
function addLog(msg, level = 'info', svc = 'bot') {
  const e = typeof msg === 'object' ? msg : { t: Date.now(), msg, level, svc };
  const i = logs.findIndex(l => e.t - l.t < 180000 && logKey(l) === logKey(e));
  if (i !== -1) { e.n = (logs[i].n || 1) + 1; logs.splice(i, 1); }
  logs.unshift(e);
  if (logs.length > 300) logs.length = 300;
  console.log(`[${new Date(e.t).toLocaleTimeString('fr-FR')}] ${e.svc.padEnd(5)} ${e.msg}`);
}

const feeds = new Feeds({ log: addLog });
const KEEP = join(DATA, 'keep-unlocked.json');
let keypair = null;
if (existsSync(KEEP)) {
  try { keypair = W.importSecret(JSON.parse(readFileSync(KEEP, 'utf8')).secret); } catch { keypair = null; }
}
if (settings.mode === 'live' && !keypair) { settings.mode = 'paper'; saveSettings(settings); }

const series = JSON.parse(localStorage.getItem('rs.desktop.series') || '{"equity":[],"sol":[]}');
const flow = [];                       // décisions et ordres pour le panneau « flux d'ordres »
let engine;

function buildEngine() {
  const wasRunning = engine?.running;
  engine?.dispose();
  engine = new Engine({
    settings,
    signer: keypair ? keypairSigner(keypair) : null,
    onLog: e => addLog(e),
    onUpdate: () => {},
    onTrade: ({ side, pos, reason }) => {
      flow.unshift({ t: Date.now(), side, sym: pos.sym, sol: side === 'buy' ? pos.solIn : pos.sells.at(-1)?.sol ?? 0, reason: reason || '', pnl: pos.pnlSol ?? null, url: pos.url });
      if (flow.length > 120) flow.length = 120;
    },
    hooks: {
      extraTokens: () => (settings.pumpLive ? feeds.extraTokens() : new Map()),
      scoreBoost: pair => (settings.useNarratives ? narrativeBoost(pair, feeds.narratives, settings.narrativeMaxBonus) : null),
      pump: feeds.pump, // prix pump.fun trade par trade : achats sur rafale, sorties instantanées, créateur qui vend
      xToken: xKey,     // API X : posts qui citent le token (achat et revente)
    },
  });
  if (wasRunning) engine.start().catch(e => addLog(e.message, 'err'));
}
buildEngine();

// Day trader actions US : scanner → plan → Time Machine → taille → risque → ordre (simulation interne par défaut)
const stocks = new StockEngine({ settings, keys: alpacaKeys(), log: (m, l) => addLog(m, l, 'stock') });
const syncStocks = () => {
  stocks.s = settings; stocks.keys = alpacaKeys();
  if (settings.stocksOn !== false && !process.env.RUGSNIPER_OFFLINE) stocks.start(); else stocks.stop();
};

// Stratégie Double Structure sur le Forex : analyse à chaque clôture, signaux et journal simulé (aucun ordre Forex)
const ds = new DSWatch({ settings, log: (m, l) => addLog(m, l, 'forex') });
const syncDs = () => { ds.s = settings; if (settings.dsOn !== false && !process.env.RUGSNIPER_OFFLINE) { ds.start(); ds.tick().catch(() => {}); } else ds.stop(); };

// Bitcoin en direct sur 50+ marchés (affichage et détection des écarts seulement)
const btc = new BtcWatch({ log: m => addLog(m, 'warn') });
const syncBtc = () => (settings.btcMarkets !== false && !process.env.RUGSNIPER_OFFLINE ? btc.start() : btc.stop());
let lastSolUsd = null;
async function liveBalance() {
  const w = W.storedWallet();
  if (!w || process.env.RUGSNIPER_OFFLINE) return null;
  try { return await new Rpc(settings.rpcUrl).solBalance(w.pubkey); } catch { return null; }
}
let liveSolCache = null;
setInterval(() => liveBalance().then(v => { if (v != null) liveSolCache = v; }), 60000);
const golive = () => goLiveCheck({ trades: engine.state.trades.filter(t => t.mode === 'paper'), s: settings, liveSol: liveSolCache });
function mission() {
  const ref = engine.missionRef({ solUsd: lastSolUsd, btcUsd: btc.price });
  if (!ref) return null;
  const m = computeMission({ ref, equitySol: engine.equityNow(), solUsd: lastSolUsd, btcUsd: btc.price, feesSol: engine.state.fees?.[settings.mode] || 0, botCostUsd: Number(settings.botCostUsd) || 0, goal: Number(settings.missionGoal) || 10 });
  return m && { ...m, ref };
}

// Échantillons pour les graphiques + narratives
async function sample() {
  try {
    const sol = await solUsd();
    if (sol) { series.sol.push([Date.now(), sol]); lastSolUsd = sol; }
    series.equity.push([Date.now(), equity()]);
    for (const k of ['sol', 'equity']) if (series[k].length > 3000) series[k].splice(0, series[k].length - 3000);
    localStorage.setItem('rs.desktop.series', JSON.stringify(series));
  } catch { /* réseau */ }
}
function equity() {
  const pos = engine.positions.reduce((a, p) => a + (p.valueSol ?? p.solIn), 0);
  const cash = settings.mode === 'live' ? (engine.balance ?? 0) : engine.state.paper.sol;
  return Math.round((cash + pos) * 1e5) / 1e5;
}
setInterval(sample, 10000);
// Wallet en direct : un point par seconde sur les 15 dernières minutes (graphique « Direct » du tableau de bord Sniper)
const equityLive = [];
setInterval(() => { equityLive.push([Date.now(), equity()]); if (equityLive.length > 900) equityLive.shift(); }, 1000);
setInterval(() => feeds.updateNarratives(engine.radar.map(r => r.pair)), 30000);
setInterval(() => { if (settings.mode === 'live') engine.refreshBalance(); }, 30000);

// Débit d'analyse (tokens/min)
const analyzedHist = [];
setInterval(() => { analyzedHist.push([Date.now(), engine.stats.analyzed]); while (analyzedHist.length > 13) analyzedHist.shift(); }, 5000);
const perMin = () => {
  if (analyzedHist.length < 2) return 0;
  const [t0, a0] = analyzedHist[0]; const [t1, a1] = analyzedHist.at(-1);
  return Math.round(((a1 - a0) / Math.max(1, t1 - t0)) * 60000);
};

function tracker() {
  const tr = engine.state.trades.filter(t => t.mode === settings.mode);
  const xs = tr.map(t => t.solOut / t.solIn).filter(Number.isFinite);
  let streak = 0;
  for (const t of tr) { if (t.pnlSol > 0) streak++; else break; }
  const bought = engine.radar.filter(r => r.stage === 'acheté');
  const cands = engine.radar.filter(r => ['candidat', 'confirmation', 'attend un repli', 'acheté'].includes(r.stage));
  return {
    bestX: xs.length ? Math.max(...xs) : 0,
    streak,
    winRate: tr.length ? Math.round((tr.filter(t => t.pnlSol > 0).length / tr.length) * 100) : null,
    trades: tr.length,
    totalPnl: tr.reduce((a, t) => a + t.pnlSol, 0),
    confidence: (bought.length ? bought : cands).length ? Math.round((bought.length ? bought : cands).reduce((a, r) => a + r.score, 0) / (bought.length ? bought : cands).length) : null,
    latencyMs: engine.stats.checkMs || engine.stats.scanMs,
    scanMs: engine.stats.scanMs,
    perMin: perMin(),
  };
}

function snapshot() {
  const w = W.storedWallet();
  return {
    t: Date.now(),
    mode: settings.mode,
    running: engine.running,
    monitoring: engine.monitoring,
    balance: settings.mode === 'live' ? engine.balance : engine.state.paper.sol,
    dayPnl: engine.state.dayPnl || 0,
    equity: series.equity.slice(-2000),
    equityLive,
    equityNow: equity(),
    pnl: walletPnl({ trades: engine.state.trades.filter(t => t.mode === settings.mode), positions: engine.positions, equity: equity(), s: settings }),
    sol: series.sol.slice(-360),
    positions: engine.positions.map(p => ({ id: p.id, sym: p.sym, name: p.name, mint: p.mint, url: p.url, chain: p.chain, pairAddress: p.pairAddress, solIn: p.solIn, solOut: p.solOut, valueSol: p.valueSol, pnlPct: p.pnlPct, openedAt: p.openedAt, tp1Done: p.tp1Done, xDone: p.xDone || 0, aim: aimText(p, settings), snipe: !!p.plan?.snipe, theme: p.theme, priceSrc: p.priceSrc, hunt: p.hunt || 'new', social: engine.social?.snap(p.mint) || null })),
    trades: engine.state.trades.filter(t => t.mode === settings.mode).slice(0, 60).map(t => ({ sym: t.sym, pnlSol: t.pnlSol, net: netPnl(t, settings), x: t.solOut / t.solIn, openedAt: t.openedAt, closedAt: t.closedAt, reason: t.closeReason, url: t.url, theme: t.theme })),
    radar: engine.radar.slice(0, 160).map(r => ({
      mint: r.mint, sym: r.pair.baseToken.symbol, name: r.pair.baseToken.name, score: r.score, stage: r.stage, theme: r.theme,
      liq: r.pair.liquidity?.usd || 0, mcap: r.pair.marketCap || r.pair.fdv || 0, vol5: r.pair.volume?.m5 || 0, ch5: r.pair.priceChange?.m5 ?? null,
      social: r.pair.live?.social || null,
      src: r.src, kind: r.kind || 'new', age: r.ageMin ?? null, dex: r.pair.dexId, chain: r.pair.chainId || 'solana', pairAddress: r.pair.pairAddress, reasons: r.reasons, fails: r.fails, url: r.pair.url, t: r.t, ta: r.ta || null,
    })),
    flow: flow.slice(0, 60),
    decisions: engine.decisions.slice(0, 30),
    funnel: engine.funnel,
    logs: logs.slice(0, 120),
    narratives: feeds.narratives,
    themes: THEMES.map(({ id, label, color }) => ({ id, label, color })),
    news: feeds.news.slice(0, 50),
    feeds: feeds.status,
    stats: { ...engine.stats, watching: engine.watch.size },
    mission: mission(),
    golive: golive(),
    stocks: stocks.snapshot(),
    ds: ds.snapshot(),
    btc: settings.btcMarkets === false ? null : { status: btc.status, data: btc.data && { ...btc.data, markets: btc.data.markets.slice(0, 40) }, history: btc.history.slice(-120) },
    capital: { slots: engine.maxSlots(), minStake: minStakeSol(settings), roundTrip: roundTripCostSol(settings), maxFeePct: settings.maxFeePct, maxStake: (engine.equityNow() ?? 0) * (Number(settings.maxTradePct) || 10) / 100, ladder: ladderOf(settings) },
    tracker: tracker(),
    wallet: { exists: !!w, pubkey: w?.pubkey || null, unlocked: !!keypair, remembered: existsSync(KEEP) },
    market: { id: settings.market, on: marketOn() },
    usdScale: engine.usdScale || null,
    social: { ...(engine.social?.status || {}), hasXKey: !!xKey(), xOn: settings.xOn !== false, socialOn: settings.socialOn !== false },
    perf: perfStats(engine.state.trades.filter(t => t.mode === settings.mode), settings),
    settings,
    fields: [...DESKTOP_FIELDS, ...FIELDS],
  };
}

// ------------------------------------------------------------------ actions (API)
const actions = {
  async start() { if (settings.mode === 'live' && !engine.trader) throw new Error('Déverrouille le wallet pour trader en réel'); await engine.start(); },
  async stop() { engine.stop(); },
  async mode({ mode, force }) {
    if (engine.running) throw new Error('Arrête le bot avant de changer de mode');
    if (mode === 'live' && !keypair) throw new Error('Crée, importe ou déverrouille le wallet d’abord');
    if (mode === 'live' && !force && !golive().ready) throw new Error('Contrôle avant le réel non validé : confirme pour passer outre');
    settings.mode = mode === 'live' ? 'live' : 'paper'; saveSettings(settings); buildEngine();
  },
  async settings({ values }) {
    for (const [k, v] of Object.entries(values || {})) {
      if (!(k in DEFAULTS) && !(k in DESKTOP_DEFAULTS)) continue;
      if (['mode', 'signer', 'settingsVersion', 'stocksBroker', 'market'].includes(k)) continue;   // stocksBroker : bouton dédié (confirmation pour le réel)
      settings[k] = typeof DEFAULTS[k] === 'number' || typeof DESKTOP_DEFAULTS[k] === 'number' ? Number(v) : typeof (DEFAULTS[k] ?? DESKTOP_DEFAULTS[k]) === 'boolean' ? !!v : String(v);
    }
    saveSettings(settings); buildEngine(); syncBtc(); syncStocks(); syncDs();
  },
  async dsScan() { await ds.tick(true); },
  async dsResetSim() { ds.resetSim(); },
  async resetPaper() { if (engine.running) throw new Error('Arrête le bot d’abord'); engine.resetPaper(); engine.makeTrader(); series.equity = []; },
  async missionReset() { engine.missionReset(); },
  async alpacaKeys({ keyId, secret }) {
    keyId = String(keyId || '').trim(); secret = String(secret || '').trim();
    if (!/^[A-Z0-9]{16,40}$/i.test(keyId) || secret.length < 20) throw new Error('Clés Alpaca invalides (Key ID + Secret Key, depuis app.alpaca.markets)');
    writeFileSync(ALPACA, JSON.stringify({ keyId, secret }), { mode: 0o600 });
    syncStocks();
    const acc = await stocks.broker()?.account().catch(e => { throw new Error(`Clés enregistrées, mais Alpaca refuse : ${e.message}`); });
    return { ok: true, account: acc ? { cash: acc.cash, status: acc.status } : null };
  },
  async xKey({ token }) {
    token = String(token || '').trim().replace(/^Bearer\s+/i, '');
    if (!/^[A-Za-z0-9%_\-.~+/=]{40,}$/.test(token)) throw new Error('Bearer token X invalide (Developer Console X → ton app → Keys and tokens → Bearer Token)');
    writeFileSync(XAPI, JSON.stringify({ token }), { mode: 0o600 });
    const r = await engine.social.loadX('So11111111111111111111111111111111111111112', 0);   // un seul appel de vérification (≈ 0,005 $)
    if (r?.state !== 'ok') throw new Error(`Clé enregistrée, mais X répond : ${engine.social.status.x}`);
    return { ok: true };
  },
  async xForget() { if (existsSync(XAPI)) unlinkSync(XAPI); engine.social.x.clear(); engine.social.status.x = 'pas de clé'; },
  async alpacaForget() { if (existsSync(ALPACA)) unlinkSync(ALPACA); settings.stocksBroker = 'sim'; saveSettings(settings); syncStocks(); },
  async stocksMode({ mode, confirm }) {
    if (!['sim', 'alpaca-paper', 'alpaca-live'].includes(mode)) throw new Error('Mode inconnu');
    if (stocks.state.positions.some(p => p.open)) throw new Error('Clôture d’abord les positions actions en cours');
    if (mode !== 'sim' && !alpacaKeys()) throw new Error('Ajoute d’abord tes clés Alpaca');
    if (mode === 'alpaca-live' && confirm !== 'REEL') throw new Error('Confirmation manquante pour l’argent réel');
    settings.stocksBroker = mode; saveSettings(settings); syncStocks();
  },
  async stocksFlatten() { await stocks.flattenAll(); },
  async stocksResetSim() { if (stocks.state.positions.some(p => p.open && p.broker === 'sim')) throw new Error('Clôture d’abord les positions simulées'); stocks.resetSim(); },
  async sellAll() { await engine.panicSellAll(); },
  async sell({ id }) {
    const p = engine.positions.find(x => x.id === id);
    if (!p) throw new Error('Position introuvable');
    await engine.exit(p, { pct: 100, reason: 'vente manuelle', urgent: true }, p.lastPrice);
  },
  async buy({ mint, sol }) {
    const pair = (await fetchPairs([mint])).get(mint);
    if (!pair) throw new Error('Token introuvable sur DexScreener');
    await engine.manualBuy(pair, Number(sol) || settings.tradeSol);
  },
  async walletCreate({ password, keep }) {
    const kp = W.newKeypair();
    await W.saveWallet(kp, password);
    keypair = kp; remember(keep); buildEngine();
    return { secret: W.exportSecret(kp) };
  },
  async walletImport({ secret, password, keep }) {
    const kp = W.importSecret(secret);
    await W.saveWallet(kp, password);
    keypair = kp; remember(keep); buildEngine();
  },
  async walletUnlock({ password, keep }) { keypair = await W.unlockWallet(password); remember(keep); buildEngine(); },
  async walletLock() { if (engine.running && settings.mode === 'live') throw new Error('Arrête le bot d’abord'); keypair = null; remember(false); if (settings.mode === 'live') { settings.mode = 'paper'; saveSettings(settings); } buildEngine(); },
  async walletExport({ password }) { const kp = await W.unlockWallet(password); return { secret: W.exportSecret(kp) }; },
  async withdraw({ to, sol }) {
    if (!keypair) throw new Error('Wallet verrouillé');
    if (engine.running) throw new Error('Arrête le bot avant de retirer');
    const sig = await new LiveTrader(settings, keypair).withdraw(to, sol === 'max' ? 'max' : Number(sol));
    addLog(`Retrait ${sol} SOL → ${to.slice(0, 6)}… (${sig.slice(0, 10)}…)`, 'ok', 'phantom');
    return { sig };
  },
  async refreshNews() { await feeds.refreshNews(); feeds.updateNarratives(engine.radar.map(r => r.pair)); },
};
// Vue « cerveau » : un seul marché à la fois. Changer de marché arrête les autres moteurs
// (les positions memecoins déjà ouvertes restent surveillées et vendues selon les règles).
const MARKETS = ['sol', 'multi', 'stocks', 'forex'];
const isCrypto = m => m === 'sol' || m === 'multi';
function marketOn() {
  const m = settings.market;
  return isCrypto(m) ? engine.running : m === 'stocks' ? settings.stocksOn !== false : settings.dsOn !== false;
}
Object.assign(actions, {
  async market({ id }) {
    if (!MARKETS.includes(id)) throw new Error('Marché inconnu');
    if (id === settings.market) return;
    const wasOn = marketOn();
    engine.stop('changement de marché');
    settings.stocksOn = false; settings.dsOn = false;
    if (isCrypto(id)) for (const c of CHAINS) settings[`chain_${c.id}`] = id === 'multi' || c.id === 'solana';
    settings.market = id;
    saveSettings(settings); buildEngine(); syncStocks(); syncDs();
    addLog(`Marché choisi : ${{ sol: 'memecoins Solana', multi: 'memecoins multi-chaînes', stocks: 'actions US', forex: 'Forex (Double Structure)' }[id]}`, 'ok');
    if (wasOn) await actions.power({ on: true }).catch(e => addLog(`Démarrage en attente : ${e.message}`, 'warn'));
  },
  async power({ on }) {
    const m = settings.market;
    if (isCrypto(m)) return on ? actions.start() : actions.stop();
    if (m === 'stocks') settings.stocksOn = !!on; else settings.dsOn = !!on;
    saveSettings(settings); syncStocks(); syncDs();
  },
});

function remember(keep) {
  if (keep && keypair) writeFileSync(KEEP, JSON.stringify({ secret: W.exportSecret(keypair) }), { mode: 0o600 });
  else if (!keep && existsSync(KEEP)) unlinkSync(KEEP);
}

// ------------------------------------------------------------------ serveur HTTP (local uniquement)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const sseClients = new Set();

const server = http.createServer(async (req, res) => {
  // Protection : seul ce PC peut parler au bot (anti « DNS rebinding » et sites malveillants).
  const host = (req.headers.host || '').split(':')[0];
  if (!['localhost', '127.0.0.1'].includes(host)) { res.writeHead(403).end('Accès local uniquement'); return; }
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  if (url.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(snapshot())); return; }
  if (url.pathname.startsWith('/api/') && req.method === 'POST') {
    // En-tête personnalisé obligatoire : un autre site ne peut pas l'envoyer sans autorisation CORS.
    if (req.headers['x-rugsniper'] !== '1') { res.writeHead(403).end(); return; }
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 1e5) break; }
    const name = url.pathname.slice(5);
    try {
      if (!actions[name]) throw new Error('Action inconnue');
      const out = await actions[name](body ? JSON.parse(body) : {});
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, ...(out || {}) }));
    } catch (e) {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }
  // « / » : tableau de bord Sniper (wallet et PnL en direct) ; « /cerveau » : vue cerveau ; « /expert » : tableau de bord complet.
  const page = { '/': 'sniper.html', '/sniper': 'sniper.html', '/cerveau': 'cerveau.html', '/expert': 'index.html' }[url.pathname];
  // Modules partagés avec l'app mobile (affichage seulement) : /src/*.js en lecture
  const shared = /^\/src\/[a-z0-9]+\.js$/i.test(url.pathname) ? join(HERE, '..', url.pathname) : null;
  const file = shared || join(HERE, 'public', page || url.pathname.replace(/\.\.+/g, ''));
  try {
    const buf = readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(buf);
  } catch { res.writeHead(404).end('Introuvable'); }
});

setInterval(() => {
  if (!sseClients.size) return;
  const data = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const c of sseClients) c.write(data);
}, 1000);

// Le bot tourne en boucle tant qu'on ne l'arrête pas : une erreur imprévue (réseau, API) est notée sans tout arrêter.
process.on('unhandledRejection', e => addLog(`Erreur imprévue (le bot continue) : ${e?.message || e}`, 'warn'));
process.on('uncaughtException', e => {
  console.error(e);
  try { engine?.save?.(); } catch { /* état déjà enregistré */ }
  process.exit(75);   // code « à relancer » : le lanceur Mac redémarre le bot tout seul, positions comprises
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.log(`\n  RugSniper PC tourne déjà : ouvre http://localhost:${PORT} dans ton navigateur.\n`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', async () => {
  console.log(`\n  RugSniper est lancé → http://localhost:${PORT}\n  (laisse cette fenêtre ouverte ; Ctrl+C pour arrêter)\n`);
  if (process.env.RUGSNIPER_OFFLINE) return;   // tests : aucun accès réseau
  feeds.start();
  syncBtc();
  syncStocks();
  syncDs();
  await sample();
  if (settings.autoStart && !process.env.RUGSNIPER_NO_AUTOSTART) {
    actions.start().then(() => addLog('Démarrage automatique', 'ok')).catch(e => addLog(`Démarrage auto en attente : ${e.message}`, 'warn'));
  }
});

export { server, actions, snapshot };
