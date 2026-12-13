import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const { selectiveView, strictValue, SELECTIVE } = await import('../src/selective.js');
const { perfOf, perfStats, verdictOf, PERF_MIN_TRADES } = await import('../src/perf.js');
const { DEFAULTS } = await import('../src/config.js');
const { Engine } = await import('../src/engine.js');
const { timingDecision } = await import('../src/timing.js');

test('mode très sélectif : seuils plus exigeants, tes réglages intacts', () => {
  assert.equal(DEFAULTS.selective, true);
  const raw = { ...DEFAULTS, minScore: 62, bestPickTop: 50, minRewardRisk: 4 };
  const s = selectiveView(raw);
  assert.equal(s.minScore, 74);                     // plus exigeant que 62
  assert.equal(s.bestPickTop, 25);                  // top 25 % au lieu de 50 %
  assert.equal(s.minRewardRisk, 4);                 // ton réglage, déjà plus exigeant, est gardé
  assert.equal({ ...s }.minScore, 74);
  s.tradeSol = 0.1;                                 // les écritures vont dans tes réglages
  assert.equal(raw.tradeSol, 0.1);
  assert.equal(raw.minScore, 62);                   // jamais écrasé
  raw.selective = false;
  assert.equal(s.minScore, 62);                     // désactivé : tes valeurs reviennent
  assert.equal(selectiveView(s), s);
  for (const k of Object.keys(SELECTIVE)) assert.ok(k in DEFAULTS, k);
  assert.equal(strictValue({ selective: true, minScore: 'x' }, 'minScore'), 74);
});

test('le moteur lit les seuils sélectifs ; le créateur qui vend 1 % suffit à écarter', () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, minScore: 50 } });
  assert.equal(e.s.minScore, 74);
  assert.equal(e.devBlockPct(), 1);
  e.dispose();
  const e2 = new Engine({ settings: { ...DEFAULTS, selective: false, minScore: 50 } });
  assert.equal(e2.s.minScore, 50);
  assert.equal(e2.devBlockPct(), 10);
  e2.dispose();
});

test('sniping : une rafale d’achats sur un token tout juste né l’analyse aussitôt', () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS } });
  e.running = true;
  let woke = 0; e.wake = () => { woke++; return true; };
  e.poke('NEWMINT');
  assert.ok(e.watch.has('NEWMINT'), 'ajouté à la liste suivie sans attendre le cycle');
  assert.equal(e.watch.get('NEWMINT').nextCheck, 0);
  assert.equal(woke, 1);
  e.blacklist.add('BAD'); e.poke('BAD');
  assert.ok(!e.watch.has('BAD'));
  e.running = false; e.dispose();
  // confirmation plus courte sur pump.fun (prix trade par trade)
  const t0 = 1e6, h = [{ t: t0, p: 1 }, { t: t0 + 1300, p: 1.01 }];
  assert.equal(timingDecision(h, { s: DEFAULTS, pump: true }, t0 + 1300).action, 'buy');
  assert.equal(timingDecision(h, { s: DEFAULTS, pump: false }, t0 + 1300).action, 'wait');
});

const T = (pnlSol, solIn = 0.1, sel = true, i = 0) => ({ pnlSol, solIn, sel, closedAt: 1e6 + i, chain: 'solana' });

test('chiffres : résultat net frais compris, pas seulement le % de gagnants', () => {
  // 19 petits gains et 1 grosse perte : 95 % de gagnants… et pourtant perdant
  const trades = [...Array.from({ length: 19 }, (_, i) => T(0.003, 0.1, true, i)), T(-0.09, 0.1, true, 30)];
  const p = perfOf(trades, DEFAULTS);
  assert.equal(p.n, 20);
  assert.ok(p.winRate <= 95);
  assert.ok(p.net < 0, `net ${p.net}`);
  assert.equal(verdictOf(p).level, 'bad');
  // stratégie qui gagne moins souvent mais gagne plus qu'elle ne perd
  const good = Array.from({ length: 24 }, (_, i) => T(i % 2 ? 0.05 : -0.02, 0.1, true, i));
  const g = perfOf(good, DEFAULTS);
  assert.equal(g.winRate, 50);
  assert.ok(g.net > 0 && g.profitFactor > 1.3);
  assert.equal(verdictOf(g).level, 'good');
  assert.equal(verdictOf(perfOf(good.slice(0, 5), DEFAULTS)).level, 'wait');   // trop peu de trades
  assert.equal(verdictOf(perfOf([], DEFAULTS)).level, 'wait');
  assert.ok(PERF_MIN_TRADES >= 20);
  const st = perfStats([...good, T(0.01, 0.1, false, 99)], DEFAULTS);
  assert.equal(st.selective.n, 24); assert.equal(st.other.n, 1); assert.equal(st.all.n, 25);
});
