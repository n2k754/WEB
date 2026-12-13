// Scanner automatique « Double Structure » (version PC) : à chaque clôture de bougie, le bot relit les paires Forex
// de ta liste, applique la checklist et signale les setups VALIDÉS. Chaque signal est suivi dans un journal simulé
// (risque 1 % par trade, plafonds 2 % / jour, 4 % / semaine, 12 % / mois) pour mesurer la méthode sur tes données.
// La méthode est une méthode d'analyse : le bot ne passe AUCUN ordre Forex.
import { analyze } from './analyze.js';

const UA = 'Mozilla/5.0 (compatible; RugSniper/1.0)';
const KEY = 'rugsniper.dstruct';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const DS_DEFAULTS = {
  dsOn: true,
  dsPairs: 'EURUSD,GBPUSD,USDJPY,USDCHF,USDCAD,AUDUSD,NZDUSD,EURGBP,EURJPY,GBPJPY,EURAUD,EURCAD,GBPCAD,GBPCHF,AUDJPY,NZDCAD',
  dsTf: 60,            // minutes : 30, 60, 120 ou 240
  dsMinRR: 2.5,
  dsHours: true,       // signaux seulement entre 8 h et 21 h (heure de Paris)
  dsRiskPct: 1,        // risque par trade du journal simulé (% du capital)
  dsCapital: 1000,     // capital du journal simulé
};
export const DS_FIELDS = ['Double Structure · Forex (analyse automatique, PC)', [
  ['dsOn', 'Scanner les paires Forex (stratégie Double Structure)', 'bool'],
  ['dsPairs', 'Paires surveillées (séparées par des virgules)', 'text'],
  ['dsTf', 'Unité de temps en minutes (30, 60, 120, 240)', 'num'],
  ['dsMinRR', 'Ratio initial minimum', 'num'],
  ['dsHours', 'Signaux seulement entre 8 h et 21 h (Paris)', 'bool'],
  ['dsRiskPct', 'Journal simulé : risque par trade (%)', 'num'],
  ['dsCapital', 'Journal simulé : capital de départ', 'num'],
]];

export const tfLabel = m => (m >= 60 ? `H${m / 60}` : `M${m}`);
export const pipOf = pair => (/JPY/.test(pair) ? 0.01 : /XAU/.test(pair) ? 0.1 : 0.0001);
export const tvLink = (pair, tf) => `https://www.tradingview.com/chart/?symbol=FX:${pair}&interval=${tf}`;

/** Bougies Yahoo (forex « EURUSD=X ») → [{ t, o, h, l, c }] clôturées, regroupées en H2 / H4 si besoin. */
export function parseChart(json, tfMin, nowMs = Date.now()) {
  const r = json?.chart?.result?.[0];
  if (!r) throw new Error(json?.chart?.error?.description || 'pas de données');
  const q = r.indicators?.quote?.[0] || {};
  const base = tfMin === 30 ? 30 : 60;
  const out = [];
  (r.timestamp || []).forEach((ts, i) => {
    const [o, h, l, c] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i]];
    if (![o, h, l, c].every(x => Number.isFinite(x) && x > 0)) return;
    const t = ts * 1000;
    if (t % (base * 60_000)) return;
    out.push({ t, o, h, l, c });
  });
  out.sort((a, b) => a.t - b.t);
  let bars = out;
  if (tfMin > base) {
    const ms = tfMin * 60_000;
    const m = new Map();
    for (const b of out) {
      const k = Math.floor(b.t / ms) * ms;
      const x = m.get(k);
      if (!x) m.set(k, { t: k, o: b.o, h: b.h, l: b.l, c: b.c });
      else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; }
    }
    bars = [...m.values()];
  }
  return bars.filter(b => b.t + tfMin * 60_000 <= nowMs); // bougies clôturées seulement
}

