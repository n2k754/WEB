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
  // 0,03 SOL dispo : avec l'ancien modèle (priority pleine + dépôt perdu, ~0,006 SOL l'aller-retour), pas rentable (> 8 %).
  const oldS = { ...DEFAULTS, closeAccounts: false, priorityPctOfStake: 0 };
  const poor = sizeTrade({ ...base, m, plan, avail: 0.03, s: oldS });
  assert.equal(poor.sol, 0);
  assert.match(poor.reason, /fonds insuffisants pour une mise rentable/);
  // Réglages par défaut (priority proportionnée, dépôt récupéré) : 0,03 SOL est une mise rentable.
  const cheap = sizeTrade({ ...base, m, plan, avail: 0.03 });
  assert.equal(cheap.sol, 0.03);
  assert.ok(cheap.feePct <= 3.5, `frais ${cheap.feePct}%`);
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

test('rentabilité : une petite mise est relevée au minimum rentable, jamais au-delà des plafonds de prudence', () => {
  const m = { score: 56, mcap: 30_000 }, plan = { rr: 2.1, stopPct: 30 };
  const s = { ...DEFAULTS, tradeSol: 0.005 };
  const r = sizeTrade({ ...base, s, m, plan, equity: 0.2, avail: 0.18 });
  assert.equal(r.sol, 0.01, JSON.stringify(r));
  assert.ok(r.why.some(w => /minimum rentable/.test(w)));
  assert.ok(r.feePct <= 8);
  // liquidité trop faible pour une mise rentable : pas d'achat plutôt qu'une mise qui ferait bouger le prix
  const thin = sizeTrade({ ...base, s, m, plan, equity: 0.2, avail: 0.18, pair: { liquidity: { usd: 50 } } });
  assert.equal(thin.sol, 0);
  assert.match(thin.reason, /trop petite/);
});

test('mises proportionnelles au capital : 1 SOL → 0,1 SOL max par trade, plus pour les meilleurs tokens', () => {
  const big = { liquidity: { usd: 1e6 } };
  const best = sizeTrade({ ...base, pair: big, equity: 1, avail: 1, m: { score: 95, mcap: 500_000 }, plan: { rr: 7, stopPct: 15 } });
  const weak = sizeTrade({ ...base, pair: big, equity: 1, avail: 1, m: { score: 58, mcap: 500_000 }, plan: { rr: 2.2, stopPct: 25 } });
  assert.ok(best.sol <= 0.1 && best.sol >= 0.09, `meilleur ${best.sol}`);
  assert.ok(weak.sol >= 0.03 && weak.sol < 0.06, `limite ${weak.sol}`);
  assert.ok(best.why.some(w => /max 10% du capital = 0\.100 SOL/.test(w)));
  // le capital double : les mises doublent ; il fond : elles baissent
  const x3 = sizeTrade({ ...base, pair: big, equity: 3, avail: 3, m: { score: 95, mcap: 500_000 }, plan: { rr: 7, stopPct: 15 } });
  assert.ok(Math.abs(x3.sol - best.sol * 3) < 0.003, `${x3.sol} vs ${best.sol}`);
  // jamais au-delà de 10 %, même pour couvrir les frais : capital trop petit → pas d'achat
  const tiny = sizeTrade({ ...base, pair: big, equity: 0.05, avail: 0.03, m: { score: 95, mcap: 500_000 }, plan: { rr: 7, stopPct: 15 } });
  assert.equal(tiny.sol, 0);
});
