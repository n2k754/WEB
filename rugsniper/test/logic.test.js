import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marketCheck, exitDecision } from '../src/risk.js';
import { DEFAULTS as CFG } from '../src/config.js';
const DEFAULTS = { ...CFG, quickProfitPct: 0, sellAtX: '' };   // sorties classiques du plan (la boucle de profit est testée dans plan.test.js)
import { PaperTrader } from '../src/trader.js';

const now = 1_800_000_000_000;
const pair = (o = {}) => ({
  dexId: 'pumpswap', pairAddress: 'P', baseToken: { address: 'M', symbol: 'TST' },
  quoteToken: { address: 'So11111111111111111111111111111111111111112' },
  priceNative: '0.000001', pairCreatedAt: now - 10 * 60000, marketCap: 60_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } },
  priceChange: { m5: 25 }, info: { socials: [{ type: 'twitter' }] }, ...o,
});

test('un bon token passe les filtres avec un score élevé', () => {
  const r = marketCheck(pair(), DEFAULTS, now);
  assert.equal(r.pass, true, r.fails.join());
  assert.ok(r.score >= DEFAULTS.minScore, `score ${r.score}`);
});

test('filtres : trop vieux, liquidité faible, ventes dominantes', () => {
  assert.equal(marketCheck(pair({ pairCreatedAt: now - 3 * 3600000 }), DEFAULTS, now).pass, false);
  assert.equal(marketCheck(pair({ liquidity: { usd: 1000 } }), DEFAULTS, now).pass, false);
  assert.equal(marketCheck(pair({ txns: { m5: { buys: 30, sells: 90 } } }), DEFAULTS, now).pass, false);
});

test('courbe pump.fun : pas de liquidité requise', () => {
  const r = marketCheck(pair({ dexId: 'pumpfun', liquidity: undefined }), DEFAULTS, now);
  assert.equal(r.pass, true, r.fails.join());
});

const pos = (o = {}) => ({ entryPrice: 1, peakPrice: 1, lastPrice: 1, entryLiq: 20_000, openedAt: now - 60000, tp1Done: false, ...o });
const p2 = (liq = 20_000, buys = 50, sells = 40) => ({ liquidity: { usd: liq }, txns: { m5: { buys, sells } } });

test('sorties : garde, SL, TP1, TP2, trailing, durée max', () => {
  assert.equal(exitDecision(pos(), p2(), 1.05, DEFAULTS, now), null);
  assert.equal(exitDecision(pos(), p2(), 0.74, DEFAULTS, now).pct, 100);
  const tp1 = exitDecision(pos(), p2(), 1.45, DEFAULTS, now);
  assert.equal(tp1.pct, DEFAULTS.tp1SellPct); assert.ok(tp1.tp1);
  assert.equal(exitDecision(pos({ tp1Done: true, lastPrice: 2.1, peakPrice: 2.2 }), p2(), 2.25, DEFAULTS, now).pct, 100);
  const tr = exitDecision(pos({ tp1Done: true, peakPrice: 1.8, lastPrice: 1.5 }), p2(), 1.4, DEFAULTS, now);
  assert.match(tr.reason, /trailing/);
  assert.match(exitDecision(pos({ openedAt: now - 20 * 60000 }), p2(), 1.0, DEFAULTS, now).reason, /durée/);
});

test('anti-rug : liquidité retirée, chute brutale, pression vendeuse', () => {
  assert.match(exitDecision(pos(), p2(5_000), 0.95, DEFAULTS, now).reason, /liquidité/);
  assert.match(exitDecision(pos({ lastPrice: 1.3, peakPrice: 1.3 }), p2(), 0.8, DEFAULTS, now).reason, /chute/);
  assert.match(exitDecision(pos(), p2(20_000, 10, 60), 0.9, DEFAULTS, now).reason, /pression/);
  assert.ok(exitDecision(pos(), p2(5_000), 0.95, DEFAULTS, now).urgent);
});

test('paper trader : achat puis vente en 2 temps', async () => {
  const st = { sol: 1, holdings: {} };
  const t = new PaperTrader(DEFAULTS, st);
  const b = await t.buy('M', 0.1, 0.000001);
  assert.ok(st.sol < 0.9 && b.tokenRaw > 0);
  const s1 = await t.sell('M', 50, 0.0000015);
  const s2 = await t.sell('M', 100, 0.0000015);
  assert.ok(s1.solOut > 0 && s2.solOut > 0);
  assert.equal(st.holdings.M, undefined);
  assert.ok(st.sol > 1, `gain attendu, solde ${st.sol}`);
});
