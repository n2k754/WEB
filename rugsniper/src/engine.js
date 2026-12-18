// Moteur du bot : découverte → analyse → achat → suivi → vente (TP / SL / trailing / anti-rug).
import { discoverTokens, discoverTrends, fetchPairs, fetchCandles, priceInSol, solUsd, configureChains, rememberChain, chainOf, enabledChains } from './dex.js';
import { brainContext, decide, featOf } from './brain.js';
import { riskGate } from './riskgate.js';
import { selectiveView, isSelective, SELECTIVE_DEV_SELL_PCT } from './selective.js';
import { usdFactor, scaledView } from './usdscale.js';
import { inSnipeWindow, snipeCheck, snipePlan, snipeSafety, inLaunchWindow, launchCheck } from './snipe.js';
import { Socials } from './socials.js';
import { qualityCheck } from './quality.js';
import { recordSample, timingDecision } from './timing.js';
import { evmSafetyCheck } from './evm.js';
import { marketCheck, trendCheck, safetyCheck, exitDecision } from './risk.js';
import { planTrade } from './plan.js';
import { parseOhlcv, technicalRating, taSummary } from './ta.js';
import { sizeTrade } from './size.js';
import { capitalSlots, txFeeSol, priorityLamports, ACCOUNT_RENT_SOL, CLOSE_TX_SOL } from './costs.js';
import { rankCandidate, RankBook, pickBar } from './pick.js';
import { Rpc, LiveTrader, PaperTrader, isPumpToken } from './trader.js';
import { rugcheckSummary } from './services.js';
import { tokenInfo, configureJupiter } from './jupiter.js';

const STATE_KEY = 'rs.state.v1';
const usd = n => (n == null ? '—' : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : `$${Math.round(n)}`);
const brief = ta => ({ label: ta.label, rating: ta.rating, veto: ta.veto, ...ta.stats, votes: ta.votes });
const today = () => new Date().toISOString().slice(0, 10);

