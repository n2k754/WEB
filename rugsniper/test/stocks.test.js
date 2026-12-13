// Day trader actions US : calendrier, Time Machine (comparé au skill Python d'origine), taille, risque, moteur.
// Données réelles : TSLA, 60 jours de bougies 5 min (fixture du pack Day Trader, MIT), journée du 19 octobre 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const M = await import('../src/stocks/market.js');
const T = await import('../src/stocks/timemachine.js');
const P = await import('../src/stocks/plan.js');
const { StockEngine, STOCK_DEFAULTS } = await import('../src/stocks/engine.js');

const TSLA = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/TSLA-60d5m.json.gz', import.meta.url))));
const at = (hm, date = '2026-10-19') => M.easternToMs(date, M.parseHHMM(hm));

test('heure de New York et calendrier NYSE', () => {
  assert.equal(M.toEastern(Date.parse('2026-10-19T14:15:00Z')).min, 10 * 60 + 15, 'heure d’été : UTC−4');
  assert.equal(M.toEastern(Date.parse('2026-12-14T15:00:00Z')).min, 10 * 60, 'heure d’hiver : UTC−5');
  assert.equal(M.marketStatus(at('10:15')).open, true);
  assert.equal(M.marketStatus(at('09:00')).open, false);
  assert.equal(M.marketStatus(at('11:00', '2026-12-25')).reason, 'jour férié NYSE (Noël)');
  const early = M.marketStatus(at('13:30', '2026-11-27'));
  assert.equal(early.open, false); assert.equal(early.closeMin, 13 * 60);
  assert.equal(M.marketStatus(at('12:00', '2026-10-17')).nextOpen, '2026-10-19', 'samedi → lundi');
});

test('Time Machine : mêmes résultats que le skill Python sur l’exemple Tesla', () => {
  const { bars } = M.parseYahoo(TSLA, at('16:30'));
  const days = M.splitSessions(bars);
  const sessions = M.fullSessions(days, '2026-10-19');
  assert.equal(sessions.length, 59);
  const r = T.timeMachine({ sessions, entry: 364.18, stop: 358.32, target: 370.04, k: 8, last: 77 });
  // rejeu historique : identique au Python (33 cassures : 13 objectif, 15 stop, 5 aucun, R moyen −0,062)
  assert.deepEqual([r.history.triggered, r.history.target, r.history.stop, r.history.close, r.history.avg_R], [33, 13, 15, 5, -0.062]);
  // Monte-Carlo : Python donne 29,4 % / 25,5 % / 45,1 % ; autre générateur aléatoire, donc à ±1,5 point
  assert.ok(Math.abs(r.mc.p_target - 0.2938) < 0.015, r.mc.p_target);
  assert.ok(Math.abs(r.mc.p_stop - 0.2548) < 0.015, r.mc.p_stop);
  assert.ok(Math.abs(r.mc.p_neither - 0.4514) < 0.015, r.mc.p_neither);
  assert.match(r.verdict, /pile ou face/);
  assert.deepEqual(T.timeMachine({ sessions, entry: 364.18, stop: 358.32, target: 370.04, k: 8, last: 77 }).mc, r.mc, 'même graine, mêmes chiffres');
});

test('entrée et sortie : cassure du range d’ouverture à 10:15, stop au milieu du range', () => {
  const D = M.splitSessions(M.parseYahoo(TSLA, at('10:16')).bars)['2026-10-19'];
  const sig = P.orbSignal(D);
  assert.equal(sig.state, 'triggered');
  assert.equal(sig.entry, 364.18); assert.equal(sig.k, 8);
  assert.equal(sig.oh.toFixed(2), '362.18'); assert.equal(sig.ol.toFixed(2), '354.47');
  const plan = P.exitPlan({ entry: sig.entry, oh: sig.oh, ol: sig.ol, targetR: 1 });
  assert.equal(plan.stop, 358.32); assert.equal(plan.target, 370.04);
  assert.equal(P.orbSignal(M.splitSessions(M.parseYahoo(TSLA, at('09:50')).bars)['2026-10-19']).state, 'waiting');
  assert.equal(P.orbSignal(M.splitSessions(M.parseYahoo(TSLA, at('10:31')).bars)['2026-10-19']).state, 'stale', 'trop tard pour entrer');
});

