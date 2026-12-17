// Day trader automatique sur les actions US (version PC).
// Chaque minute pendant la séance de New York :
//   scanner (cassure du range d'ouverture) → plan (stop + objectif) → Time Machine (10 000 rejeux + historique)
//   → taille (actions entières, perte max) → contrôle de risque → ordre bracket (Alpaca) ou simulation interne
//   → sortie : stop / objectif posés chez le courtier, et tout est clôturé avant la fin de séance.
// Simulation interne par défaut : aucun compte, aucun argent réel.
import { marketStatus, splitSessions, fullSessions, easternToMs, parseHHMM, OPEN_MIN, hhmm } from './market.js';
import { timeMachine, r2 } from './timemachine.js';
import { orbSignal, exitPlan, sizeTrade, riskCheck } from './plan.js';
import { Yahoo, Alpaca } from './sources.js';

export const STOCK_DEFAULTS = {
  stocksOn: false,            // le bot se concentre sur les memecoins Solana ; à activer dans Réglages
  stocksBroker: 'sim',            // sim (interne) | alpaca-paper | alpaca-live
  stocksBudgetUsd: 25,
  stocksMaxLossUsd: 1,
  stocksDailyLossUsd: 2,
  stocksMaxTrades: 0,         // 0 = illimité
  stocksMinRR: 1,
  stocksTargetR: 2,
  stocksCashBufferPct: 10,
  stocksMaxPositionPct: 75,
  stocksWatchlist: 'F,SOFI,NIO,AAL,SNAP,LCID,RIVN,INTC,PLTR,AMD,NVDA,TSLA,AAPL,BAC,T,PFE,CCL,NU,GRAB,PLUG,MARA,RIOT,HOOD,UBER,SOUN',
  stocksUseActives: true,
  stocksMinLean: 0.05,
  stocksMinAvgR: 0.05,
  stocksHistoryCheck: true,
  stocksReplays: 10000,
  stocksNoBefore: '09:45',
  stocksNoAfter: '15:30',
  stocksFlatBy: '15:55',
  stocksPdtGuard: false,
};

export const STOCK_FIELDS = ['Actions US · day trader automatique (PC)', [
  ['stocksOn', 'Activer le day trader actions US', 'bool'],
  ['stocksBudgetUsd', 'Capital pour les actions ($)', 'num'],
  ['stocksMaxLossUsd', 'Perte max par trade ($)', 'num'],
  ['stocksDailyLossUsd', 'Risque max par jour ($)', 'num'],
  ['stocksMaxTrades', 'Trades max par jour (0 = illimité)', 'num'],
  ['stocksTargetR', 'Objectif (× le risque)', 'num'],
  ['stocksMinRR', 'Gain/risque minimum', 'num'],
  ['stocksMinLean', 'Time Machine : avance minimale vers l’objectif (0,05 = 5 points)', 'num'],
  ['stocksMinAvgR', 'Time Machine : R moyen minimum', 'num'],
  ['stocksHistoryCheck', 'Refuser si la même règle a perdu sur les séances passées', 'bool'],
  ['stocksWatchlist', 'Actions surveillées (séparées par des virgules)', 'text'],
  ['stocksUseActives', 'Ajouter les plus échangées du jour (Alpaca)', 'bool'],
  ['stocksNoBefore', 'Pas d’entrée avant (heure de New York)', 'text'],
  ['stocksNoAfter', 'Pas d’entrée après (heure de New York)', 'text'],
  ['stocksFlatBy', 'Tout clôturer à (heure de New York)', 'text'],
  ['stocksPdtGuard', 'Respecter la règle « pattern day trader » (max 3 day trades / 5 jours)', 'bool'],
]];

const KEY = 'rs.stocks.v1';
const MODE_LABEL = { sim: 'Simulation interne', 'alpaca-paper': 'Alpaca · compte papier', 'alpaca-live': 'Alpaca · ARGENT RÉEL' };