export function loadState() {
  let st;
  try { st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch { st = null; }
  st ||= {};
  st.positions ||= [];
  st.trades ||= [];
  st.paper ||= null;
  st.blacklist ||= [];
  st.equity ||= { paper: [], live: [] };
  st.fees ||= { paper: 0, live: 0 };   // frais payés (transactions + dépôts de comptes de token), pour la « mission »
  st.mission ||= {};                   // point de départ de la mission par mode : { t, startSol, solUsd, btcUsd }
  if (st.day !== today()) { st.day = today(); st.dayPnl = 0; }
  return st;
}

/** Résumé lisible des infos X et pump.fun d'un token. */
export function socialText(so) {
  const m = so?.meta, X = so?.x, c = so?.creator, out = [];
  if (m?.state === 'ok') out.push([m.twitter && 'compte X', m.telegram && 'Telegram', m.website && 'site'].filter(Boolean).join(' + ') || 'aucun réseau renseigné');
  else if (m) out.push(m.state === 'pending' ? 'infos pump.fun en lecture' : 'infos pump.fun illisibles');
  if (X?.n5 != null) out.push(`X : ${X.n5} posts en 5 min (${X.prev5} avant)`);
  if (c?.state === 'ok') out.push(`créateur : ${c.coins24h} autre(s) token(s) en 24 h${c.graduated ? `, ${c.graduated} réussi(s)` : ''}`);
  if (so?.replies != null) out.push(`${so.replies} commentaire(s) pump.fun`);
  return out.join(' · ') || '—';
}

// Créateur d'un token pump.fun qui vend : au-delà de ces parts de ses tokens, plus d'achat / sortie immédiate.
export const DEV_SELL_BLOCK_PCT = 10;
export const DEV_SELL_EXIT_PCT = 20;

export class Engine {
  /**
   * hooks (optionnels, utilisés par la version PC) :
   *  - extraTokens() → Map(mint → source) : flux supplémentaires Solana (ex. pump.fun en direct) ;
   *  - scoreBoost(pair, m) → { bonus, tags, theme } : bonus de narrative/actualité ;
   *  - pump : PumpFeed (flux pump.fun trade par trade) → prix en direct, sortie à chaque trade, créateur qui vend ;
   *  - xToken() : clé de l'API X (PC seulement) ; social : Socials déjà créé (tests).
   */
  constructor({ settings, signer, onUpdate, onLog, onTrade, onAlert, hooks = {} }) {
    this.hooks = hooks;
    this.pump = hooks.pump || null;
    this.social = hooks.social || new Socials({ settings: () => this.s, xToken: hooks.xToken || (() => null) });   // infos X et pump.fun
    this.launchTimers = new Set();
    this.stats = { analyzed: 0, checked: 0, rejected: 0, bought: 0, scanMs: 0, checkMs: 0 };
    this.s = selectiveView(settings); // mode très sélectif : seuils plus exigeants par-dessus tes réglages
    configureJupiter(settings);
    this.signer = signer; // keypairSigner (bot) ou phantomSigner, null en simulation
    this.onUpdate = onUpdate || (() => {});
    this.onLog = onLog || (() => {});
    this.onTrade = onTrade || (() => {});
    this.onAlert = onAlert || (() => {});
    this.gate = { pass: true, blocks: [], info: { tradesToday: 0, streak: 0, exposurePct: 0 } };
    configureChains(settings);
    this.state = loadState();
    for (const p of this.state.positions) rememberChain(p.mint, p.chain);
    if (!this.state.paper) this.resetPaper();
    this.rpc = new Rpc(settings.rpcUrl);
    this.watch = new Map();      // mint -> { src, firstSeen, nextCheck }
    this.radar = [];             // dernières analyses
    this.blacklist = new Set(this.state.blacklist);
    this.running = false;
    this.busy = new Set();
    this.funnel = { analysed: 0, filtered: 0, quality: 0, ta: 0, timing: 0, brain: 0, rank: 0, bought: 0 }; // entonnoir de décision (cumulé)
    this.safetyCache = new Map(); // mint -> { t, p } vérifications anti-rug déjà lancées
    this.taCache = new Map();     // mint -> { t, v, err } analyse technique (bougies 1 min)
    this.rankBook = new RankBook();  // rangs des candidats récents : le bot achète les meilleurs, pas les premiers venus
    this.decisions = [];          // dernières décisions d'achat, avec la liste des contrôles (✓ / ✗)
    this.analyzing = new Set();  // tokens en cours d'analyse (plusieurs en parallèle)
    this.analyzingKeys = new Map(); // mint -> { chain, key } pour la diversification pendant l'analyse
    this.opening = new Set();    // tokens validés, achat en cours
    this.reservedSol = 0;        // SOL engagés par les achats en cours (évite de dépasser le solde)
    this.skippedLive = new Set();
    this.balance = null;
    this.lastScan = null;
    this.alive = true;
    this.timers = {};
    this.ticks = {};             // fonction de chaque boucle (pour la relancer tout de suite)
    this.inLoop = new Set();     // boucles en cours d'exécution
    this.pumpTimers = new Map(); // mint -> minuterie de la prochaine évaluation sur le flux pump.fun
    this.makeTrader();
    if (this.pump) this.bindPump();
    this.ensureMonitor(); // reprend la surveillance des positions ouvertes (ex. après rechargement)
  }

  /** Arrête définitivement ce moteur (remplacé par un nouveau). */
  dispose() {
    this.alive = false;
    this.running = false;
    Object.values(this.timers).forEach(clearTimeout);
    this.timers = {};
    for (const t of this.pumpTimers.values()) clearTimeout(t);
    this.pumpTimers.clear();
    for (const t of this.launchTimers) clearTimeout(t);
    this.launchTimers.clear();
    clearTimeout(this.fastUi);
    if (this.pump && this.pumpPrev) Object.assign(this.pump, this.pumpPrev);
  }

  makeTrader() {
    this.trader = this.s.mode === 'live'
      ? (this.signer ? new LiveTrader(this.s, this.signer) : null)
      : new PaperTrader(this.s, this.state.paper);
  }

  resetPaper() {
    this.state.paper = { sol: Number(this.s.paperStartSol) || 1, holdings: {} };
    this.state.positions = this.state.positions.filter(p => p.mode !== 'paper');
    if (this.state.mission) delete this.state.mission.paper;
    if (this.state.fees) this.state.fees.paper = 0;
    this.save();
  }

  addFee(sol) { this.state.fees[this.s.mode] = (this.state.fees[this.s.mode] || 0) + sol; }

  /**
   * Point de départ de la mission (capital + prix SOL/BTC au lancement), fixé une fois par mode.
   * Le prix du Bitcoin peut arriver un peu plus tard (veille des marchés) : il est alors ajouté.
   */
  missionRef({ solUsd, btcUsd } = {}) {
    const mode = this.s.mode;
    let r = this.state.mission[mode];
    if (!r) {
      const eq = this.equityNow();
      if (!(eq > 0) || !(solUsd > 0)) return null;
      r = this.state.mission[mode] = { t: Date.now(), startSol: eq, solUsd, btcUsd: btcUsd > 0 ? btcUsd : null };
      this.save();
    } else if (!r.btcUsd && btcUsd > 0) { r.btcUsd = btcUsd; r.btcSolUsd = solUsd; this.save(); }
    return r;
  }

  /** Nouveau départ (ex. après un dépôt ou un retrait en réel, qui fausseraient le calcul). */
  missionReset() { delete this.state.mission[this.s.mode]; this.state.fees[this.s.mode] = 0; this.save(); }

  save() {
    this.state.blacklist = [...(this.blacklist || [])].slice(-2000);
    localStorage.setItem(STATE_KEY, JSON.stringify(this.state));
  }

  /** svc : 'bot' | 'dex' | 'rug' | 'phantom' | 'tv' — sert à l'affichage par service. */
  log(msg, level = 'info', svc = 'bot') { this.onLog({ t: Date.now(), msg, level, svc }); }

  get positions() { return this.state.positions.filter(p => p.mode === this.s.mode && p.open); }

  // ------------------------------------------------------------------ cycle de vie
  async start() {
    if (this.running) return;
    if (this.s.mode === 'live' && !this.trader) throw new Error(this.s.signer === 'phantom' ? 'Connecte Phantom pour trader en réel' : 'Déverrouille le wallet du bot pour trader en réel');
    if (this.state.day !== today()) { this.state.day = today(); this.state.dayPnl = 0; }
    this.running = true;
    this.log(`Bot démarré (${this.s.mode === 'live' ? 'RÉEL' : 'simulation'})`, 'ok');
    this.loop('scan', () => this.scan(), Math.max(1.5, Number(this.s.scanSec) || 2) * 1000, () => this.running);
    this.ensureMonitor();
    await this.refreshBalance();
  }

  /** Stoppe les nouveaux achats. Les positions ouvertes restent surveillées et vendues selon les règles. */
  stop(reason = 'arrêt manuel') {
    if (!this.running) return;
    this.running = false;
    clearTimeout(this.timers.scan); delete this.timers.scan;
    this.log(`Bot arrêté : ${reason}${this.positions.length ? ' — les positions ouvertes restent surveillées' : ''}`, 'warn');
    this.onUpdate();
  }

  /** Surveillance des positions : tourne tant qu'il y a des positions, que le bot soit actif ou non. */
  ensureMonitor() {
    if (this.timers.monitor || !this.trader || !this.positions.length) return;
    this.loop('monitor', () => this.monitor(), Math.max(1, Number(this.s.pollSec) || 1) * 1000, () => this.positions.length > 0);
  }

  get monitoring() { return !!this.timers.monitor; }

  loop(name, fn, every, keepGoing) {
    if (this.timers[name]) return; // jamais deux boucles du même nom
    const tick = async () => {
      if (!this.alive || !keepGoing()) { delete this.timers[name]; return; }
      this.inLoop.add(name);
      try { await fn(); } catch (e) { this.log(`${name === 'scan' ? 'Scan' : 'Suivi'} : ${e.message}`, 'err', 'dex'); } finally { this.inLoop.delete(name); }
      if (this.alive && keepGoing()) this.timers[name] = setTimeout(tick, every);
      else delete this.timers[name];
      this.onUpdate();
    };
    this.ticks[name] = tick;
    this.timers[name] = setTimeout(tick, 0);
  }

  /** Relance une boucle tout de suite (si elle attend son prochain tour). */
  wake(name) {
    if (!this.timers[name] || this.inLoop.has(name) || !this.ticks[name]) return false;
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(this.ticks[name], 0);
    return true;
  }

  // ------------------------------------------------------------------ pump.fun en temps réel
  bindPump() {
    const f = this.pump;
    this.pumpPrev = { onTick: f.onTick, onDevSell: f.onDevSell, onActivity: f.onActivity, onCreate: f.onCreate }; // rendus au flux par dispose()
    const chain = (prev, fn) => (...a) => { try { prev?.(...a); } finally { if (this.alive) fn(...a); } };
    f.onTick = chain(f.onTick, mint => this.fastTick(mint));
    f.onDevSell = chain(f.onDevSell, (mint, T) => this.devSold(mint, T));
    f.onActivity = chain(f.onActivity, mint => this.poke(mint));
    f.onCreate = chain(f.onCreate, m => this.born(m));
    for (const p of this.positions) f.hold(p.mint);
  }

  /** Paire calculée en direct depuis les trades pump.fun (null si coupé, migré ou inconnu). */
  tapePair(mint, sol, maxIdleMs) {
    if (!this.pump || this.s.pumpTape === false || this.s.pumpLive === false || !(sol > 0) || this.pump.status.state !== 'connecté') return null; // flux coupé : DexScreener
    return this.withSocial(this.pump.pairOf(mint, sol, Date.now(), maxIdleMs), mint);
  }

  /**
   * Ajoute à la paire en direct les infos X et pump.fun du token (pair.live.social).
   * Position ouverte : posts X relus toutes les xHoldSec et commentaires pump.fun (pour décider la revente).
   * Token en sniping prometteur (compte X + début de foule) : posts X lus une fois par minute (pour le bonus d'achat).
   */
  withSocial(pair, mint, held = false) {
    if (!pair?.live || !this.social || this.s.socialOn === false) return pair;
    held ||= this.positions.some(p => p.mint === mint);
    const dev = this.pump?.tape.get(mint)?.dev;
    const S = pair.live.snipe;
    const meta = this.social.meta.get(mint);
    const promising = !held && S && S.ageSec <= (Number(this.s.snipeMaxAgeSec) || 180) && meta?.twitter && S.buyers60 >= Math.max(2, (Number(this.s.snipeMinBuyers) || 8) / 2) && S.sellPct < 60;
    pair.live.social = this.social.snap(mint, { dev, x: held || !!promising, xMaxAgeMs: held ? (Number(this.s.xHoldSec) || 60) * 1000 : 60_000, pump: held });
    return pair;
  }

  /**
   * Création d'un token pump.fun : ses infos (X, Telegram, site, créateur) sont lues tout de suite, et le token est
   * analysé dès qu'il a quelques secondes de flux, puis dès que ses infos arrivent (sniping au lancement).
   */
  born(m) {
    if (!this.running || this.s.snipeOn === false || !m?.mint || this.blacklist.has(m.mint)) return;
    const mint = m.mint;
    const asks = this.s.socialOn !== false ? this.social?.request(mint, { uri: m.uri, dev: m.traderPublicKey }) : null;
    if (this.s.snipeLaunch === false || this.s.pumpLive === false || this.s.pumpTape === false) return;
    if (!this.watch.has(mint)) this.watch.set(mint, { src: 'pump.fun lancement', chain: 'solana', firstSeen: Date.now(), nextCheck: 0, seenAt: Date.now() });
    const look = () => {
      const w = this.watch.get(mint);
      if (!this.running || !w || this.analyzing.has(mint) || this.opening.has(mint) || this.busy.has(mint) || this.positions.some(p => p.mint === mint)) return;
      w.nextCheck = 0;
      this.wake('scan');
    };
    const at = ms => { const t = setTimeout(() => { this.launchTimers.delete(t); look(); }, ms); t?.unref?.(); this.launchTimers.add(t); };
    const first = Math.max(0.5, Number(this.s.snipeLaunchMinSec) || 2) * 1000;
    at(first + 50);
    at(first + 1500);
    if (asks) Promise.allSettled(asks).then(() => { if (this.alive) look(); });
  }

  /** Créateur qui vend : seuil de blocage (mode sélectif : la moindre vente). */
  devBlockPct() { return isSelective(this.s) ? SELECTIVE_DEV_SELL_PCT : DEV_SELL_BLOCK_PCT; }

  /**
   * Rafale d'achats sur un token pump.fun : analysé tout de suite, sans attendre le prochain cycle.
   * Sniping : un token qui vient de naître et qui n'est pas encore dans la liste suivie y entre directement.
   */
  poke(mint) {
    if (!this.running || this.s.pumpFastEntry === false || this.s.pumpTape === false) return;
    let w = this.watch.get(mint);
    if (!w && this.s.pumpLive !== false && !this.blacklist.has(mint)) {
      w = { src: 'pump.fun live', chain: 'solana', firstSeen: Date.now(), nextCheck: 0 };
      this.watch.set(mint, w);
    }
    if (!w || this.analyzing.has(mint) || this.opening.has(mint) || this.busy.has(mint)) return;
    w.nextCheck = 0;
    const now = Date.now();
    if (now - (this.lastWake || 0) >= 150 && this.wake('scan')) this.lastWake = now;
  }

  /**
   * Nouveau trade sur un token en position : la position est réévaluée aussitôt (stop, cibles, rug),
   * au plus toutes les 150 ms ; le dernier trade d'une rafale est toujours évalué.
   */
  fastTick(mint) {
    if (this.pumpTimers.has(mint)) return;
    const wait = Math.max(0, 150 - (Date.now() - (this.lastFast?.[mint] || 0)));
    const run = () => {
      this.pumpTimers.delete(mint);
      (this.lastFast ||= {})[mint] = Date.now();
      const pos = this.positions.find(p => p.mint === mint);
      if (!pos || this.busy.has(mint)) return;
      if (!(this.solLast > 0)) { solUsd().then(v => { this.solLast = v; }).catch(() => {}); return; }
      const pair = this.withSocial(this.pump.pairOf(mint, this.solLast, Date.now(), 10 * 60_000), mint, true);
      if (!pair || (this.s.pumpTape === false && !this.devExitNeeded(pair))) return;
      const ex = this.evalPos(pos, pair, priceInSol(pair, this.solLast));
      if (ex) ex.finally(() => this.onUpdate());
      else this.fastUpdate();
    };
    if (wait === 0) run(); else this.pumpTimers.set(mint, setTimeout(run, wait));
  }

  /** Affichage rafraîchi au plus 4 fois par seconde pendant le suivi trade par trade. */
  fastUpdate() {
    if (this.fastUi) return;
    this.fastUi = setTimeout(() => { this.fastUi = null; this.onUpdate(); }, 250);
  }

  devExitPct() { return Number(this.s.devSellExitPct) > 0 ? Number(this.s.devSellExitPct) : DEV_SELL_EXIT_PCT; }
  devExitNeeded(pair) { return this.s.pumpDevSellExit !== false && (pair?.live?.devSoldPct ?? 0) >= this.devExitPct(); }

  /** Le créateur vend : sortie immédiate des positions sur ce token, et plus aucun achat. */
  devSold(mint, T) {
    const pct = Math.round(T.devSoldPct || 0);
    const exitPct = this.devExitPct();
    if (pct >= Math.min(exitPct, DEV_SELL_EXIT_PCT)) { this.blacklist.add(mint); this.watch.delete(mint); }
    const pos = this.positions.find(p => p.mint === mint);
    if (!pos) return;
    if (pct < exitPct && !pos.devWarned) { pos.devWarned = true; this.log(`⚠ ${pos.sym} : le créateur a vendu ${pct}% de ses tokens`, 'warn', 'rug'); }
    if (pct >= exitPct) { this.lastFast && delete this.lastFast[mint]; this.fastTick(mint); }
  }

  /**
   * Décision de sortie pour une position avec une paire donnée (DexScreener ou flux pump.fun).
   * La liquidité n'est comparée qu'à celle mesurée par la même source à l'achat (sinon faux signal de rug).
   */
  evalPos(pos, pair, price) {
    if (!(price > 0)) return null;
    const src = pair.live ? 'tape' : 'dex';
    pos.peakPrice = Math.max(pos.peakPrice, price);
    pos.pnlPct = (price / pos.entryPrice - 1) * 100;
    pos.valueSol = pos.units * price;
    pos.priceSrc = src;
    pos.priceAt = Date.now();
    const same = (pos.liqSrc || 'dex') === src;
    let d = this.devExitNeeded(pair) ? { pct: 100, reason: `RUG : le créateur vend (${pair.live.devSoldPct}% de ses tokens)`, urgent: true } : null;
    d ||= exitDecision(pos, same ? pair : { ...pair, liquidity: {} }, price, this.s);
    pos.lastPrice = price;
    if (same) pos.liq = pair.liquidity?.usd ?? null;
    return d ? this.exit(pos, d, price) : null;
  }

  /** PnL latent (positions ouvertes, au prix du moment). */
  get unrealizedSol() { return this.positions.reduce((a, p) => a + ((p.valueSol ?? p.solIn) - p.solIn), 0); }
  /** PnL du jour en temps réel : réalisé (trades fermés) + latent (positions ouvertes). */
  get dayPnlLive() { return (this.state.dayPnl || 0) + this.unrealizedSol; }

  /** Valeur totale (solde + positions ouvertes) pour la courbe d'equity. Un point toutes les 2 s au plus. */
  equityNow() {
    const cash = this.s.mode === 'live' ? this.balance : this.state.paper.sol;
    if (cash == null) return null;
    return cash + this.positions.reduce((a, p) => a + (p.valueSol ?? p.solIn), 0);
  }

  recordEquity(force = false) {
    const v = this.equityNow();
    if (v == null || !Number.isFinite(v)) return;
    const arr = (this.state.equity[this.s.mode] ||= []);
    const last = arr[arr.length - 1];
    if (!force && last && Date.now() - last.t < 2000) return;
    arr.push({ t: Date.now(), v });
    if (arr.length > 900) arr.splice(0, 300, ...arr.slice(0, 300).filter((_, i) => i % 2 === 0)); // les plus anciens sont condensés
  }

  async refreshBalance() {
    try { this.balance = this.trader ? await this.trader.balance() : null; this.balanceAt = Date.now(); this.recordEquity(); } catch (e) { this.log(`solde : ${e.message}`, 'err', this.signer?.kind === 'phantom' ? 'phantom' : 'bot'); }
    this.onUpdate();
  }

  // ------------------------------------------------------------------ cerveau
  brainCtx() {
    return brainContext({ trades: this.state.trades.filter(x => x.mode === this.s.mode), radar: this.radar, minScore: this.s.minScore });
  }

  /** Positions que le capital permet (chacune avec une mise rentable malgré les frais). */
  maxSlots() { return capitalSlots(this.equityNow() ?? this.balance ?? 0, this.s); }

  /** Répartition courante des positions (ouvertes + en cours d'entrée) par blockchain, pour la diversification. */
  liveBrain() {
    const chainCounts = {};
    const openSyms = new Set();
    for (const p of this.positions) {
      const c = p.chain || 'solana';
      chainCounts[c] = (chainCounts[c] || 0) + 1;
      openSyms.add(`${c}:${String(p.sym).toLowerCase()}`);
    }
    for (const { chain, key } of this.analyzingKeys.values()) { chainCounts[chain] = (chainCounts[chain] || 0) + 1; openSyms.add(key); }
    const s = this.s;
    const multi = s.mode !== 'live' && enabledChains().length > 1; // réel = Solana seulement : pas de plafond par chaîne
    const maxPerChain = multi && s.riskLimits !== false ? Math.max(2, Math.ceil(this.maxSlots() * (Number(s.maxPerChainPct) || 60) / 100)) : 0;
    const openCount = this.positions.length + this.opening.size + this.analyzing.size;
    return { chainCounts, openSyms, maxPerChain, openCount };
  }

  // ------------------------------------------------------------------ scan / entrée
  async scan() {
    const s = this.s;
    const t0 = Date.now();
    this.recordEquity();
    // Découverte espacée (les sources n'émettent pas plus vite) ; l'analyse des tokens suivis, elle, tourne à chaque cycle.
    let tokens = new Map();
    let discoveredNow = false;
    const snipeOnly = s.snipeOn !== false && s.snipeOnly !== false;   // 100 % sniping : seuls les tokens neufs du flux pump.fun comptent
    if (!snipeOnly && Date.now() - (this.lastDiscover || 0) >= (Number(s.discoverSec) || 5) * 1000) {
      this.lastDiscover = Date.now();
      discoveredNow = true;
      const r = await discoverTokens({ useGecko: s.useGecko });
      tokens = r.tokens;
      this.discovered = tokens.size;
      r.errors.forEach(e => this.log(`Source indisponible — ${e}`, 'warn', 'dex'));
    }
    // Tendances : memecoins Solana déjà établis qui repartent (une requête toutes les 30 s, en rotation)
    // (en tâche de fond : le cycle d'analyse n'attend jamais GeckoTerminal ; résultats fusionnés au cycle suivant)
    if (!snipeOnly && s.huntTrend !== false && s.useGecko !== false && !this.trendJob && Date.now() - (this.lastTrend || 0) >= 30_000) {
      this.lastTrend = Date.now();
      this.trendJob = discoverTrends().then(r => { this.trendFound = r; }).catch(() => {}).finally(() => { this.trendJob = null; });
    }
    if (this.trendFound) {
      const r = this.trendFound; this.trendFound = null;
      for (const [mint, info] of r.tokens) tokens.set(mint, { ...(tokens.get(mint) || info), trend: true });
      r.errors.forEach(e => this.log(`Tendances indisponibles — ${e}`, 'warn', 'dex'));
      this.stats.trends = r.tokens.size;
    }
    for (const [mint, src] of this.hooks.extraTokens?.() || []) if (!tokens.has(mint)) tokens.set(mint, { src, chain: 'solana' });
    const now = Date.now();
    const pumpOnly = s.pumpOnly !== false;
    for (const [mint, info] of tokens) {
      if (pumpOnly && (info.chain || 'solana') === 'solana' && !isPumpToken(mint)) continue; // pump.fun seulement
      const w = this.watch.get(mint);
      if (!w && !this.blacklist.has(mint)) this.watch.set(mint, { src: info.src, chain: info.chain, firstSeen: now, nextCheck: 0, trend: !!info.trend, seenAt: now });
      else if (w && info.trend) { w.trend = true; w.seenAt = now; }
    }
    // Purge : tokens neufs après ageMaxMin, tendances quand elles ne sont plus dans les classements, et liste trop longue
    const keepTrend = (Number(s.trendKeepMin) || 30) * 60000;
    for (const [mint, w] of this.watch) {
      const keepNew = snipeOnly ? ((Number(s.snipeMaxAgeSec) || 180) + 30) * 1000 : (s.ageMaxMin + 5) * 60000;
      if (w.trend ? now - (w.seenAt || w.firstSeen) > keepTrend : now - w.firstSeen > keepNew) this.watch.delete(mint);
    }
    while (this.watch.size > (Number(s.watchMax) || 300)) this.watch.delete(this.watch.keys().next().value);

    const due = [...this.watch].filter(([, w]) => w.nextCheck <= now).map(([m]) => m).slice(0, Number(s.scanBatch) || 150);
    this.lastScan = { t: now, discovered: this.discovered ?? tokens.size, watching: this.watch.size, chains: new Set([...this.watch.values()].map(w => w.chain)).size, ms: Date.now() - t0 };
    if (!due.length) return;

    if (this.pump) { this.pump.trackMin = Number(s.pumpTrackMin) || 20; this.pump.trackMax = Number(s.pumpTrackMax) || 300; }
    const sol = await solUsd();
    this.solLast = sol;
    // Tokens pump.fun suivis trade par trade : prix et activité en direct, DexScreener seulement pour les réseaux (toutes les 20 s).
    const tape = new Map();
    for (const mint of due) { const tp = this.tapePair(mint, sol); if (tp) tape.set(mint, tp); }
    const dexDue = due.filter(m => !tape.has(m) || now - (this.watch.get(m).dexAt || 0) > 20_000);
    const pairs = dexDue.length ? await fetchPairs(dexDue, { ttlMs: 1000 }) : new Map();
    this.lastScan.ms = Date.now() - t0; // découverte + prix : durée totale d'un cycle d'analyse
    this.stats.scanMs = this.lastScan.ms;
    const candidates = [];
    const sx = scaledView(s, usdFactor(s, sol)); // seuils en $ indexés sur le prix du SOL
    this.usdScale = { sol, f: usdFactor(s, sol) };
    const brain = s.brainOn !== false ? this.brainCtx() : null;
    let passed = 0;
    for (const mint of due) {
      const w = this.watch.get(mint);
      const dex = pairs.get(mint);
      if (dex) { w.dexAt = now; w.dexInfo = dex.info; w.dexCreated = dex.pairCreatedAt; }
      const tp = tape.get(mint);
      const pair = tp && (!dex || dex.dexId === 'pumpfun') ? { ...tp, info: dex?.info || w.dexInfo || {}, pairCreatedAt: w.dexCreated || tp.pairCreatedAt } : dex;
      if (!pair) { w.nextCheck = now + 30_000; continue; }
      recordSample(w, pair, now);
      // Deux chasses : sniping des tokens tout juste sortis, et tendances (tokens établis qui repartent)
      const ageNow = pair.pairCreatedAt ? (now - pair.pairCreatedAt) / 60000 : 0;
      const trendMode = ageNow > s.ageMaxMin && s.huntTrend !== false;
      if (!trendMode && s.huntNew === false && ageNow <= s.ageMaxMin) { w.nextCheck = now + 60_000; continue; }
      const snipeMode = !trendMode && inSnipeWindow(pair, s);   // premières minutes, flux pump.fun en direct : sniping
      if (snipeOnly && !snipeMode) { w.nextCheck = now + 60_000; continue; }   // 100 % sniping : le reste n'est pas acheté
      let m0 = trendMode ? trendCheck(pair, sx, now) : snipeMode ? snipeCheck(pair, s) : { ...marketCheck(pair, sx, now), kind: 'new' };
      if (snipeMode && !m0.pass && inLaunchWindow(pair, s)) m0 = launchCheck(pair, s);   // toutes premières secondes : décision sur les infos du lancement
      if (s.pumpOnly !== false && (pair.chainId || 'solana') === 'solana' && !isPumpToken(mint, pair.dexId)) { m0.pass = false; m0.fails.push('pas un memecoin pump.fun'); }
      else if ((pair.live?.devSoldPct ?? 0) >= this.devBlockPct()) { m0.pass = false; m0.fails.push(`le créateur a vendu ${pair.live.devSoldPct}% de ses tokens`); }
      else if (s.rugEarlyExit !== false && ((pair.live?.bigSell30 ?? 0) >= (Number(s.rugWhaleSellPct) || 12) || (pair.live?.netOut30 ?? 0) >= (Number(s.rugNetOutPct) || 20))) { m0.pass = false; m0.fails.push(`on vide la réserve (gros vendeur ${pair.live.bigSell30}%, sortie nette ${pair.live.netOut30}% en 30 s)`); }
      else if (pair.live) m0.reasons.push(`pump.fun en direct (${pair.live.buyers5} acheteurs/5 min, courbe ${pair.live.curvePct}%)`);
      const boost = this.hooks.scoreBoost?.(pair, m0); // narratives/actualité (PC)
      if (boost?.bonus) { m0.score = Math.min(100, m0.score + boost.bonus); m0.reasons.push(...boost.tags); }
      if (boost) m0.theme = boost.theme;
      this.funnel.analysed++;
      this.stats.analyzed++;
      const live = s.mode === 'live' && pair.chainId !== 'solana'; // trading réel : Solana seulement
      this.pushRadar({ mint, pair, src: w.src, ...m0, stage: live ? 'simulation seulement' : m0.pass ? 'candidat' : 'filtré' });
      if (m0.pass) passed++;
      if (live) { w.nextCheck = now + 60_000; continue; }
      // Sniping : décision sur le flux en direct, achat immédiat (pas de bougies ni de confirmation à attendre)
      if (snipeMode) {
        if (!m0.pass) { this.funnel.filtered++; w.nextCheck = now + 1_000; continue; }
        this.snipe({ mint, pair, m: m0, src: w.src }, sol);
        w.nextCheck = now + 3_000;
        continue;
      }
      const retryIn = pair.live ? 1_500 : trendMode ? 5_000 : m0.ageMin <= 10 ? 8_000 : 20_000; // flux en direct : revu souvent, sans coût réseau // sniper : les tokens très jeunes sont revus plus souvent
      if (!m0.pass) { this.funnel.filtered++; w.nextCheck = now + retryIn; continue; }
      // 1) qualité : volume truqué, liquidité ridicule, pump déjà fait, vendeurs dominants
      const q = qualityCheck(pair, m0, sx);
      if (q.fails.length) {
        this.funnel.quality++;
        this.pushRadar({ mint, pair, src: w.src, ...m0, fails: [...m0.fails, ...q.fails], stage: 'qualité ✗' });
        w.nextCheck = now + 30_000; continue;
      }
      // 2) analyse technique façon TradingView (bougies 1 min) : lancée en tâche de fond, ne bloque jamais le scan
      const ta = s.useTA !== false ? this.taFor(pair, now) : null;
      const tav = ta?.v;
      if (tav?.ok) m0.ta = brief(tav);
      if (tav?.ok && (tav.veto || tav.rating <= -0.1)) {
        this.funnel.ta++;
        this.pushRadar({ mint, pair, src: w.src, ...m0, fails: [...m0.fails, `technique : ${tav.veto || `${tav.label} (${tav.rating.toFixed(2)})`}`], stage: 'technique ✗' });
        w.nextCheck = now + 15_000; continue;
      }
      // 3) timing : confirmation sur plusieurs observations, pas d'achat sur un pic ni sur un token qui retombe
      let tm = timingDecision(w.hist, { s, pump: pair.dexId === 'pumpfun' }, now);
      // Les bougies donnent déjà l'historique : une note technique positive confirme sans attendre d'autres observations.
      if (tm.action === 'wait' && /confirmation/.test(tm.reason || '') && tav?.ok && tav.rating >= 0.25) tm = { action: 'buy', adjust: 0, note: `confirmé par l'analyse technique (${tav.label})` };
      // Note technique attendue dans quelques secondes : on l'attend plutôt que d'acheter à l'aveugle.
      // (Sauf si l'utilisateur a choisi l'achat immédiat : confirmScans = 0.)
      if (tm.action === 'buy' && ta?.pending && Number(s.confirmScans ?? 2) > 0) tm = { action: 'wait', adjust: 0, reason: 'analyse technique en cours' };
      if (tm.action === 'wait' && m0.score >= s.minScore - 5) this.prewarmSafety(mint, pair); // l'anti-rug se fait pendant l'attente : l'achat sera instantané
      if (tm.action !== 'buy') {
        const wait = tm.action === 'wait';
        if (!wait) this.funnel.timing++;
        this.pushRadar({ mint, pair, src: w.src, ...m0, reasons: [...m0.reasons, ...q.reasons], fails: wait ? m0.fails : [...m0.fails, tm.reason], stage: wait ? (/repli/.test(tm.reason) ? 'attend un repli' : /technique/.test(tm.reason) ? 'analyse technique…' : 'confirmation') : 'timing ✗' });
        w.nextCheck = now + (wait ? (ta?.pending ? 1_500 : pair.live ? 1_000 : 2_500) : 12_000); continue;
      }
      const feat = featOf(pair, m0);
      const taAdj = tav?.ok ? tav.adjust : 0;
      const m = { ...m0, score: Math.max(0, Math.min(100, m0.score + q.adjust + tm.adjust + taAdj)), reasons: [...m0.reasons, ...q.reasons, ...(tav?.ok ? [`technique ${tav.label}`] : []), ...(tm.note ? [tm.note] : [])] };
      m.checks = [
        { k: 'Marché', ok: true, txt: `score ${m0.score}/100 · liq ${usd(pair.liquidity?.usd)} · MC ${usd(m0.mcap)} · ${Math.round(m0.ageMin)} min` },
        { k: 'Qualité', ok: true, txt: q.reasons.join(' · ') || 'aucun piège détecté' },
        { k: 'Technique', ok: tav?.ok ? true : null, txt: tav ? taSummary(tav) : (ta?.why || 'désactivée') },
        { k: 'Timing', ok: true, txt: tm.note || 'dynamique saine' },
      ];
      if (brain) {
        const d = decide({ pair, m, src: w.src, feat }, brain, this.liveBrain());
        if (d.skip) { this.funnel.brain++; this.pushRadar({ mint, pair, src: w.src, ...m, fails: [...m.fails, d.skip], stage: 'cerveau ✗' }); w.nextCheck = now + 15_000; continue; }
        if (!d.pass) { this.funnel.brain++; w.nextCheck = now + retryIn; continue; }
        m.checks.push({ k: 'Cerveau', ok: true, txt: `score ${d.score ?? m.score}${d.notes?.length ? ` · ${d.notes.join(' · ')}` : ''}` });
        candidates.push({ mint, pair, m, brain: d, src: w.src, feat });
      } else if (m.score >= s.minScore) candidates.push({ mint, pair, m, src: w.src, feat });
      else w.nextCheck = now + retryIn;
    }

    if (discoveredNow || candidates.length) this.log(`Scan : ${this.discovered ?? tokens.size} tokens découverts sur ${this.lastScan.chains} chaîne${this.lastScan.chains > 1 ? 's' : ''}, ${due.length} analysés, ${passed} passent les filtres, ${candidates.length} candidat${candidates.length > 1 ? 's' : ''}`, 'info', 'dex');
    // Classement : gain/risque calculé ici (pur, instantané), rang de chaque candidat, comparaison aux candidats récents.
    const slots = this.maxSlots();
    for (const c of candidates) {
      c.plan = s.autoPrice !== false ? planTrade(c.pair, c.m, s) : null;
      c.rank = rankCandidate(c, c.plan, s);
      if (!c.plan || c.plan.ok) this.rankBook.add(c.mint, c.rank, now);
    }
    candidates.sort((a, b) => b.rank - a.rank || a.m.ageMin - b.m.ageMin); // le meilleur d'abord, à égalité le plus frais
    let started = 0;
    const gate = this.checkGate();
    if (!gate.pass) for (const c of candidates) this.pushRadar({ mint: c.mint, pair: c.pair, src: c.src, ...c.m, fails: [...c.m.fails, ...gate.blocks], stage: 'garde-fou ⛔' });
    const maxEntries = s.riskLimits === false ? Infinity : Math.max(1, Number(s.maxEntriesPerScan) || 2);

    // Plusieurs tokens analysés ET achetés en même temps (sans attendre la fin du scan suivant).
    for (const c of candidates) {
      if (!this.running) break;
      if (s.riskLimits !== false && -this.state.dayPnl >= s.dailyLossLimitSol) { this.onAlert('dayloss', 'Perte max du jour atteinte', 'Le bot est arrêté'); this.stop('perte max du jour atteinte'); break; }
      const room = slots - this.positions.length - this.opening.size;
      if (room <= 0 || this.analyzing.size >= room + 3) break; // quelques analyses d'avance : certaines seront rejetées
      if (this.positions.some(p => p.mint === c.mint) || this.analyzing.has(c.mint) || this.opening.has(c.mint)) continue;
      if (!gate.pass) break; // PASS/BLOCK : aucune nouvelle entrée tant qu'une limite est dépassée
      if (started >= maxEntries) break; // il choisit les meilleurs du cycle ; les autres seront réévalués au prochain
      if (c.plan && !c.plan.ok) {
        this.pushRadar({ mint: c.mint, pair: c.pair, src: c.src, ...c.m, fails: [...c.m.fails, `${c.plan.why} < ${s.minRewardRisk}`], stage: 'gain/risque insuffisant' });
        if (this.watch.get(c.mint)) this.watch.get(c.mint).nextCheck = Date.now() + 20_000;
        continue;
      }
      // Barre recalculée à chaque achat lancé : chaque place restante exige un token encore meilleur.
      const free = slots - this.positions.length - this.opening.size - started;
      const pick = s.bestPick !== false ? pickBar(this.rankBook, { free, slots, top: Number(s.bestPickTop) || 50 }) : { bar: null };
      if (pick.bar != null && c.rank < pick.bar) {
        // Pas assez bon comparé aux candidats récents : il garde sa place (et son capital) pour mieux.
        this.funnel.rank++;
        this.pushRadar({ mint: c.mint, pair: c.pair, src: c.src, ...c.m, fails: [...c.m.fails, `rang ${c.rank} < ${pick.bar} (top ${pick.topPct}% exigé)`], stage: 'pas le meilleur' });
        if (this.watch.get(c.mint)) this.watch.get(c.mint).nextCheck = Date.now() + 6_000;
        continue;
      }
      c.m.checks?.push({ k: 'Classement', ok: true, txt: `rang ${c.rank}${pick.bar != null ? ` ≥ barre ${pick.bar} (top ${pick.topPct}% des ${pick.n} derniers candidats)` : ' (pas encore assez de candidats pour comparer)'} · ${slots} place${slots > 1 ? 's' : ''} pour ce capital` });
      if (brain) { // plusieurs entrées partent en parallèle : on revérifie la diversification avec l'état du moment
        const d = decide(c, brain, this.liveBrain());
        if (d.skip) { this.pushRadar({ mint: c.mint, pair: c.pair, src: c.src, ...c.m, fails: [...c.m.fails, d.skip], stage: 'cerveau ✗' }); continue; }
        c.brain = d;
      }
      started++;
      this.analyzing.add(c.mint);
      this.analyzingKeys.set(c.mint, { chain: c.pair.chainId || 'solana', key: `${c.pair.chainId || 'solana'}:${String(c.pair.baseToken.symbol).toLowerCase()}` });
      this.tryEnter(c, sol)
        .catch(e => this.log(`Analyse ${c.pair.baseToken.symbol} : ${e.message}`, 'err'))
        .finally(() => { this.analyzing.delete(c.mint); this.analyzingKeys.delete(c.mint); this.onUpdate(); });
    }
  }

  /** Lance l'achat d'un snipe (même chemin que les autres achats : places, solde, prix frais, mise), sans attendre le cycle. */
  snipe(c, solUsdPrice) {
    const { mint, pair, m } = c;
    if (!this.running || this.positions.some(p => p.mint === mint) || this.analyzing.has(mint) || this.opening.has(mint) || this.busy.has(mint)) return;
    if (this.positions.length + this.opening.size + this.analyzing.size >= this.maxSlots()) {
      this.pushRadar({ mint, pair, src: c.src, ...m, fails: [...m.fails, 'toutes les places sont prises'], stage: 'candidat' });
      return;
    }
    const gate = this.checkGate();
    if (!gate.pass) { this.pushRadar({ mint, pair, src: c.src, ...m, fails: [...m.fails, ...gate.blocks], stage: 'garde-fou ⛔' }); return; }
    const S = pair.live.snipe;
    m.checks = [{ k: m.kind === 'launch' ? 'Lancement' : 'Sniping', ok: true, txt: `${S.ageSec} s · ${S.buyers60} acheteurs et ${S.buySol60} SOL en 60 s · ventes ${S.sellPct}% · plus gros acheteur ${S.topBuyerPct}% · créateur ${S.devPct}% · courbe ${pair.live.curvePct}%` }];
    const so = pair.live.social;
    if (so) m.checks.push({ k: 'X / pump.fun', ok: true, txt: socialText(so) });
    this.analyzing.add(mint);
    this.analyzingKeys.set(mint, { chain: 'solana', key: `solana:${String(pair.baseToken.symbol).toLowerCase()}` });
    this.tryEnter({ ...c, plan: snipePlan(this.s), snipe: true }, solUsdPrice)
      .catch(e => this.log(`Snipe ${pair.baseToken.symbol} : ${e.message}`, 'err'))
      .finally(() => { this.analyzing.delete(mint); this.analyzingKeys.delete(mint); this.onUpdate(); });
  }

  /** Garde-fou de risque : PASS/BLOCK avant tout nouvel achat. Prévient (alerte) quand l'état change. */
  checkGate() {
    const invested = this.positions.reduce((a, p) => a + (p.solIn - (p.solOut || 0)), 0) + this.reservedSol;
    const g = riskGate({ trades: this.state.trades.filter(x => x.mode === this.s.mode), investedSol: invested, equity: this.equityNow() ?? this.balance ?? 0, dayPnl: this.state.dayPnl || 0, s: this.s });
    const was = this.gate.pass;
    this.gate = g;
    if (was && !g.pass) { this.log(`⛔ Garde-fou : entrées suspendues — ${g.blocks.join(' · ')}`, 'warn'); this.onAlert('block', 'Garde-fou : achats suspendus', g.blocks.join(' · ')); }
    else if (!was && g.pass) { this.log('✅ Garde-fou : entrées reprises', 'ok'); this.onAlert('resume', 'Garde-fou : achats repris', ''); }
    return g;
  }

  /**
   * Analyse technique d'une paire, sans jamais bloquer : renvoie le dernier résultat connu et relance
   * la lecture des bougies en tâche de fond quand il a plus de 30 s.
   * → { v } résultat ; { pending: true } réponse attendue sous peu ; { why } indisponible (le bot décide sans).
   */
  taFor(pair, now = Date.now()) {
    const mint = pair.baseToken.address;
    let e = this.taCache.get(mint);
    if (!e || (now - e.t > 30_000 && !e.loading)) {
      const prev = e;
      e = { t: now, loading: true, v: prev?.v, err: null };
      this.taCache.set(mint, e);
      const price = parseFloat(pair.priceUsd);
      fetchCandles(pair)
        .then(j => { e.v = technicalRating(parseOhlcv(j), { priceUsd: price > 0 ? price : null }); e.err = null; })
        .catch(err => { e.err = err.message; })
        .finally(() => { e.loading = false; e.t = Date.now(); });
      if (this.taCache.size > 400) this.taCache.delete(this.taCache.keys().next().value);
    }
    if (e.v && now - e.t < 60_000) return { v: e.v };
    if (e.loading && now - e.t < (Number(this.s.taWaitSec) || 6) * 1000) return { pending: true };
    return { why: e.err ? `analyse technique indisponible (${e.err})` : 'analyse technique trop lente' };
  }

  /** Mémorise une décision d'achat (ou de refus) avec tous les contrôles, pour l'afficher et la vérifier. */
  decide(c, verdict, why, extra = []) {
    const { pair, m } = c;
    this.decisions.unshift({
      t: Date.now(), verdict, why, sym: pair.baseToken.symbol, mint: c.mint, chain: pair.chainId || 'solana', url: pair.url,
      score: m.score, checks: [...(m.checks || []), ...extra],
    });
    if (this.decisions.length > 40) this.decisions.length = 40;
  }

  /** Vérification anti-rug avec cache 90 s : le résultat est partagé entre la pré-vérification et l'achat. */
  safetyFor(mint, pair) {
    const c = this.safetyCache.get(mint);
    if (c && Date.now() - c.t < 90_000) return c.p;
    const s = this.s;
    const p = (pair.chainId && pair.chainId !== 'solana'
      ? evmSafetyCheck({ pair, s })
      : safetyCheck({ pair, s, rpc: this.rpc, tokenInfo, rugcheck: rugcheckSummary }));
    this.safetyCache.set(mint, { t: Date.now(), p });
    p.then(r => { if (!r.pass && !r.definitive) this.safetyCache.delete(mint); }, () => this.safetyCache.delete(mint)); // échec temporaire : on réessaiera
    if (this.safetyCache.size > 120) this.safetyCache.delete(this.safetyCache.keys().next().value);
    return p;
  }

  prewarmSafety(mint, pair) {
    if (this.s.mode === 'live' && pair.chainId && pair.chainId !== 'solana') return;
    this.safetyFor(mint, pair).catch(() => {});
  }

  async tryEnter({ mint, pair, m, brain, src, feat, plan: planIn, snipe = false }, solUsdPrice) {
    const s = this.s;
    const sym = pair.baseToken.symbol;
    // Le bot décide du prix : gain possible vs risque (calcul local, avant les appels réseau anti-rug).
    const plan = planIn !== undefined ? planIn : s.autoPrice !== false ? planTrade(pair, m, s) : null;
    const c = { mint, pair, m };
    const steps = [];
    const retry = (stage, msg, wait) => {
      if (this.watch.get(mint)) this.watch.get(mint).nextCheck = Date.now() + wait;
      this.pushRadar({ mint, pair, ...m, fails: [...m.fails, msg], stage });
      this.log(`✗ ${sym} : ${msg}`, 'info');
      this.decide(c, 'refus', msg, [...steps, { k: stage, ok: false, txt: msg }]);
    };
    if (plan && !plan.ok) return retry('gain/risque insuffisant', `${plan.why} < ${s.minRewardRisk}`, 20_000);
    if (plan) steps.push({ k: 'Gain/risque', ok: true, txt: `${plan.why} · cible +${plan.tp2Pct}% / stop −${plan.stopPct}%` });
    const tAnalysis = Date.now();
    const tc = Date.now();
    // Snipe : un token sur la courbe pump.fun n'a ni mint ni freeze authority ; ses pièges (créateur, bundle, gros acheteur)
    // ont déjà été vérifiés sur le flux. On n'attend pas RugCheck, qui ne sait encore rien d'un token de quelques secondes.
    const sc = snipe && this.s.snipeRugcheck !== true && pair.live?.snipe ? snipeSafety(pair) : await this.safetyFor(mint, pair);
    this.stats.checked++;
    this.stats.checkMs = Date.now() - tc;
    if (sc.rugcheck) this.log(`${sc.rugcheck.pass ? '✓' : '✗'} ${sym} : ${sc.rugcheck.label}`, sc.rugcheck.pass ? 'ok' : 'warn', 'rug');
    if (!sc.pass) {
      this.stats.rejected++;
      if (sc.definitive) { this.blacklist.add(mint); this.watch.delete(mint); }
      else if (this.watch.get(mint)) this.watch.get(mint).nextCheck = Date.now() + 45_000; // réessai plus tard
      this.pushRadar({ mint, pair, ...m, fails: [...m.fails, ...sc.fails], reasons: [...m.reasons, ...sc.reasons], stage: sc.definitive ? 'anti-rug ✗' : 'vérif en attente' });
      this.log(`✗ ${sym} ${sc.definitive ? 'rejeté' : 'mis en attente'} : ${sc.fails.join(', ')}`, sc.definitive ? 'info' : 'warn');
      this.decide(c, sc.definitive ? 'refus' : 'attente', sc.fails.join(', '), [...steps, { k: 'Anti-rug', ok: false, txt: sc.fails.join(', ') }]);
      return;
    }
    steps.push({ k: 'Anti-rug', ok: true, txt: `${sc.sources.join(' + ') || '—'}${sc.reasons.length ? ` · ${sc.reasons.join(' · ')}` : ''}` });
    // Le prix a pu bouger pendant les vérifications anti-rug : le bot rachète au prix du moment, pas à l'ancien.
    let buyPair = pair;
    let buyPrice = priceInSol(pair, solUsdPrice);
    // Snipe : solde récent déjà connu (relu après chaque achat et chaque vente) → pas d'aller-retour réseau avant d'acheter.
    const cached = snipe && this.balance != null && Date.now() - (this.balanceAt || 0) < 20_000;
    const balP = cached ? Promise.resolve(this.balance) : Promise.resolve(this.trader.balance()); // lecture du solde en parallèle du prix frais
    balP.catch(() => {});
    if (plan) {
      const fresh = this.tapePair(mint, solUsdPrice) || await fetchPairs([mint], { ttlMs: 0 }).then(r => r.get(mint)).catch(() => null);
      if ((fresh?.live?.devSoldPct ?? 0) >= this.devBlockPct()) return retry('créateur vendeur', `le créateur a vendu ${fresh.live.devSoldPct}% de ses tokens`, 120_000);
      const p = fresh ? priceInSol(fresh, solUsdPrice) : 0;
      if (p > 0) {
        const move = (p / buyPrice - 1) * 100;
        if (move > plan.maxChasePct) return retry('prix déjà parti', `prix +${move.toFixed(1)}% depuis l'analyse (max accepté +${plan.maxChasePct}%) — j'attends un repli`, 10_000);
        if (move < -12) return retry('chute en cours', `prix ${move.toFixed(1)}% depuis l'analyse — je n'achète pas un token qui chute`, 20_000);
        buyPair = fresh; buyPrice = p;
        steps.push({ k: 'Prix frais', ok: true, txt: `${move >= 0 ? '+' : ''}${move.toFixed(1)}% depuis l'analyse` });
      } else if (Date.now() - tAnalysis > 5_000) {
        // Pas de prix frais et une analyse de plus de 5 s : acheter maintenant serait acheter à l'aveugle.
        return retry('prix non confirmé', 'prix du moment indisponible — je ne paie pas un prix que je ne connais pas', 5_000);
      }
    }
    if (!(buyPrice > 0)) return retry('prix non confirmé', 'prix invalide', 10_000);
    const bal = await balP;
    this.balance = bal;
    // Vérification + réservation dans le même instant : plusieurs achats en parallèle ne dépassent ni les places ni le solde.
    if (this.positions.length + this.opening.size >= this.maxSlots()) { this.decide(c, 'attente', 'plus de place (positions max atteintes)', steps); return; }
    // Le bot décide de la mise : conviction, gain/risque, liquidité, capital disponible.
    const avail = bal - s.reserveSol - this.reservedSol;
    const sizing = s.sizeAuto !== false
      ? sizeTrade({ plan, m, pair: buyPair, solUsd: solUsdPrice, avail, equity: (this.equityNow() ?? bal), s, mult: brain?.sizeMult ?? 1 })
      : { sol: avail >= s.tradeSol ? s.tradeSol : 0, why: [] };
    const size = sizing.sol;
    if (!(size > 0)) {
      const why = sizing.reason || `fonds insuffisants (${bal.toFixed(3)} SOL, ${this.reservedSol.toFixed(3)} engagés)`;
      this.log(`${sym} : ${why} — alimente le wallet depuis Phantom ou baisse les frais de priorité`, 'warn', 'phantom');
      if (this.watch.get(mint)) this.watch.get(mint).nextCheck = Date.now() + 30_000;
      this.decide(c, 'attente', why, steps);
      return;
    }
    steps.push({ k: 'Mise', ok: true, txt: `${size} SOL${sizing.why.length ? ` · ${sizing.why.join(' · ')}` : ''}` });
    this.pushRadar({ mint, pair, ...m, reasons: [...m.reasons, ...sc.reasons], stage: 'acheté' });
    this.decide(c, 'achat', `score ${m.score}`, steps);
    this.opening.add(mint);
    this.reservedSol += size;
    try {
      this.log(`→ Snipe ${sym} (${pair.chainId || 'solana'}) ${size} SOL [${sizing.why.join(' · ')}] score ${m.score}${brain?.notes?.length ? ` · 🧠 ${brain.notes.join(' · ')}` : ''}${plan ? ` · ${plan.why} · cible +${plan.tp2Pct}% / stop −${plan.stopPct}%` : ''} · anti-rug ${sc.sources.join('+') || '—'} (${[...m.reasons, ...sc.reasons].join(' · ')})`, 'ok');
      this.funnel.bought++;
      await this.openPosition(buyPair, buyPrice, sc.decimals, size, plan, { score: m.score, src: src ?? this.watch.get(mint)?.src, feat });
    } finally {
      this.opening.delete(mint);
      this.reservedSol = Math.max(0, this.reservedSol - size);
    }
  }

  /** Achat manuel depuis l'onglet Marché (mêmes sorties automatiques ensuite). */
  async manualBuy(pair, sol = this.s.tradeSol) {
    if (!this.trader) throw new Error(this.s.mode === 'live' ? 'Déverrouille le wallet (onglet Wallet)' : 'Simulation indisponible');
    const mint = pair.baseToken.address;
    if (this.s.mode === 'live' && pair.chainId && pair.chainId !== 'solana') throw new Error('Trading réel : Solana seulement (passe en simulation pour cette chaîne)');
    if (this.positions.some(p => p.mint === mint) || this.busy.has(mint)) throw new Error('Position déjà ouverte sur ce token');
    const bal = await this.trader.balance();
    if (bal - this.s.reserveSol < sol) throw new Error(`Fonds insuffisants (${bal.toFixed(3)} SOL)`);
    this.log(`→ Achat manuel ${pair.baseToken.symbol} : ${sol} SOL`, 'ok');
    const plan = this.s.autoPrice !== false ? planTrade(pair, marketCheck(pair, this.s), this.s) : null;
    const ok = await this.openPosition(pair, priceInSol(pair, await solUsd()), null, sol, plan);
    if (!ok) throw new Error('Achat échoué (voir les actions)');
  }

  /** Décimales d'un token, sans jamais échouer (l'achat est déjà fait à ce stade). */
  async decimalsOf(mint) {
    try { const d = (await tokenInfo(mint)).decimals; if (Number.isInteger(d)) return d; } catch { /* suivant */ }
    try { const d = (await this.rpc.call('getAccountInfo', [mint, { encoding: 'jsonParsed' }]))?.value?.data?.parsed?.info?.decimals; if (Number.isInteger(d)) return d; } catch { /* suivant */ }
    return 6; // pump.fun et la plupart des memecoins Solana
  }

  async openPosition(pair, price, decimals, sol = this.s.tradeSol, plan = null, meta = {}) {
    const s = this.s;
    const mint = pair.baseToken.address;
    const sym = pair.baseToken.symbol;
    if (!(price > 0) || this.busy.has(mint)) return false;
    this.busy.add(mint);
    if (this.signer?.kind === 'phantom' && s.mode === 'live') this.log(`Valide l’achat de ${sym} dans Phantom…`, 'warn', 'phantom');
    try {
      const r = await this.trader.buy(mint, sol, price, { chain: pair.chainId || 'solana', dex: pair.dexId });
      this.addFee(txFeeSol(s, sol) + ((pair.chainId || 'solana') === 'solana' ? ACCOUNT_RENT_SOL : 0));
      if (s.mode === 'live' && decimals == null) decimals = await this.decimalsOf(mint);
      const units = s.mode === 'live' ? Number(r.tokenRaw) / 10 ** decimals : r.tokenRaw;
      const entryPrice = sol / units; // inclut slippage et frais réels
      const pos = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), mode: s.mode, open: true, mint, sym, chain: pair.chainId || 'solana',
        name: pair.baseToken.name, url: pair.url, pairAddress: pair.pairAddress, dexId: pair.dexId,
        decimals, units, solIn: sol, solOut: 0, entryPrice, peakPrice: entryPrice,
        lastPrice: price, entryLiq: pair.liquidity?.usd || null, liqSrc: pair.live ? 'tape' : 'dex', openedAt: Date.now(), tp1Done: false,
        buySig: r.sig, sells: [], plan, sel: isSelective(s), score: meta.score ?? null, src: meta.src ?? null, feat: meta.feat ?? null,
        theme: this.radar.find(x => x.mint === mint)?.theme || null, hunt: this.radar.find(x => x.mint === mint)?.kind || 'new',
      };
      this.state.positions.push(pos);
      this.pump?.hold(mint); // chaque trade sur ce token réévalue la position
      this.stats.bought++;
      this.blacklist.add(mint); this.watch.delete(mint);
      this.save();
      this.ensureMonitor();
      this.onTrade({ side: 'buy', pos });
      this.log(`✓ Acheté ${sym} : ${sol} SOL${r.via ? ' via ' + r.via : ''} (${String(r.sig).slice(0, 10)}…)`, 'ok', s.mode === 'live' && this.signer?.kind === 'phantom' ? 'phantom' : 'bot');
      this.log(`Graphique ${sym} prêt (touche la position)`, 'info', 'tv');
      return true;
    } catch (e) {
      this.log(`Achat ${sym} échoué : ${e.message}`, 'err');
      return false;
    } finally {
      this.busy.delete(mint);
      this.refreshBalance();
    }
  }

  // ------------------------------------------------------------------ suivi / sortie
  async monitor() {
    const open = this.positions;
    if (!open.length) return;
    const sol = await solUsd();
    this.solLast = sol;
    // Flux pump.fun d'abord (prix du dernier trade) ; DexScreener pour les autres (migrés, autres DEX, flux coupé).
    const tape = new Map();
    for (const pos of open) { const tp = this.tapePair(pos.mint, sol, 10 * 60_000); if (tp) tape.set(pos.mint, tp); }
    const rest = open.filter(p => !tape.has(p.mint)).map(p => p.mint);
    const pairs = rest.length ? await fetchPairs(rest, { ttlMs: 1000 }) : new Map();
    this.dexTicks = (this.dexTicks || 0) + 1;
    const exits = [];
    for (const pos of open) {
      const pair = tape.get(pos.mint) || pairs.get(pos.mint);
      if (!pair || this.busy.has(pos.mint)) continue;
      const ex = this.evalPos(pos, pair, priceInSol(pair, sol));
      if (ex) exits.push(ex); // toutes les ventes partent en même temps
    }
    await Promise.allSettled(exits);
    this.lastTick = Date.now();
    this.recordEquity();
    this.save();
  }

  async exit(pos, d, price) {
    if (this.busy.has(pos.mint)) return;
    this.busy.add(pos.mint);
    this.log(`← Vente ${d.pct}% ${pos.sym} : ${d.reason}`, d.urgent ? 'err' : 'info', d.urgent && /RUG/.test(d.reason) ? 'rug' : 'bot');
    if (this.signer?.kind === 'phantom' && this.s.mode === 'live') this.log(`Valide la vente de ${pos.sym} dans Phantom…`, 'warn', 'phantom');
    try {
      const stake = (pos.solIn || 0) * Math.min(100, d.pct) / 100;   // priority fee proportionnée à ce qui est vendu
      const r = await this.trader.sell(pos.mint, d.pct, price, { dex: pos.dexId, stake, urgent: !!d.urgent });
      this.addFee(0.000005 + priorityLamports(this.s, stake, !!d.urgent) / 1e9);
      pos.solOut += r.solOut;
      pos.units = d.pct >= 100 ? 0 : pos.units * (1 - d.pct / 100);
      pos.sells.push({ t: Date.now(), pct: d.pct, reason: d.reason, sol: r.solOut, sig: r.sig });
      if (d.tp1) pos.tp1Done = true;
      if (d.xStep) { pos.xDone = d.xStep; pos.tp1Done = true; }   // palier x2/x3… encaissé : stop remonté à l'entrée
      if (d.pct >= 100 || r.soldRaw === 0n) { this.close(pos, d.reason); this.reclaimRent(pos); }
      this.onTrade({ side: 'sell', pos, reason: d.reason });
      if (!pos.open && this.running) this.wake('scan');   // boucle : une place se libère → le bot cherche tout de suite le prochain memecoin
    } catch (e) {
      this.log(`Vente ${pos.sym} échouée : ${e.message} — nouvel essai au prochain tick`, 'err');
    } finally {
      this.busy.delete(pos.mint);
      this.save();
      this.refreshBalance();
    }
  }

  /** Après une vente totale : ferme le compte vide du token, le dépôt (~0,002 SOL) revient au wallet. En tâche de fond. */
  reclaimRent(pos) {
    if (this.s.closeAccounts === false || (pos.chain || 'solana') !== 'solana' || !this.trader?.closeEmpty) return;
    if (this.state.positions.some(p => p.open && p.mint === pos.mint)) return;   // une autre position garde le compte
    this.trader.closeEmpty(pos.mint).then(c => {
      if (!c.closed) return;
      this.addFee(CLOSE_TX_SOL - c.sol);
      const t = this.state.trades.find(x => x.id === pos.id);
      if (t) t.rentBack = c.sol;
      this.log(`↩ Dépôt du compte ${pos.sym} récupéré : +${c.sol.toFixed(5)} SOL`, 'ok');
      this.save();
      this.refreshBalance();
    }).catch(e => this.log(`Compte ${pos.sym} non fermé (dépôt non récupéré) : ${e.message}`, 'warn'));
  }

  close(pos, reason) {
    pos.open = false;
    pos.closedAt = Date.now();
    pos.closeReason = reason;
    pos.pnlSol = pos.solOut - pos.solIn;
    this.state.dayPnl = (this.state.dayPnl || 0) + pos.pnlSol;
    this.state.trades.unshift({ ...pos });
    this.state.trades = this.state.trades.slice(0, 300);
    this.state.positions = this.state.positions.filter(p => p !== pos);
    if (!this.state.positions.some(p => p.open && p.mint === pos.mint)) this.pump?.release(pos.mint);
    this.log(`Position ${pos.sym} fermée : ${pos.pnlSol >= 0 ? '+' : ''}${pos.pnlSol.toFixed(4)} SOL (${reason})`, pos.pnlSol >= 0 ? 'ok' : 'warn');
    if (this.s.riskLimits !== false && -this.state.dayPnl >= this.s.dailyLossLimitSol && this.running) { this.onAlert('dayloss', 'Perte max du jour atteinte', 'Le bot est arrêté'); this.stop('perte max du jour atteinte'); }
  }

  async panicSellAll() {
    const sol = await solUsd();
    const pairs = await fetchPairs(this.positions.map(p => p.mint)).catch(() => new Map());
    await Promise.allSettled(this.positions.map(pos => {
      const pair = pairs.get(pos.mint);
      return this.exit(pos, { pct: 100, reason: 'vente manuelle', urgent: true }, pair ? priceInSol(pair, sol) : pos.lastPrice);
    }));
  }

  pushRadar(entry) {
    this.radar = [{ ...entry, t: Date.now() }, ...this.radar.filter(r => r.mint !== entry.mint)].slice(0, Number(this.s.radarMax) || 60);
  }
}