test('taille : exemple du skill (5 000 $, perte max 50 $ → 8 actions, 46,88 $ au stop) et refus honnête avec 25 $', () => {
  const c = { budgetUsd: 5000, maxLossUsd: 50, maxPositionPct: 75, cashBufferPct: 10, minRR: 1 };
  const s = P.sizeTrade({ entry: 364.18, stop: 358.32, target: 370.04 }, c);
  assert.equal(s.qty, 8); assert.equal(s.cost, 2913.44); assert.equal(s.maxLoss, 46.88); assert.equal(s.bound, 'perte max');
  const small = P.sizeTrade({ entry: 364.18, stop: 358.32, target: 370.04 }, { ...c, budgetUsd: 25, maxLossUsd: 1 });
  assert.equal(small.qty, 0); assert.match(small.refusal, /risque 5.86 \$/);
});

test('risque : limites du jour, fenêtre horaire, marché fermé', () => {
  const c = { maxLossUsd: 50, dailyLossUsd: 150, maxTrades: 3, minRR: 1, noBefore: '09:45', noAfter: '15:30' };
  const o = { symbol: 'TSLA', stop: 358.32, maxLoss: 46.88, rr: 1 };
  const day = { riskUsed: 0, entries: 0, symbols: new Set() };
  assert.equal(P.riskCheck(o, c, { status: M.marketStatus(at('10:16')), day }).pass, true);
  assert.match(P.riskCheck(o, c, { status: M.marketStatus(at('09:40')), day }).blocks.join(), /avant 09:45/);
  assert.match(P.riskCheck(o, c, { status: M.marketStatus(at('10:16')), day: { ...day, riskUsed: 120 } }).blocks.join(), /risque du jour/);
  assert.match(P.riskCheck(o, c, { status: M.marketStatus(at('10:16', '2026-10-18')), day }).blocks.join(), /marché fermé/);
  // garde-fous désactivés : plus de limite de risque du jour ni de nombre de trades (le reste demeure)
  const free = { ...c, limits: false };
  assert.equal(P.riskCheck(o, free, { status: M.marketStatus(at('10:16')), day: { ...day, riskUsed: 1000, entries: 50 } }).pass, true);
  assert.match(P.riskCheck(o, free, { status: M.marketStatus(at('10:16', '2026-10-18')), day }).blocks.join(), /marché fermé/);
});

const yahooFetch = async () => ({ ok: true, status: 200, json: async () => TSLA });
const tslaSettings = (extra = {}) => ({ ...STOCK_DEFAULTS, stocksWatchlist: 'TSLA', stocksBudgetUsd: 5000, stocksMaxLossUsd: 50, stocksDailyLossUsd: 150, stocksTargetR: 1, ...extra });

test('moteur (simulation) : le Time Machine refuse un pile ou face', async () => {
  store.clear();
  let now = at('10:16');
  const e = new StockEngine({ settings: tslaSettings(), fetchImpl: yahooFetch, now: () => now, pauseMs: 0 });
  await e.tick();
  assert.equal(e.err, null);
  const d = e.decisions[0];
  assert.equal(d.verdict, 'refus');
  assert.match(d.why, /Time Machine/);
  assert.equal(e.state.positions.length, 0);
  now = at('10:21'); await e.tick();
  assert.equal(e.decisions.length, 1, 'un symbole n’est analysé qu’une fois par jour');
});

