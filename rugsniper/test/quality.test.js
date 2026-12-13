import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qualityCheck } from '../src/quality.js';
import { recordSample, timingDecision } from '../src/timing.js';
import { featOf, featureAdjust, featureStats, decide, brainContext } from '../src/brain.js';

const base = () => ({ dexId: 'uniswap', liquidity: { usd: 20_000 }, volume: { m5: 6000, h1: 30_000 }, txns: { m5: { buys: 60, sells: 40 }, h1: { buys: 500, sells: 400 } }, priceChange: { m5: 10, h1: 40, h6: 60 } });
const m = { mcap: 80_000, ageMin: 20 };

test('qualité : token sain → aucun rejet', () => {
  const q = qualityCheck(base(), m, {});
  assert.deepEqual(q.fails, []);
});
test('qualité : déjà explosé, en chute, micro-transactions, wash trading, liquidité ridicule, vendeurs', () => {
  const f = (patch, mm = m) => qualityCheck({ ...base(), ...patch }, mm, {}).fails.join('|');
  assert.match(f({ priceChange: { h1: 900 } }), /explosé/);
  assert.match(f({ priceChange: { h1: -40 } }), /chute/);
  assert.match(f({ volume: { m5: 300, h1: 3000 } }), /micro-transactions/);
  assert.match(f({ volume: { m5: 400_000, h1: 900_000 } }), /wash trading/);
  assert.match(f({}, { mcap: 2_000_000, ageMin: 20 }), /liquidité ridicule/);
  assert.match(f({ txns: { m5: { buys: 60, sells: 40 }, h1: { buys: 100, sells: 300 } } }), /vendeurs dominants/);
});
test('qualité : le volume qui accélère ajoute des points, celui qui s’essouffle en retire', () => {
  const up = qualityCheck({ ...base(), volume: { m5: 12_000, h1: 30_000 } }, m, {}).adjust;
  const down = qualityCheck({ ...base(), volume: { m5: 1500, h1: 40_000 } }, m, {}).adjust;
  assert.ok(up > 0 && down < 0, `${up} / ${down}`);
});

const hist = (prices, liqs) => prices.map((p, i) => ({ t: 1_000_000 + i * 2500, p, liq: liqs?.[i] ?? 20_000 }));
const T = 1_000_000 + 20_000;
const S = { confirmScans: 2 };
test('timing : pas assez d’observations → attendre', () => {
  assert.equal(timingDecision(hist([1]), { s: S }, T).action, 'wait');
});
test('timing : hausse régulière → achat', () => {
  const d = timingDecision(hist([1, 1.01, 1.02, 1.03]), { s: S }, T);
  assert.equal(d.action, 'buy'); assert.ok(d.adjust >= 2);
});
test('timing : retombe depuis son pic → on n’achète pas', () => {
  assert.equal(timingDecision(hist([1, 1.3, 1.25, 1.1]), { s: S }, T).action, 'skip');
});
test('timing : bond brutal au sommet → j’attends un repli', () => {
  const d = timingDecision(hist([1, 1.05, 1.2, 1.4]), { s: S }, T);
  assert.equal(d.action, 'wait'); assert.match(d.reason, /repli/);
});
test('timing : petit repli dans une tendance haussière → achat avec bonus', () => {
  const d = timingDecision(hist([1, 1.1, 1.2, 1.15]), { s: S }, T);
  assert.equal(d.action, 'buy'); assert.equal(d.adjust, 4);
});
test('timing : liquidité qui fond → skip ; confirmScans 0 → achat immédiat', () => {
  assert.equal(timingDecision(hist([1, 1, 1, 1], [20000, 19000, 16000, 15000]), { s: S }, T).action, 'skip');
  assert.equal(timingDecision([], { s: { confirmScans: 0 } }, T).action, 'buy');
});
test('recordSample : espacement minimum et fenêtre bornée', () => {
  const w = {}; const pair = { priceUsd: '1', liquidity: { usd: 5 } };
  recordSample(w, pair, 1000); recordSample(w, pair, 1500); assert.equal(w.hist.length, 1);
  for (let i = 0; i < 40; i++) recordSample(w, pair, 3000 + i * 2000);
  assert.ok(w.hist.length <= 15);
});

test('cerveau : profils perdants pénalisés, positions ouvertes → seuil plus haut', () => {
  const pair = { ...base(), priceChange: { m5: 5 }, baseToken: { symbol: 'AAA' }, chainId: 'base' };
  const mm = { score: 66, ageMin: 5, mcap: 40_000, reasons: [], fails: [] };
  const feat = featOf(pair, mm);
  assert.equal(feat.length, 3);
  const trades = Array.from({ length: 8 }, () => ({ mode: 'paper', chain: 'base', feat, solIn: 0.05, solOut: 0.03, closedAt: Date.now() }));
  const st = featureStats(trades);
  assert.ok(featureAdjust(feat, st).adj < -3);
  const ctx = brainContext({ trades: [], radar: [], minScore: 62 });
  const calm = decide({ pair, m: mm, src: 'dex', feat }, ctx, { openCount: 0, chainCounts: {}, openSyms: new Set(), maxPerChain: 0 });
  const busy = decide({ pair, m: mm, src: 'dex', feat }, ctx, { openCount: 6, chainCounts: {}, openSyms: new Set(), maxPerChain: 0 });
  assert.ok(busy.minScore > calm.minScore);
});
