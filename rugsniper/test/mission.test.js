// Mission (frais remboursés, coûts, mieux que le passif, objectif ×10) et veille Bitcoin multi-marchés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => [], text: async () => '[]' });

const { parseCexTickers, parseDexPairs, compareMarkets } = await import('../src/btcmarkets.js');
const { computeMission } = await import('../src/mission.js');
const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { txFeeSol, ACCOUNT_RENT_SOL, CLOSE_TX_SOL } = await import('../src/costs.js');

const NOW = Date.parse('2026-12-13T12:00:00Z');
const tk = (id, price, extra = {}) => ({
  base: 'BTC', target: 'USDT', market: { name: id, identifier: id.toLowerCase() }, converted_last: { usd: price }, converted_volume: { usd: 5e6 },
  last_traded_at: new Date(NOW - 30_000).toISOString(), trust_score: 'green', bid_ask_spread_percentage: 0.01, ...extra,
});

test('tickers CoinGecko : seuls les vrais prix BTC/USD récents et liquides sont gardés', () => {
  const m = parseCexTickers({ tickers: [
    tk('Binance', 100_000), tk('Kraken', 100_050, { target: 'USD' }),
    tk('Stale', 100_000, { is_stale: true }), tk('Anom', 100_000, { is_anomaly: true }), tk('Red', 100_000, { trust_score: 'red' }),
    tk('Small', 100_000, { converted_volume: { usd: 5000 } }), tk('Old', 100_000, { last_traded_at: new Date(NOW - 3600e3).toISOString() }),
    tk('Eth', 3000, { base: 'ETH' }), tk('Eur', 92_000, { target: 'EUR' }),
  ] }, NOW);
  assert.deepEqual(m.map(x => x.name), ['Binance', 'Kraken']);
  assert.equal(m[0].kind, 'cex');
});

test('pools DEX : BTC emballé contre stablecoin, avec assez de liquidité', () => {
  const p = (base, quote, liq) => ({ chainId: 'base', dexId: 'aerodrome', pairAddress: base + quote + liq, baseToken: { symbol: base }, quoteToken: { symbol: quote }, priceUsd: '100010', liquidity: { usd: liq }, volume: { h24: 1e6 } });
  const m = parseDexPairs({ pairs: [p('cbBTC', 'USDC', 5e6), p('WBTC', 'USDC', 1000), p('PEPE', 'USDC', 5e6), p('WBTC', 'WETH', 5e6)] }, NOW);
  assert.equal(m.length, 1);
  assert.equal(m[0].pair, 'cbBTC/USDC');
});

test('comparaison : médiane, écart max, gain NET après frais, prix aberrant écarté', () => {
  const mk = (id, price, kind = 'cex') => ({ id, name: id, kind, price, volUsd: 1e6, spreadPct: 0.01, t: NOW });
  const r = compareMarkets([mk('A', 100_000), mk('B', 100_020), mk('C', 100_400), mk('D', 100_010), mk('BAD', 80_000)], { now: NOW });
  assert.equal(r.n, 5);
  assert.equal(r.median, 100_010);
  assert.ok(Math.abs(r.spreadPct - 0.4) < 1e-9, 'BAD (−20 %) ignoré');
  const best = r.gaps[0];
  assert.equal(best.buy.id, 'A'); assert.equal(best.sell.id, 'C');
  assert.ok(Math.abs(best.grossPct - 0.4) < 1e-9);
  assert.ok(best.netPct < best.grossPct, 'les frais sont déduits');
  assert.ok(best.covers, '0,4 % couvre 2 × 0,1 % de frais');
  const small = r.gaps.find(g => g.buy.id === 'A' && g.sell.id === 'B');
  assert.ok(!small || !small.covers, '0,02 % ne couvre pas les frais');
  assert.equal(r.markets.find(m => m.id === 'BAD').devPct < -19, true);
});

