import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const B = await import('../src/brain.js');
const { sizeTrade } = await import('../src/size.js');
const { DEFAULTS } = await import('../src/config.js');

const now = 1_800_000_000_000;
const tr = (chain, pct, closedAgoMin = 5, src = 'profil') => ({ chain, src, solIn: 0.05, solOut: 0.05 * (1 + pct / 100), pnlSol: 0.05 * pct / 100, closedAt: now - closedAgoMin * 60000 });
const pairOf = (chain, sym = 'AAA') => ({ chainId: chain, baseToken: { symbol: sym } });
const radarOf = ups => Array.from({ length: 20 }, (_, i) => ({ pair: { priceChange: { m5: i < ups ? 5 : -5 } } }));

test('poids par chaîne : monte avec les gains, baisse avec les pertes, neutre sans recul', () => {
  const trades = [...Array(6).fill(0).map(() => tr('base', 40)), ...Array(6).fill(0).map(() => tr('bsc', -30)), tr('solana', 10)];
  const st = B.chainStats(trades);
  assert.ok(B.chainWeight(st.base) > 1.3);
  assert.ok(B.chainWeight(st.bsc) < 0.6);
  assert.equal(B.chainWeight(st.solana), 1, 'un seul trade : pas assez de recul');
  assert.equal(B.chainWeight(undefined), 1);
});

test('chaîne nettement perdante : pause 45 min puis nouvelle chance', () => {
  const lose = Array(7).fill(0).map(() => tr('bsc', -40, 10));
  const ctx = B.brainContext({ trades: lose, radar: radarOf(10), minScore: 55, now });
  const d = B.decide({ pair: pairOf('bsc'), m: { score: 90 }, src: 'profil' }, ctx);
  assert.match(d.skip, /pause/);
  const later = B.brainContext({ trades: Array(7).fill(0).map(() => tr('bsc', -40, 120)), radar: radarOf(10), minScore: 55, now });
  assert.equal(B.decide({ pair: pairOf('bsc'), m: { score: 90 }, src: 'profil' }, later).skip, null);
});

test('série de pertes : mises réduites et seuil relevé ; série de gains : légère hausse', () => {
  assert.equal(B.streakAdjust([tr('solana', -20), tr('solana', -20), tr('solana', -20), tr('solana', 30)]).sizeMult, 0.6);
  const five = B.streakAdjust(Array(5).fill(0).map(() => tr('solana', -20)));
  assert.equal(five.sizeMult, 0.4); assert.equal(five.scoreDelta, 5);
  assert.equal(B.streakAdjust([tr('solana', 20), tr('solana', 20), tr('solana', 20), tr('solana', -20)]).sizeMult, 1.15);
  assert.equal(B.streakAdjust([tr('solana', 20), tr('solana', -20)]).sizeMult, 1);
});

test('régime de marché : froid = plus exigeant et plus prudent, chaud = un peu plus offensif', () => {
  const cold = B.marketRegime(radarOf(3)), hot = B.marketRegime(radarOf(16)), flat = B.marketRegime(radarOf(10));
  assert.equal(cold.name, 'froid'); assert.ok(cold.scoreDelta > 0 && cold.sizeMult < 1);
  assert.equal(hot.name, 'chaud'); assert.ok(hot.scoreDelta < 0 && hot.sizeMult > 1);
  assert.equal(flat.name, 'neutre');
  assert.equal(B.marketRegime(radarOf(3).slice(0, 5)).name, 'neutre', 'trop peu de données');
  const ctx = B.brainContext({ trades: [], radar: radarOf(3), minScore: 55, now });
  const d = B.decide({ pair: pairOf('solana'), m: { score: 60 }, src: 'x' }, ctx);
  assert.equal(d.pass, false, '60 < 55 + 8 en marché froid');
  assert.ok(d.notes.some(n => /froid/.test(n)));
});

test('diversification : plafond par chaîne et pas de clone du même symbole', () => {
  const ctx = B.brainContext({ trades: [], radar: [], minScore: 55, now });
  const capped = B.decide({ pair: pairOf('base', 'ZZZ'), m: { score: 80 } }, ctx, { chainCounts: { base: 5 }, maxPerChain: 5, openSyms: new Set() });
  assert.match(capped.skip, /plafond/);
  const clone = B.decide({ pair: pairOf('base', 'PEPE'), m: { score: 80 } }, ctx, { chainCounts: {}, maxPerChain: 5, openSyms: new Set(['base:pepe']) });
  assert.match(clone.skip, /clone/);
  assert.equal(B.decide({ pair: pairOf('bsc', 'PEPE'), m: { score: 80 } }, ctx, { chainCounts: {}, maxPerChain: 5, openSyms: new Set(['base:pepe']) }).skip, null, 'même symbole sur une autre chaîne : autorisé');
});

test('le multiplicateur du cerveau change réellement la mise', () => {
  const args = { m: { score: 80, mcap: 30_000 }, plan: { rr: 4, stopPct: 20 }, pair: { liquidity: { usd: 50_000 } }, solUsd: 150, avail: 5, equity: 10, s: DEFAULTS };
  const normal = sizeTrade(args).sol, cautious = sizeTrade({ ...args, mult: 0.5 }).sol;
  assert.ok(cautious < normal * 0.6, `${cautious} vs ${normal}`);
});

test('qualité de la source : bonus/malus après 5 trades', () => {
  const good = B.srcStats(Array(6).fill(0).map(() => tr('solana', 50, 5, 'boost')));
  assert.ok(B.srcBonus(good.boost) > 3);
  assert.equal(B.srcBonus(B.srcStats([tr('solana', 50, 5, 'boost')]).boost), 0);
});
