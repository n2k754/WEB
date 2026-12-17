import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usdFactor, scaledView } from '../src/usdscale.js';
import { selectiveView } from '../src/selective.js';
import { marketCheck } from '../src/risk.js';
import { DEFAULTS } from '../src/config.js';

test('seuils en $ indexés sur le prix du SOL', () => {
  assert.equal(usdFactor(DEFAULTS, 150), 1);
  assert.ok(Math.abs(usdFactor(DEFAULTS, 60) - 0.4) < 1e-9);
  assert.equal(usdFactor(DEFAULTS, 10), 0.25, 'borné en bas');
  assert.equal(usdFactor(DEFAULTS, 900), 2, 'borné en haut');
  assert.equal(usdFactor({ ...DEFAULTS, scaleUsdBySol: false }, 60), 1, 'désactivable');
  assert.equal(usdFactor(DEFAULTS, NaN), 1, 'prix inconnu : inchangé');
  const sel = selectiveView({ ...DEFAULTS });
  const v = scaledView(sel, 0.4);
  assert.equal(v.vol5mMin, 2000, 'le seuil sélectif (5 000 $) suit aussi le SOL');
  assert.equal(v.mcapMin, 3200);
  assert.equal(v.minScore, sel.minScore, 'les seuils qui ne sont pas en $ ne bougent pas');
  v.huntTrend = false; assert.equal(sel.huntTrend, false, 'écritures transmises');
});

test('SOL à 58 $ : un lancement actif n’est plus rejeté pour des seuils calibrés à 150 $', () => {
  const pair = {
    chainId: 'solana', dexId: 'pumpfun', pairCreatedAt: Date.now() - 4 * 60000, marketCap: 6_000,
    volume: { m5: 3_000 }, txns: { m5: { buys: 60, sells: 25 } }, priceChange: { m5: 30 }, info: {},
  };
  const s = selectiveView({ ...DEFAULTS });
  assert.equal(marketCheck(pair, s).pass, false);
  const m = marketCheck(pair, scaledView(s, usdFactor(s, 58)));
  assert.equal(m.pass, true, m.fails.join());
});
