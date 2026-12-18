// Flux pump.fun en direct (WebSocket PumpPortal), trade par trade.
// - Chaque nouveau token est vu à sa création, avec son créateur (« dev ») et le prix de sa courbe.
// - Ses trades sont suivis pendant ses premières minutes : prix, achats/ventes, volume, sans attendre DexScreener.
// - Les tokens en position sont suivis en permanence : le bot reçoit le prix à chaque trade (vente instantanée)
//   et est prévenu dès que le créateur vend (signal de rug).
// Fonctionne dans le navigateur (app mobile) comme dans Node 22 (version PC). S'il est coupé, le bot continue avec DexScreener.
import { SOL_MINT } from './config.js';
import { snipeStats } from './snipe.js';

const URL_WS = 'wss://pumpportal.fun/api/data';
const VIRTUAL_SOL = 30;          // réserve virtuelle de départ d'une courbe pump.fun (le reste est du vrai SOL)
const KEEP_MS = 15 * 60_000;     // trades gardés par token

export class PumpFeed {
  constructor({ log = () => {}, onCreate = null, onTick = null, onDevSell = null, onActivity = null, trackMin = 20, trackMax = 300, WebSocketImpl = null } = {}) {
    this.log = log;
    this.onCreate = onCreate;       // (m) : nom/symbole des nouveaux tokens (narratives sur PC)
    this.onTick = onTick;           // (mint, T) : nouveau prix d'un token en position
    this.onDevSell = onDevSell;     // (mint, T) : le créateur vend
    this.onActivity = onActivity;   // (mint) : rafale d'achats sur un token suivi (≤ 1 fois/s)
    this.trackMin = trackMin;
    this.trackMax = trackMax;
    this.WS = WebSocketImpl;
    this.status = { state: 'off', total: 0, perMin: 0, migrations: 0, tracked: 0, trades: 0, lastMs: null };
    this.tokens = new Map();        // mint → { t, handed, src } : à transmettre au moteur
    this.tape = new Map();          // mint → état en direct (voir track)
    this.held = new Set();          // tokens en position : suivis tant qu'ils sont détenus
    this.times = [];
    this.stopped = true;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect(0);
    this.pruneTimer = setInterval(() => this.prune(), 30_000);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.pruneTimer);
    try { this.ws?.close(); } catch { /* déjà fermé */ }
    this.ws = null;
    this.status.state = 'off';
  }

  send(o) { try { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); } catch { /* reconnexion en cours */ } }
  subscribe(mints) { if (mints.length) this.send({ method: 'subscribeTokenTrade', keys: mints }); }
  unsubscribe(mints) { if (mints.length) this.send({ method: 'unsubscribeTokenTrade', keys: mints }); }

  connect(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      const WS = this.WS || globalThis.WebSocket;
      if (typeof WS === 'undefined') { this.status.state = 'WebSocket absent (Node 22 requis)'; return; }
      let ws;
      try { ws = new WS(URL_WS); } catch { this.status.state = 'erreur'; return this.connect(15000); }
      this.ws = ws;
      ws.onopen = () => {
        this.status.state = 'connecté';
        this.retry = 0;
        this.send({ method: 'subscribeNewToken' });
        this.send({ method: 'subscribeMigration' });
        // reconnexion : on reprend le suivi des tokens en cours
        this.subscribe([...new Set([...this.held, ...[...this.tape.values()].filter(x => x.subs).map(x => x.mint)])]);
        this.log('pump.fun en direct : connecté (créations, trades, migrations)', 'ok', 'dex');
      };
      ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } this.handle(m); };
      ws.onclose = () => {
        if (this.stopped) return;
        this.status.state = 'reconnexion…';
        this.retry = Math.min(6, (this.retry || 0) + 1);
        this.connect(1000 * 2 ** this.retry);
      };
      ws.onerror = () => { this.status.state = 'injoignable'; };
    }, delay);
  }

  /** Un message PumpPortal (création, trade ou migration). Public pour les tests. */
  handle(m, now = Date.now()) {
    if (!m?.mint) return;
    const t = m.txType;
    if (t === 'create') {
      this.tokens.set(m.mint, { t: now, handed: false, src: 'pump.fun live' });
      this.status.total++;
      this.times.push(now);
      const T = this.track(m.mint, now, { name: m.name, symbol: m.symbol, dev: m.traderPublicKey, devTokens: Number(m.initialBuy) || 0, created: now, curve: m.bondingCurveKey, uri: m.uri, seenAtCreate: true });
      this.price(T, m);
      if (Number(m.solAmount) > 0) T.trades.push({ t: now, b: true, sol: Number(m.solAmount), p: T.price, who: m.traderPublicKey });
      const n = this.subscribedCount();
      if (n < this.trackMax) { T.subs = true; this.subscribe([m.mint]); }
      this.status.tracked = n + (T.subs ? 1 : 0);
      this.onCreate?.(m);
    } else if (t === 'migrate') {
      // Token qui a fini sa courbe pump.fun : signal de force, on le (ré)injecte en priorité.
      this.tokens.set(m.mint, { t: now, handed: false, src: 'migration pump.fun' });
      this.status.migrations++;
      const T = this.tape.get(m.mint);
      if (T) T.migrated = true;
    } else if (t === 'buy' || t === 'sell') {
      const T = this.tape.get(m.mint) || (this.held.has(m.mint) ? this.track(m.mint, now, {}) : null);
      if (!T) return;
      this.status.trades++;
      this.price(T, m);
      if (m.pool && m.pool !== 'pump') T.migrated = true;
      const sol = Number(m.solAmount) || 0;
      T.trades.push({ t: now, b: t === 'buy', sol, p: T.price, who: m.traderPublicKey });
      T.last = now;
      if (T.trades.length > 4000) T.trades.splice(0, 1000);
      if (T.dev && m.traderPublicKey === T.dev) {
        if (t === 'sell') {
          T.devSold += Number(m.tokenAmount) || 0;
          T.devSoldPct = T.devTokens > 0 ? Math.min(100, (T.devSold / T.devTokens) * 100) : 100;
          this.onDevSell?.(m.mint, T);
        } else T.devTokens += Number(m.tokenAmount) || 0;
      }
      if (this.held.has(m.mint)) this.onTick?.(m.mint, T);
      else if (t === 'buy' && now - (T.poked || 0) >= 1000) {
        const recent = T.trades.filter(x => x.b && now - x.t < 10_000).length;
        if (recent >= 3) { T.poked = now; this.onActivity?.(m.mint); }
      }
    }
    if (this.tokens.size > 5000) this.tokens.delete(this.tokens.keys().next().value);
  }

  track(mint, now, info) {
    let T = this.tape.get(mint);
    if (!T) {
      T = { mint, name: '', symbol: '', dev: null, devTokens: 0, devSold: 0, devSoldPct: 0, created: now, firstSeen: now, curve: null, price: null, vSol: null, mcSol: null, trades: [], last: now, subs: false, migrated: false };
      this.tape.set(mint, T);
    }
    for (const [k, v] of Object.entries(info)) if (v != null && v !== '') T[k] = v;
    return T;
  }

  price(T, m) {
    const vs = Number(m.vSolInBondingCurve), vt = Number(m.vTokensInBondingCurve);
    if (vs > 0 && vt > 0) { T.price = vs / vt; T.vSol = vs; }
    else if (Number(m.solAmount) > 0 && Number(m.tokenAmount) > 0) T.price = Number(m.solAmount) / Number(m.tokenAmount);
    if (Number(m.marketCapSol) > 0) T.mcSol = Number(m.marketCapSol);
    this.status.lastMs = Date.now();
  }

  subscribedCount() { let n = 0; for (const x of this.tape.values()) if (x.subs) n++; return n; }

  /** Suivre un token en position (toujours abonné à ses trades), ou arrêter de le suivre. */
  hold(mint) { if (this.held.has(mint)) return; this.held.add(mint); const T = this.track(mint, Date.now(), {}); if (!T.subs) { T.subs = true; this.subscribe([mint]); } }
  release(mint) { this.held.delete(mint); }

  /** Arrête de suivre les tokens trop vieux ou inactifs (sauf ceux en position). */
  prune(now = Date.now()) {
    const off = [];
    for (const [mint, T] of this.tape) {
      T.trades = T.trades.filter(x => now - x.t < KEEP_MS);
      if (this.held.has(mint)) continue;
      if (now - T.created > this.trackMin * 60_000 || now - T.last > 4 * 60_000) { if (T.subs) off.push(mint); this.tape.delete(mint); }
    }
    for (let i = 0; i < off.length; i += 50) this.unsubscribe(off.slice(i, i + 50));
    this.status.tracked = this.subscribedCount();
  }

  /**
   * Le token au format d'une paire DexScreener, calculé en direct depuis les trades (courbe pump.fun seulement).
   * null si inconnu, sans prix, migré (DexScreener prend alors le relais) ou silencieux depuis trop longtemps.
   */
  pairOf(mint, solUsd, now = Date.now(), maxIdleMs = 120_000) {
    const T = this.tape.get(mint);
    if (!T || !(T.price > 0) || T.migrated || !(solUsd > 0) || now - T.last > maxIdleMs) return null;
    const w5 = T.trades.filter(x => now - x.t < 5 * 60_000);
    const before = T.trades.filter(x => now - x.t >= 5 * 60_000).at(-1);
    const p0 = before?.p || T.trades[0]?.p || T.price;
    const buys = w5.filter(x => x.b).length;
    const vol5 = w5.reduce((a, x) => a + x.sol, 0) * solUsd;
    const realSol = Math.max(0, (T.vSol || VIRTUAL_SOL) - VIRTUAL_SOL);
    const mcap = (T.mcSol || 0) * solUsd;
    return {
      chainId: 'solana', dexId: 'pumpfun', pairAddress: T.curve || mint, url: `https://pump.fun/coin/${mint}`,
      baseToken: { address: mint, symbol: T.symbol || mint.slice(0, 4), name: T.name || '' }, quoteToken: { address: SOL_MINT, symbol: 'SOL' },
      priceNative: String(T.price), priceUsd: String(T.price * solUsd),
      liquidity: { usd: realSol * solUsd * 2, quote: realSol },
      volume: { m5: vol5, h1: T.trades.reduce((a, x) => a + x.sol, 0) * solUsd },
      txns: { m5: { buys, sells: w5.length - buys }, h1: { buys: T.trades.filter(x => x.b).length, sells: T.trades.filter(x => !x.b).length } },
      priceChange: { m5: Math.round((T.price / p0 - 1) * 1000) / 10 },
      pairCreatedAt: T.created, marketCap: mcap, fdv: mcap, info: {},
      live: { t: T.last, devSoldPct: Math.round(T.devSoldPct), buyers5: new Set(w5.filter(x => x.b).map(x => x.who)).size, curvePct: Math.min(100, Math.round((realSol / 85) * 100)), ...flow30(T, now, realSol), snipe: snipeStats(T, now) },
    };
  }

  /** Tokens à transmettre au moteur. minAgeMs = 0 : dès la création (le bot les analyse avec le flux en direct). */
  extraTokens(minAgeMs = 0) {
    const now = Date.now();
    const out = new Map();
    this.times = this.times.filter(t => now - t < 60_000);
    this.status.perMin = this.times.length;
    for (const [mint, x] of this.tokens) {
      if (!x.handed && now - x.t >= minAgeMs) { x.handed = true; out.set(mint, x.src); }
    }
    return out;
  }
}

/**
 * Flux des 30 dernières secondes, en % de la réserve SOL réelle de la courbe (avant ces ventes) :
 * bigSell30 = plus grosse vente cumulée d'un seul portefeuille, netOut30 = ventes − achats.
 */
export function flow30(T, now, realSol) {
  const w = T.trades.filter(x => now - x.t < 30_000);
  const byWho = new Map();
  let sold = 0, bought = 0;
  for (const x of w) {
    if (x.b) bought += x.sol;
    else { sold += x.sol; byWho.set(x.who, (byWho.get(x.who) || 0) + x.sol); }
  }
  const base = Math.max(0.5, realSol + sold - bought);   // réserve d'il y a 30 s (au moins 0,5 SOL : pas d'alerte sur une courbe vide)
  const big = Math.max(0, ...byWho.values());
  return { bigSell30: Math.round((big / base) * 100), netOut30: Math.max(0, Math.round(((sold - bought) / base) * 100)) };
}