test('mission : frais remboursés, coûts, comparaison au passif (SOL et Bitcoin), objectif ×10', () => {
  const ref = { t: NOW, startSol: 0.43, solUsd: 58, btcUsd: 100_000 };
  // +0,043 SOL net (×1,10), 0,01 SOL de frais payés, SOL stable, BTC +5 %
  const m = computeMission({ ref, equitySol: 0.473, solUsd: 58, btcUsd: 105_000, feesSol: 0.01, botCostUsd: 0, goal: 10 });
  assert.ok(Math.abs(m.multiple - 1.1) < 1e-9);
  assert.ok(m.fees.covered && Math.abs(m.fees.grossSol - 0.053) < 1e-9);
  assert.ok(m.costs.covered, '0 $ de coûts');
  assert.ok(Math.abs(m.passive.vsSolPct - 10) < 1e-9);
  assert.ok(Math.abs(m.passive.vsBtcPct - (1.1 / 1.05 - 1) * 100) < 1e-9);
  assert.ok(m.passive.beats);
  assert.ok(Math.abs(m.progressPct - 100 / 90) < 1e-9);
  // perte : rien n'est couvert, progression à 0
  const l = computeMission({ ref, equitySol: 0.40, solUsd: 58, btcUsd: 100_000, feesSol: 0.01, botCostUsd: 5, goal: 10 });
  assert.equal(l.fees.covered, false); assert.equal(l.costs.covered, false); assert.equal(l.passive.beats, false); assert.equal(l.progressPct, 0);
  assert.equal(computeMission({ ref: null, equitySol: 1 }), null);
});

test('moteur : chaque achat/vente compte ses frais, point de départ fixé une fois, nouveau départ', async () => {
  const s = { ...DEFAULTS, mode: 'paper', paperStartSol: 0.43, useRugcheck: false };
  const e = new Engine({ settings: s });
  e.resetPaper(); e.makeTrader();
  assert.equal(e.missionRef({ solUsd: 0 }), null, 'pas de départ sans prix du SOL');
  const ref = e.missionRef({ solUsd: 58 });
  assert.equal(ref.startSol, 0.43);
  assert.equal(ref.btcUsd, null);
  assert.equal(e.missionRef({ solUsd: 60, btcUsd: 100_000 }).btcUsd, 100_000, 'le prix BTC arrivé plus tard est ajouté');
  assert.equal(e.missionRef({ solUsd: 70 }).solUsd, 58, 'le départ ne bouge plus');

  const pair = { chainId: 'solana', dexId: 'pumpswap', pairAddress: 'POOLM', url: 'https://dexscreener.com/solana/poolm', baseToken: { address: 'MINTM', symbol: 'M', name: 'M' }, quoteToken: { symbol: 'SOL' }, liquidity: { usd: 20_000 } };
  assert.ok(await e.openPosition(pair, 0.000001, 6, 0.05));
  const buyFee = txFeeSol(s, 0.05) + ACCOUNT_RENT_SOL;
  assert.ok(Math.abs(e.state.fees.paper - buyFee) < 1e-12);
  const pos = e.positions[0];
  const before = e.state.paper.sol;
  await e.exit(pos, { pct: 100, reason: 'test' }, 0.000001);
  await new Promise(r => setTimeout(r, 20));          // fermeture du compte en tâche de fond : le dépôt revient
  assert.ok(Math.abs(e.state.fees.paper - (buyFee + txFeeSol(s, 0.05) + CLOSE_TX_SOL - ACCOUNT_RENT_SOL)) < 1e-12);
  assert.ok(e.state.paper.sol > before + ACCOUNT_RENT_SOL - 1e-5, 'dépôt rendu au solde simulé');
  assert.equal(e.state.trades[0].rentBack, ACCOUNT_RENT_SOL);

  e.missionReset();
  assert.equal(e.state.fees.paper, 0);
  assert.notEqual(e.missionRef({ solUsd: 70 }).solUsd, 58, 'nouveau départ au prix actuel');
  e.resetPaper();
  assert.equal(e.state.mission.paper, undefined);
  e.dispose();
});