export class StockEngine {
  constructor({ settings, keys = null, log = () => {}, onUpdate = () => {}, fetchImpl = globalThis.fetch, now = () => Date.now(), pauseMs = 600 }) {
    this.s = settings; this.keys = keys; this.log = log; this.onUpdate = onUpdate; this.now = now; this.fetchImpl = fetchImpl;
    this.yahoo = new Yahoo({ fetchImpl, pauseMs });
    this.hist = new Map();      // sym → { date, sessions }
    this.today = new Map();     // sym → { D, price }
    this.watch = new Map();     // sym → { state, why, price }
    this.decisions = [];
    this.status = marketStatus(now());
    this.account = null;
    this.err = null;
    this.actives = { t: 0, list: [] };
    this.load();
  }

  // ------------------------------------------------------------------ état
  load() {
    let st = null;
    try { st = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); } catch { /* neuf */ }
    this.state = st || {};
    this.state.positions ||= [];
    this.state.trades ||= [];
    if (!this.state.sim) this.resetSim(false);
  }
  save() { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(this.state)); } catch { /* plein */ } }
  resetSim(save = true) {
    const b = Number(this.s.stocksBudgetUsd) || 25;
    this.state.sim = { cash: b, start: b };
    this.state.positions = (this.state.positions || []).filter(p => p.broker !== 'sim');
    this.state.trades = (this.state.trades || []).filter(t => t.broker !== 'sim');
    if (save) this.save();
  }
  day(date) {
    if (this.state.day?.date !== date) this.state.day = { date, riskUsed: 0, entries: 0, symbols: [], done: {} };
    return this.state.day;
  }

  get cfg() {
    const s = this.s, n = (k, d) => (Number.isFinite(Number(s[k])) ? Number(s[k]) : d);
    return {
      budgetUsd: n('stocksBudgetUsd', 25), maxLossUsd: n('stocksMaxLossUsd', 1), dailyLossUsd: n('stocksDailyLossUsd', 2), maxTrades: n('stocksMaxTrades', 0),
      minRR: n('stocksMinRR', 1), targetR: n('stocksTargetR', 2), cashBufferPct: n('stocksCashBufferPct', 10), maxPositionPct: n('stocksMaxPositionPct', 75),
      minLean: n('stocksMinLean', 0.05), minAvgR: n('stocksMinAvgR', 0.05), replays: Math.max(1000, Math.min(50000, n('stocksReplays', 10000))),
      noBefore: s.stocksNoBefore, noAfter: s.stocksNoAfter, flatBy: s.stocksFlatBy, pdtGuard: !!s.stocksPdtGuard, blocked: [], limits: s.riskLimits !== false,
    };
  }
  get mode() { return this.s.stocksBroker === 'alpaca-live' || this.s.stocksBroker === 'alpaca-paper' ? this.s.stocksBroker : 'sim'; }
  broker() {
    if (this.mode === 'sim') return null;
    if (!this.keys?.keyId || !this.keys?.secret) throw new Error('Clés Alpaca manquantes : ajoute-les (bouton « Clés Alpaca ») ou repasse en simulation');
    if (!this._br || this._brMode !== this.mode) { this._br = new Alpaca({ ...this.keys, live: this.mode === 'alpaca-live', fetchImpl: this.fetchImpl }); this._brMode = this.mode; }
    return this._br;
  }
  flatAt(st) { return Math.min(parseHHMM(this.cfg.flatBy) ?? 955, st.closeMin - 5); }

  // ------------------------------------------------------------------ boucle
  start() {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), 30_000);
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try { await this.step(); this.err = null; } catch (e) { if (this.err !== e.message) this.log(`Actions US : ${e.message}`, 'err'); this.err = e.message; }
    finally { this.busy = false; this.onUpdate(); }
  }

  async step() {
    const now = this.now();
    const st = this.status = marketStatus(now);
    const day = this.day(st.date);
    const br = this.broker();
    const open = this.state.positions.filter(p => p.open);
    if (br && (st.open || open.length || !this.account || now - (this.account._t || 0) > 600_000)) this.account = { ...(await br.account()), _t: now };
    if (!st.open && !open.length) return;

    const flatAt = this.flatAt(st);
    const entering = st.open && st.min < flatAt;
    const syms = entering ? await this.universe(br) : [];
    const active = syms.filter(s => !day.done[s]);
    await this.loadHistory(active, st, br, now);
    const want = [...new Set([...active.filter(s => this.hist.get(s)?.date === st.date), ...open.map(p => p.symbol)])];
    await this.loadToday(want, st, br, now);
    await this.manage(st, br, flatAt);
    if (!entering) return;
    for (const sym of active) await this.consider(sym, st, day, br, flatAt);
    this.save();
  }

  async universe(br) {
    let list = String(this.s.stocksWatchlist || '').toUpperCase().split(/[\s,;]+/).filter(x => /^[A-Z]{1,5}([.-][A-Z])?$/.test(x));
    if (br && this.s.stocksUseActives !== false) {
      if (this.now() - this.actives.t > 30 * 60_000) { this.actives = { t: this.now(), list: await br.mostActives(20).catch(() => this.actives.list) }; }
      list = [...list, ...this.actives.list];
    }
    return [...new Set(list)].slice(0, 40);
  }

  async loadHistory(syms, st, br, now) {
    const need = syms.filter(s => this.hist.get(s)?.date !== st.date);
    if (!need.length) return;
    const put = (sym, bars) => {
      const days = splitSessions(bars);
      this.hist.set(sym, { date: st.date, sessions: fullSessions(days, st.date, { fillGaps: !!br }) });
      this.today.set(sym, { D: days[st.date] || [], price: bars.at(-1)?.c ?? null, t: now });
    };
    if (br) {
      for (let i = 0; i < need.length; i += 20) {
        const chunk = need.slice(i, i + 20);
        const res = await br.bars(chunk, now - 95 * 864e5, now);
        for (const s of chunk) put(s, res[s] || []);
      }
    } else {
      for (const s of need) {
        try { put(s, (await this.yahoo.chart(s, '60d', now)).bars); } catch (e) { this.watch.set(s, { state: 'erreur', why: e.message }); if (/ne connaît pas/.test(e.message)) this.state.day.done[s] = e.message; }
      }
    }
  }

  async loadToday(syms, st, br, now) {
    const stale = syms.filter(s => !this.today.get(s) || this.today.get(s).t !== now);
    if (!stale.length) return;
    if (br) {
      const res = await br.bars(stale, easternToMs(st.date, OPEN_MIN), now);
      for (const s of stale) { const bars = res[s] || []; this.today.set(s, { D: splitSessions(bars)[st.date] || [], price: bars.at(-1)?.c ?? this.today.get(s)?.price ?? null, t: now }); }
    } else {
      for (const s of stale) {
        try { const r = await this.yahoo.chart(s, '1d', now); this.today.set(s, { D: splitSessions(r.bars)[st.date] || [], price: r.bars.at(-1)?.c ?? r.price, t: now }); }
        catch (e) { this.watch.set(s, { state: 'erreur', why: e.message }); }
      }
    }
  }

  decide(sym, verdict, why, checks, extra = {}) {
    this.decisions.unshift({ t: this.now(), sym, verdict, why, checks, ...extra });
    this.decisions.length = Math.min(this.decisions.length, 30);
  }

  // ------------------------------------------------------------------ entrée
  async consider(sym, st, day, br, flatAt) {
    const T = this.today.get(sym), H = this.hist.get(sym);
    if (!T || !H || H.date !== st.date) return;
    const c = this.cfg;
    const cash = br ? Math.min(Number(this.account?.cash) || 0, Number(this.account?.buying_power) || Infinity) : this.state.sim.cash;
    const avail = Math.min(cash, c.budgetUsd) * (1 - c.cashBufferPct / 100);
    if (T.price && T.price > avail) { day.done[sym] = `trop cher pour ton capital (${T.price.toFixed(2)} $ l’action)`; this.watch.set(sym, { state: 'ignoré', why: day.done[sym], price: T.price }); return; }
    const sig = orbSignal(T.D);
    this.watch.set(sym, { state: sig.state, why: sig.why, price: T.price });
    if (sig.state === 'range' || sig.state === 'waiting') return;
    day.done[sym] = sig.state === 'stale' ? sig.why : 'analysé';
    if (sig.state === 'stale') return;

    const checks = [];
    const add = (k, ok, txt) => checks.push({ k, ok, txt });
    add('Cassure', true, sig.why);
    const plan = exitPlan({ entry: sig.entry, oh: sig.oh, ol: sig.ol, targetR: c.targetR });
    add('Plan de sortie', plan.ok, plan.ok ? `entrée ${plan.entry} · stop ${plan.stop} (milieu du range) · objectif ${plan.target} (${c.targetR}R) · clôture à ${hhmm(flatAt)}` : plan.why);
    if (!plan.ok) return this.decide(sym, 'refus', plan.why, checks);

    const last = (flatAt - OPEN_MIN) / 5 - 1;
    const tm = timeMachine({ sessions: H.sessions, entry: plan.entry, stop: plan.stop, target: plan.target, k: sig.k, last, replays: c.replays });
    if (!tm.ok) { add('Time Machine', false, tm.why); return this.decide(sym, 'refus', tm.why, checks); }
    const okTm = !!tm.lean && tm.lean.gap >= c.minLean && tm.mc.avg_R >= c.minAvgR;
    add('Time Machine', okTm, `${tm.verdict} · ni l’un ni l’autre ${(tm.mc.p_neither * 100).toFixed(1)} % · R moyen ${tm.mc.avg_R} (${tm.mc.replays.toLocaleString('fr-FR')} rejeux sur ${tm.pool} séances)`);
    const h = tm.history;
    const okHist = this.s.stocksHistoryCheck === false || h.triggered < 8 || (h.avg_R ?? 0) > 0;
    add('Historique', okHist, `${h.triggered} cassures en ${h.sessions} séances : ${h.target} objectif, ${h.stop} stop, ${h.close} aucun · R moyen ${h.avg_R ?? '—'}`);
    const tmInfo = { p_target: tm.mc.p_target, p_stop: tm.mc.p_stop, p_neither: tm.mc.p_neither, avg_R: tm.mc.avg_R, hist: { n: h.triggered, t: h.target, s: h.stop, c: h.close, avg_R: h.avg_R } };
    if (!okTm || !okHist) return this.decide(sym, 'refus', !okTm ? `Time Machine : ${tm.verdict.split(' :')[0].toLowerCase()}, pas assez d’avance` : 'la même règle a perdu sur les séances passées', checks, { tm: tmInfo });

    const size = sizeTrade(plan, c, { cash, price: T.price });
    add('Taille', !size.refusal, size.refusal || `${size.qty} action${size.qty > 1 ? 's' : ''} × ${size.ref.toFixed(2)} $ = ${size.cost.toFixed(2)} $ · perte au stop ${size.maxLoss.toFixed(2)} $ (limite : ${size.bound})`);
    if (size.refusal) return this.decide(sym, 'refus', size.refusal, checks, { tm: tmInfo });

    const order = { symbol: sym, ...size };
    const openSyms = new Set(this.state.positions.filter(p => p.open).map(p => p.symbol));
    const rk = riskCheck(order, c, { status: st, day: { ...day, symbols: new Set(day.symbols) }, openSymbols: openSyms, dayTrades5: Number(this.account?.daytrade_count) || 0 });
    add('Risque', rk.pass, rk.pass ? 'PASS : toutes tes limites sont respectées' : rk.blocks.join(' · '));
    if (!rk.pass) return this.decide(sym, 'refus', rk.blocks[0], checks, { tm: tmInfo });

    const pos = { id: `${sym}-${st.date}-${sig.k}`, symbol: sym, date: st.date, k: sig.k, qty: size.qty, stop: size.stop, target: size.target, maxLoss: size.maxLoss, openedAt: this.now(), open: true, broker: this.mode, checked: sig.k };
    try {
      if (br) {
        const o = await br.bracket({ symbol: sym, qty: size.qty, stop: size.stop, target: size.target, clientId: `rs-${pos.id}` });
        Object.assign(pos, { orderId: o.id, entry: size.ref, status: o.status });
        add('Ordre', true, `ordre bracket envoyé à ${MODE_LABEL[this.mode]} (${o.status})`);
      } else {
        pos.entry = r2(size.ref * 1.0005); // petit glissement au marché
        this.state.sim.cash = r2(this.state.sim.cash - pos.entry * pos.qty);
        add('Ordre', true, `achat simulé de ${size.qty} × ${pos.entry} $`);
      }
    } catch (e) {
      add('Ordre', false, e.message);
      return this.decide(sym, 'refus', `ordre refusé : ${e.message}`, checks, { tm: tmInfo });
    }
    this.state.positions.push(pos);
    day.riskUsed = r2(day.riskUsed + size.maxLoss); day.entries++; day.symbols.push(sym);
    this.save();
    this.log(`Actions US : achat ${size.qty} ${sym} à ~${size.ref.toFixed(2)} $ · stop ${size.stop} · objectif ${size.target} (${MODE_LABEL[this.mode]})`, 'ok');
    this.decide(sym, 'achat', `${size.qty} × ${sym} : stop ${size.stop}, objectif ${size.target}`, checks, { tm: tmInfo });
  }

  // ------------------------------------------------------------------ sorties
  close(pos, exit, reason) {
    pos.open = false; pos.exit = r2(exit); pos.closedAt = this.now(); pos.reason = reason;
    pos.pnl = r2((pos.exit - pos.entry) * pos.qty);
    this.state.trades.unshift({ ...pos });
    this.state.trades.length = Math.min(this.state.trades.length, 300);
    this.state.positions = this.state.positions.filter(p => p !== pos);
    this.save();
    this.log(`Actions US : ${pos.symbol} clôturé (${reason}) ${pos.pnl >= 0 ? '+' : ''}${pos.pnl.toFixed(2)} $`, pos.pnl >= 0 ? 'ok' : 'warn');
  }

  async manage(st, br, flatAt) {
    const late = !st.open || st.min >= flatAt;
    for (const pos of this.state.positions.filter(p => p.open)) {
      if (pos.broker === 'sim') {
        const T = this.today.get(pos.symbol);
        const D = pos.date === st.date ? T?.D || [] : [];
        for (let i = pos.checked + 1; i < D.length; i++) {
          const b = D[i]; if (!b) continue;
          pos.checked = i;
          if (b.l <= pos.stop) { this.close(pos, Math.min(pos.stop, b.o), 'stop'); break; }  // stop et objectif dans la même bougie : la perte d'abord
          if (b.h >= pos.target) { this.close(pos, pos.target, 'objectif'); break; }
        }
        if (pos.open && (late || pos.date !== st.date)) this.close(pos, T?.price ?? pos.entry, 'fin de séance');
        if (!pos.open) this.state.sim.cash = r2(this.state.sim.cash + pos.exit * pos.qty);
        continue;
      }
      if (!br || pos.broker !== this.mode) continue;
      const held = ((await br.positions()) || []).find(p => p.symbol === pos.symbol);
      const parent = await br.order(pos.orderId).catch(() => null);
      if (parent?.filled_avg_price) pos.entry = r2(Number(parent.filled_avg_price));
      if (held) {
        if (late && !pos.exitOrderId) { const o = await br.flatten(pos.symbol); pos.exitOrderId = o?.id || 'flatten'; this.log(`Actions US : clôture de ${pos.symbol} avant la fin de séance`, 'info'); }
        continue;
      }
      if (parent && ['canceled', 'expired', 'rejected'].includes(parent.status) && !Number(parent.filled_qty)) { pos.entry = pos.entry || 0; this.close(pos, pos.entry, `ordre ${parent.status}`); continue; }
      if (parent?.status !== 'filled') continue;
      const exitOrder = pos.exitOrderId && pos.exitOrderId !== 'flatten' ? await br.order(pos.exitOrderId).catch(() => null) : null;
      const leg = [exitOrder, ...(parent.legs || [])].find(o => o && o.status === 'filled' && Number(o.filled_avg_price) > 0);
      const px = leg ? Number(leg.filled_avg_price) : (this.today.get(pos.symbol)?.price ?? pos.entry);
      const reason = leg === exitOrder && exitOrder ? 'fin de séance' : leg?.type === 'limit' ? 'objectif' : leg ? 'stop' : 'clôturé';
      this.close(pos, px, reason);
    }
  }

  async flattenAll() {
    const br = this.mode === 'sim' ? null : this.broker();
    for (const pos of this.state.positions.filter(p => p.open)) {
      if (pos.broker === 'sim') { this.close(pos, this.today.get(pos.symbol)?.price ?? pos.entry, 'vente manuelle'); this.state.sim.cash = r2(this.state.sim.cash + pos.exit * pos.qty); }
      else if (br && pos.broker === this.mode) { const o = await br.flatten(pos.symbol); pos.exitOrderId = o?.id || 'flatten'; }
    }
    this.save();
  }

  // ------------------------------------------------------------------ affichage
  snapshot() {
    const st = this.status;
    const trades = this.state.trades.filter(t => t.broker === this.mode);
    const today = trades.filter(t => t.date === st.date);
    const sum = a => r2(a.reduce((x, t) => x + (t.pnl || 0), 0));
    const acc = this.account;
    return {
      on: this.s.stocksOn !== false, mode: this.mode, modeLabel: MODE_LABEL[this.mode], live: this.mode === 'alpaca-live', hasKeys: !!(this.keys?.keyId && this.keys?.secret),
      status: { open: st.open, time: st.time, date: st.date, reason: st.reason, nextOpenMs: st.nextOpenMs, calendarKnown: st.calendarKnown, flatBy: hhmm(this.flatAt(st)) },
      err: this.err,
      capital: this.mode === 'sim' ? { cash: this.state.sim.cash, start: this.state.sim.start, equity: r2(this.state.sim.cash + this.state.positions.filter(p => p.open && p.broker === 'sim').reduce((a, p) => a + (this.today.get(p.symbol)?.price ?? p.entry) * p.qty, 0)) }
        : acc ? { cash: Number(acc.cash), equity: Number(acc.equity), buyingPower: Number(acc.buying_power), daytrades: Number(acc.daytrade_count) || 0, pdt: !!acc.pattern_day_trader } : null,
      day: { ...(this.state.day || {}), done: undefined, limit: this.cfg.dailyLossUsd, maxTrades: this.cfg.maxTrades, pnl: sum(today) },
      pnlTotal: sum(trades), wins: trades.filter(t => t.pnl > 0).length, n: trades.length,
      watch: [...this.watch.entries()].map(([sym, w]) => ({ sym, ...w })).sort((a, b) => ({ triggered: 0, waiting: 1, range: 2 }[a.state] ?? 3) - ({ triggered: 0, waiting: 1, range: 2 }[b.state] ?? 3)).slice(0, 40),
      decisions: this.decisions.slice(0, 20),
      positions: this.state.positions.filter(p => p.open).map(p => ({ ...p, price: this.today.get(p.symbol)?.price ?? null })),
      trades: trades.slice(0, 30),
    };
  }
}