test('moteur (simulation) : achat, puis clôture avant la fin de séance', async () => {
  store.clear();
  let now = at('10:16');
  const logs = [];
  const e = new StockEngine({ settings: tslaSettings({ stocksMinLean: -1, stocksMinAvgR: -5, stocksHistoryCheck: false }), fetchImpl: yahooFetch, now: () => now, pauseMs: 0, log: m => logs.push(m) });
  await e.tick();
  const d = e.decisions[0];
  assert.equal(d.verdict, 'achat', JSON.stringify(d.checks));
  assert.ok(d.checks.every(c => c.ok));
  const pos = e.state.positions[0];
  assert.equal(pos.qty, 8); assert.equal(pos.stop, 358.32); assert.equal(pos.target, 370.04);
  assert.ok(e.state.sim.cash < 5000 - 2900);
  now = at('15:56'); await e.tick();
  assert.equal(e.state.positions.length, 0);
  const tr = e.state.trades[0];
  assert.ok(['stop', 'objectif', 'fin de séance'].includes(tr.reason), tr.reason);
  assert.equal(Math.round((e.state.sim.cash - (5000 + tr.pnl)) * 100), 0, 'le solde simulé = départ + résultat');
  const snap = e.snapshot();
  assert.equal(snap.n, 1); assert.equal(snap.mode, 'sim');
});

test('moteur (Alpaca papier) : ordre bracket complet, puis clôture avant la fin de séance', async () => {
  store.clear();
  const calls = [];
  let held = false;
  const toAlpaca = () => {
    const r = TSLA.chart.result[0], q = r.indicators.quote[0];
    return r.timestamp.map((ts, i) => ({ t: new Date(ts * 1000).toISOString(), o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter(b => b.o != null);
  };
  const reply = (x, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(x) });
  const fetchImpl = async (url, opt = {}) => {
    const m = opt.method || 'GET';
    calls.push({ m, url, body: opt.body ? JSON.parse(opt.body) : null, headers: opt.headers });
    if (url.includes('/v2/account')) return reply({ cash: '5000', buying_power: '10000', equity: '5000', daytrade_count: 0 });
    if (url.includes('/v2/stocks/bars')) return reply({ bars: { TSLA: toAlpaca() }, next_page_token: null });
    if (url.includes('most-actives')) return reply({ most_actives: [] });
    if (m === 'POST' && url.endsWith('/v2/orders')) { held = true; return reply({ id: 'o1', status: 'accepted' }); }
    if (url.includes('/v2/positions') && m === 'GET') return reply(held ? [{ symbol: 'TSLA', qty: '8' }] : []);
    if (url.includes('/v2/orders/o1')) return reply({ id: 'o1', status: 'filled', filled_avg_price: '364.20', filled_qty: '8', legs: [] });
    if (url.includes('/v2/orders?status=open')) return reply([{ id: 'leg1' }]);
    if (m === 'DELETE') { if (url.includes('/v2/positions/')) held = false; return reply({ id: 'o2', status: 'accepted' }); }
    return reply({ message: 'inconnu' }, 404);
  };
  let now = at('10:16');
  const e = new StockEngine({ settings: tslaSettings({ stocksBroker: 'alpaca-paper', stocksMinLean: -1, stocksMinAvgR: -5, stocksHistoryCheck: false }), keys: { keyId: 'K', secret: 'S' }, fetchImpl, now: () => now, pauseMs: 0 });
  await e.tick();
  assert.equal(e.err, null);
  const post = calls.find(c => c.m === 'POST');
  assert.ok(post.url.startsWith('https://paper-api.alpaca.markets/v2/orders'), 'compte papier');
  assert.equal(post.headers['APCA-API-KEY-ID'], 'K');
  assert.deepEqual({ ...post.body, client_order_id: undefined }, { symbol: 'TSLA', qty: '8', side: 'buy', type: 'market', time_in_force: 'day', order_class: 'bracket', take_profit: { limit_price: '370.04' }, stop_loss: { stop_price: '358.32' }, client_order_id: undefined });
  now = at('15:56'); await e.tick();
  assert.ok(calls.some(c => c.m === 'DELETE' && c.url.includes('/v2/orders/leg1')), 'le stop et l’objectif en attente sont annulés');
  assert.ok(calls.some(c => c.m === 'DELETE' && c.url.includes('/v2/positions/TSLA')), 'position vendue');
  now = at('15:57'); await e.tick();
  assert.equal(e.state.positions.length, 0);
  assert.equal(e.state.trades[0].entry, 364.2);
});
