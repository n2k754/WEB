import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exitDecision, ladderOf, ladderCum } from '../src/risk.js';
import { DEFAULTS } from '../src/config.js';

const plan = { ok: true, stopPct: 20, tp1Pct: 40, tp2Pct: 120, trailActPct: 25, trailPct: 15, maxHoldMin: 30 };
const pair = { liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } };
const mk = (o = {}) => ({ entryPrice: 1, peakPrice: 1, lastPrice: 1, openedAt: Date.now() - 60_000, plan, tp1Done: false, xDone: 0, ...o });
const ex = (pos, price, s = DEFAULTS) => { pos.peakPrice = Math.max(pos.peakPrice, price); return exitDecision(pos, pair, price, s); };

test('paliers : lecture du réglage « 2,3,10 », « x2 x5 », vide', () => {
  assert.equal(DEFAULTS.sellAtX, '2,3,10');
  assert.deepEqual(ladderOf(DEFAULTS), [2, 3, 10]);
  assert.deepEqual(ladderOf({ sellAtX: 'x5; x2  1.5' }), [1.5, 2, 5]);
  assert.deepEqual(ladderOf({ sellAtX: '' }), []);
  assert.deepEqual(ladderOf({ sellAtX: '0,1,abc' }), []);
  assert.equal(ladderCum([2, 3, 10], 0), 0.5);   // x2 : la moitié → mise récupérée
  assert.equal(ladderCum([2, 3, 10], 1), 0.75);
  assert.equal(ladderCum([2, 3, 10], 2), 1);
});

test('paliers : +20 % ou +80 % ne déclenchent pas de vente, x2 vend la moitié, x3 la moitié du reste, x10 tout', () => {
  const p = mk({ lastPrice: 1.2 });
  assert.equal(ex(p, 1.2), null, '+20 % : on laisse courir vers x2');
  p.lastPrice = 1.8; assert.equal(ex(p, 1.8), null, '+80 % : toujours pas');
  p.lastPrice = 2;
  const d1 = ex(p, 2.05);
  assert.equal(d1.pct, 50); assert.equal(d1.xStep, 1); assert.match(d1.reason, /x2 atteint.*mise est récupérée.*vise x3/);
  p.xDone = 1; p.tp1Done = true; p.lastPrice = 2.05;
  assert.equal(ex(p, 2.5), null);
  p.lastPrice = 2.5;
  const d2 = ex(p, 3.1);
  assert.equal(d2.pct, 50); assert.equal(d2.xStep, 2); assert.match(d2.reason, /x3 atteint.*vise x10/);
  p.xDone = 2; p.lastPrice = 3.1;
  for (const px of [4, 5.5, 7, 8.5]) { assert.equal(ex(p, px), null, `x${px}`); p.lastPrice = px; }
  const d3 = ex(p, 10.2);
  assert.equal(d3.pct, 100); assert.match(d3.reason, /x10 atteint.*tout vendu/);
});

test('paliers : un bond direct de x1 à x3,5 vend 75 % d’un coup', () => {
  const p = mk({ lastPrice: 3 });
  const d = ex(p, 3.5);
  assert.equal(d.pct, 75); assert.equal(d.xStep, 2);
});

test('paliers : le stop et le stop suiveur protègent toujours', () => {
  assert.match(ex(mk({ lastPrice: 0.85 }), 0.79).reason, /stop loss/);
  // monté à +60 % puis retombé de 25 % : vendu en profit par le stop suiveur
  const p = mk({ peakPrice: 1.6, lastPrice: 1.3 });
  const d = ex(p, 1.19);
  assert.equal(d.pct, 100); assert.match(d.reason, /trailing/);
  // après x2 : stop remonté à l'entrée, et le reste suit à 35 % sous le plus haut
  const q = mk({ xDone: 1, tp1Done: true, peakPrice: 2.8, lastPrice: 2 });
  assert.equal(ex(q, 1.9), null, '-32 % du plus haut : on garde');
  assert.match(ex(q, 1.8).reason, /trailing/);
});

test('paliers désactivés (vide) : la boucle +20 % reprend', () => {
  const d = ex(mk({ lastPrice: 1.2 }), 1.25, { ...DEFAULTS, sellAtX: '' });
  assert.equal(d.pct, 100); assert.match(d.reason, /profit pris/);
});

test('moteur : vente au palier x2 → moitié vendue, position gardée, stop remonté ; x10 → fermée', async () => {
  const store = new Map();
  globalThis.localStorage ??= { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const { Engine } = await import('../src/engine.js');
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false } });
  e.trader = { sell: async (mint, pct) => ({ solOut: 0.1 * pct / 100, soldRaw: 1n, sig: 'S' }) };
  e.refreshBalance = () => {};
  const pos = { id: 'p', mode: 'paper', open: true, mint: 'M', sym: 'M', entryPrice: 1, peakPrice: 2, units: 100, solIn: 0.05, solOut: 0, openedAt: Date.now(), sells: [], tp1Done: false, plan };
  e.state.positions.push(pos);
  await e.exit(pos, ex(mk(), 2.05), 2.05);
  assert.equal(pos.open, true); assert.equal(pos.units, 50); assert.equal(pos.xDone, 1); assert.equal(pos.tp1Done, true);
  await e.exit(pos, ex(mk({ xDone: 2, tp1Done: true, lastPrice: 9 }), 10.5), 10.5);
  assert.equal(pos.open, false);
  e.dispose();
});

test('snipe : paliers x2 / x3 / x10 aussi, le reste protégé', async () => {
  const { snipePlan } = await import('../src/snipe.js');
  const live = { curvePct: 30, bigSell30: 0, netOut30: 0, snipe: { accel: 1, sellPct: 20, lastBuySec: 2 } };
  const P = { live, liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } };
  const p = { entryPrice: 1, peakPrice: 1, openedAt: Date.now(), plan: snipePlan(DEFAULTS), xDone: 0 };
  const go = price => { p.peakPrice = Math.max(p.peakPrice, price); return exitDecision(p, P, price, DEFAULTS); };
  const d = go(2.02);
  assert.equal(d.pct, 50); assert.equal(d.xStep, 1);
  p.xDone = 1; p.tp1Done = true;
  assert.equal(go(2.6), null, 'le reste vise x3');
  assert.equal(go(3.05).xStep, 2);
  p.xDone = 2;
  assert.equal(go(5), null);
  assert.match(go(3.1).reason, /reste vendu.*plus haut/);
});