export class DSWatch {
  constructor({ settings, log = () => {}, fetchImpl = (...a) => globalThis.fetch(...a), pauseMs = 700 }) {
    this.s = settings;
    this.log = log;
    this.fetch = fetchImpl;
    this.pauseMs = pauseMs;
    this.results = new Map();   // paire → dernière analyse
    this.err = null;
    this.lastRun = null;
    this.running = false;
    let st = null;
    try { st = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); } catch { /* neuf */ }
    this.state = st && Array.isArray(st.sim) ? st : { sim: [], signals: [] };
  }

  save() { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(this.state)); } catch { /* plein */ } }
  get tf() { const t = Number(this.s.dsTf) || 60; return [30, 60, 120, 240].includes(t) ? t : 60; }
  get pairs() { return String(this.s.dsPairs || '').toUpperCase().split(/[\s,;]+/).map(x => x.replace(/[^A-Z]/g, '')).filter(x => x.length === 6).slice(0, 30); }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(e => { this.err = e.message; }), 60_000);
    this.tick().catch(e => { this.err = e.message; });
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  /** Relit toutes les paires une fois par bougie clôturée (une minute après la clôture, le temps que Yahoo l'ait). */
  async tick(force = false, now = Date.now()) {
    if (this.running || this.s.dsOn === false) return;
    const ms = this.tf * 60_000;
    const boundary = Math.floor((now - 60_000) / ms) * ms;
    if (!force && this.lastBoundary === boundary && this.lastTf === this.tf && !this.err) return;
    this.running = true;
    let errors = 0;
    try {
      for (const pair of this.pairs) {
        try { await this.scanPair(pair, now); } catch (e) { errors++; this.results.set(pair, { pair, decision: 'INDÉTERMINABLE', why: e.message, checks: [] }); }
      }
      this.err = errors && errors === this.pairs.length ? 'données Forex indisponibles (Yahoo)' : null;
      this.lastBoundary = boundary; this.lastTf = this.tf; this.lastRun = Date.now();
      this.save();
    } finally { this.running = false; }
  }

  async candles(pair, now) {
    const wait = (this.lastFetch || 0) + this.pauseMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastFetch = Date.now();
    const iv = this.tf === 30 ? '30m' : '60m';
    const range = this.tf >= 120 ? '730d' : '60d';
    let lastErr;
    for (const host of ['query2', 'query1']) {
      try {
        const r = await this.fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${pair}%3DX?range=${range}&interval=${iv}`, { headers: { 'user-agent': UA, accept: 'application/json' } });
        if (!r.ok) { lastErr = new Error(`Yahoo HTTP ${r.status}`); continue; }
        const bars = parseChart(await r.json(), this.tf, now);
        return bars.slice(-400);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Yahoo injoignable');
  }

  async scanPair(pair, now = Date.now()) {
    const c = await this.candles(pair, now);
    const r = analyze(c, { tfMin: this.tf, minRR: Number(this.s.dsMinRR) || 2.5, hours: this.s.dsHours !== false });
    const price = c.at(-1)?.c ?? null;
    this.results.set(pair, { pair, tf: this.tf, price, t: c.at(-1)?.t, ...r, checks: r.checks });
    this.follow(pair, c);
    if (r.decision === 'VALIDÉ') this.signal(pair, r, now);
    return r;
  }

  /** Nouveau setup validé : alerte + trade du journal simulé (si les plafonds de risque le permettent). */
  signal(pair, r, now) {
    const id = `${pair}:${this.tf}:${r.side}:${r.signalT}`;
    if (this.state.signals.some(x => x.id === id)) return;
    const pip = pipOf(pair);
    const sig = { id, pair, tf: this.tf, side: r.side, t: r.closeT, entry: r.entry, sl: r.sl, tp: r.tp, rr: r.rr, shape: r.shape, archi: r.archi, riskPips: Math.round(Math.abs(r.entry - r.sl) / pip * 10) / 10 };
    const caps = this.caps(now);
    sig.taken = caps.ok;
    sig.note = caps.ok ? '' : caps.why;
    this.state.signals.unshift(sig);
    this.state.signals = this.state.signals.slice(0, 100);
    this.log(`Double Structure : ${r.side.toUpperCase()} ${pair} ${tfLabel(this.tf)} VALIDÉ — entrée ${r.entry}, SL ${r.sl}, TP ${r.tp}, ratio ${r.rr} (${r.shape}, ${r.archi})${caps.ok ? '' : ` · journal : ${caps.why}`} · vérifie actualités et spread`, 'ok');
    if (caps.ok) {
      const risk = this.equity() * (Number(this.s.dsRiskPct) || 1) / 100;
      this.state.sim.unshift({ ...sig, status: 'open', riskUsd: Math.round(risk * 100) / 100, R: null });
      this.state.sim = this.state.sim.slice(0, 300);
    }
    this.save();
  }

  /** Suit les trades simulés ouverts : SL ou TP touché (si les deux dans la même bougie : SL, par prudence). */
  follow(pair, candles) {
    for (const x of this.state.sim) {
      if (x.status !== 'open' || x.pair !== pair || x.tf !== this.tf) continue;
      for (const b of candles) {
        if (b.t < x.t) continue;
        const buy = x.side === 'achat';
        const hitSl = buy ? b.l <= x.sl : b.h >= x.sl;
        const hitTp = buy ? b.h >= x.tp : b.l <= x.tp;
        if (hitSl || hitTp) {
          x.status = hitSl ? 'sl' : 'tp';
          x.R = hitSl ? -1 : x.rr;
          x.closedT = b.t;
          this.log(`Double Structure (journal simulé) : ${pair} ${hitSl ? 'stop touché −1 R' : `objectif atteint +${x.rr} R`}`, hitSl ? 'warn' : 'ok');
          break;
        }
      }
    }
  }

  equity() { return (Number(this.s.dsCapital) || 1000) + this.state.sim.reduce((a, x) => a + (x.R != null ? x.R * x.riskUsd : 0), 0); }

  /** Plafonds enseignés : 1 % par trade, 2 % par jour, 4 % par semaine, 12 % par mois (pertes réalisées + risque ouvert). */
  caps(now = Date.now()) {
    const rp = Number(this.s.dsRiskPct) || 1;
    const day = 86_400_000;
    const since = ms => this.state.sim.filter(x => x.R != null && x.closedT >= now - ms).reduce((a, x) => a + x.R, 0);
    const open = this.state.sim.filter(x => x.status === 'open').length;
    for (const [label, ms, capPct] of [['jour', day, 2], ['semaine', 7 * day, 4], ['mois', 30 * day, 12]]) {
      const worst = (since(ms) - open - 1) * rp; // si ce trade et les ouverts touchent leur stop
      if (worst < -capPct) return { ok: false, why: `plafond de risque du ${label} (${capPct} %) atteint` };
    }
    return { ok: true };
  }

  resetSim() { this.state = { sim: [], signals: [] }; this.save(); }

  snapshot() {
    const order = { 'VALIDÉ': 0, 'À ATTENDRE': 1, 'INVALIDÉ': 2, 'INDÉTERMINABLE': 3 };
    const rows = [...this.results.values()].sort((a, b) => order[a.decision] - order[b.decision] || (a.dist ?? 99) - (b.dist ?? 99));
    const done = this.state.sim.filter(x => x.R != null);
    return {
      on: this.s.dsOn !== false, tf: this.tf, tfLabel: tfLabel(this.tf), pairsN: this.pairs.length, lastRun: this.lastRun, err: this.err, running: this.running,
      rows: rows.map(r => ({ pair: r.pair, decision: r.decision, side: r.side, why: r.why, price: r.price, entry: r.entry, sl: r.sl, tp: r.tp, rr: r.rr, zoneLo: r.zoneLo, zoneHi: r.zoneHi, shape: r.shape, archi: r.archi, dist: r.dist, checks: r.checks, tv: tvLink(r.pair, this.tf) })),
      signals: this.state.signals.slice(0, 15),
      sim: { trades: this.state.sim.slice(0, 20), n: done.length, wins: done.filter(x => x.R > 0).length, sumR: Math.round(done.reduce((a, x) => a + x.R, 0) * 100) / 100, open: this.state.sim.filter(x => x.status === 'open').length, equity: Math.round(this.equity() * 100) / 100, capital: Number(this.s.dsCapital) || 1000, caps: this.caps() },
    };
  }
}
