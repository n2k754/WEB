import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const { sizeTrade, MIN_TRADE_SOL } = await import('../src/size.js');
const { DEFAULTS } = await import('../src/config.js');
const { Engine } = await import('../src/engine.js');

const pair = { liquidity: { usd: 20_000 } };
const base = { solUsd: 150, avail: 5, equity: 10, s: DEFAULTS, pair };

test('mise variable : un token à forte conviction reçoit plus qu’un token limite', () => {
  const strong = sizeTrade({ ...base, m: { score: 90, mcap: 30_000 }, plan: { rr: 6, stopPct: 18 } });
  const weak = sizeTrade({ ...base, m: { score: 56, mcap: 30_000 }, plan: { rr: 2.1, stopPct: 30 } });
  assert.ok(strong.sol > weak.sol * 2, `${strong.sol} vs ${weak.sol}`);
  assert.ok(strong.sol !== DEFAULTS.tradeSol && weak.sol !== DEFAULTS.tradeSol, 'plus jamais la même mise fixe');
  assert.ok(strong.why.some(w => /conviction/.test(w)));
});

test('mise plafonnée par la liquidité, le capital et le solde disponible', () => {
  const m = { score: 95, mcap: 30_000 }, plan = { rr: 8, stopPct: 15 };
  const thin = sizeTrade({ ...base, m, plan, pair: { liquidity: { usd: 500 } } }); // 1,5 % de 500 $ ≈ 0,05 SOL
  assert.ok(thin.sol <= 0.05 && thin.why.includes('plafonné par la liquidité'), JSON.stringify(thin));
  const small = sizeTrade({ ...base, m, plan, equity: 0.2 }); // 25 % de 0,2 = 0,05
  assert.ok(small.sol <= 0.05 && small.why.some(w => /capital/.test(w)));
  const poor = sizeTrade({ ...base, m, plan, avail: 0.03 });
  assert.equal(poor.sol, 0.03);
  assert.equal(sizeTrade({ ...base, m, plan, avail: 0.004 }).sol, 0, 'sous le minimum : pas d’achat');
  assert.ok(MIN_TRADE_SOL > 0);
});

test('courbe pump.fun sans pool : plafond basé sur le market cap', () => {
  const r = sizeTrade({ ...base, pair: {}, m: { score: 90, mcap: 10_000 }, plan: { rr: 5, stopPct: 20 } });
  assert.ok(r.sol <= (10_000 * 0.15 * 0.015) / 150 + 0.001);
});

test('PnL du jour en temps réel = réalisé + latent des positions ouvertes', () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false } });
  e.state.dayPnl = 0.01;
  e.state.positions.push({ id: 'a', mode: 'paper', open: true, mint: 'A', sym: 'A', solIn: 0.1, valueSol: 0.13, entryPrice: 1, peakPrice: 1, units: 1, sells: [], openedAt: Date.now() });
  e.state.positions.push({ id: 'b', mode: 'paper', open: true, mint: 'B', sym: 'B', solIn: 0.1, valueSol: 0.08, entryPrice: 1, peakPrice: 1, units: 1, sells: [], openedAt: Date.now() });
  assert.ok(Math.abs(e.unrealizedSol - 0.01) < 1e-9);
  assert.ok(Math.abs(e.dayPnlLive - 0.02) < 1e-9);
  const eq = e.equityNow();
  assert.ok(Math.abs(eq - (e.state.paper.sol + 0.21)) < 1e-9);
  e.recordEquity(true);
  assert.equal(e.state.equity.paper.length, 1);
  e.dispose();
});
