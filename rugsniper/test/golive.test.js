// Contrôle avant le réel : on ne passe à l'argent réel qu'avec des preuves en simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goLiveCheck, netPnl, GOLIVE_MIN_TRADES } from '../src/golive.js';
import { DEFAULTS } from '../src/config.js';
import { txFeeSol, ACCOUNT_RENT_SOL } from '../src/costs.js';

const s = { ...DEFAULTS, riskLimits: true, paperStartSol: 0.43, dailyLossLimitSol: 0.1, maxTradePct: 25, maxLossStreak: 5 };
// trades les plus récents d'abord, comme engine.state.trades
const mk = pnls => pnls.map((p, i) => ({ pnlSol: p, closedAt: 1000 + (pnls.length - i), chain: 'solana' }));
const ok = (g, k) => g.checks.find(c => c.k === k).ok;

test('gain net d’un trade simulé : frais d’achat et dépôt du compte de token retirés', () => {
  assert.ok(Math.abs(netPnl({ pnlSol: 0.01 }, s) - (0.01 - txFeeSol(s) - ACCOUNT_RENT_SOL)) < 1e-12);
  assert.ok(Math.abs(netPnl({ pnlSol: 0.01, chain: 'base' }, s) - (0.01 - txFeeSol(s))) < 1e-12);
});

test('stratégie régulière et gagnante : tout est vert', () => {
  const g = goLiveCheck({ trades: mk(Array.from({ length: 30 }, (_, i) => (i % 3 === 2 ? -0.004 : 0.008))), s, liveSol: 0.43 });
  assert.equal(g.ready, true, JSON.stringify(g.checks));
  assert.equal(g.total, 7);
});

test('pas assez de trades : refusé', () => {
  const g = goLiveCheck({ trades: mk(Array(GOLIVE_MIN_TRADES - 1).fill(0.01)), s });
  assert.equal(ok(g, 'Échantillon'), false);
  assert.equal(g.ready, false);
});

test('un seul coup de chance : bénéfice mais refusé', () => {
  const g = goLiveCheck({ trades: mk([0.5, ...Array(29).fill(-0.003)]), s });
  assert.equal(ok(g, 'Bénéfice net'), true);
  assert.equal(ok(g, 'Sans le coup de chance'), false);
  assert.equal(g.ready, false);
});

test('irrégulier (une période perdante) et grosse chute : refusé', () => {
  // ordre chronologique : 10 gains, 10 pertes lourdes, 10 gains
  const chrono = [...Array(10).fill(0.02), ...Array(10).fill(-0.017), ...Array(10).fill(0.02)];
  const g = goLiveCheck({ trades: mk(chrono.reverse()), s });
  assert.equal(ok(g, 'Régularité'), false);
  assert.equal(ok(g, 'Pire chute'), false);
});

test('garde-fous trop larges pour 25 $ et capital trop petit', () => {
  const g = goLiveCheck({ trades: mk(Array(30).fill(0.01)), s: { ...s, dailyLossLimitSol: 0.3 }, liveSol: 0.43 });
  assert.equal(ok(g, 'Garde-fous'), false, '0,3 SOL de perte/jour sur 0,43 SOL, c’est trop');
  const tiny = goLiveCheck({ trades: mk(Array(30).fill(0.01)), s, liveSol: 0.002 });
  assert.equal(ok(tiny, 'Capital réel'), false);
});

test('garde-fous désactivés : le contrôle avant le réel le signale', () => {
  const g = goLiveCheck({ trades: [], s: { ...s, riskLimits: false }, liveSol: null });
  assert.match(g.checks.find(c => c.k === 'Garde-fous').txt, /désactivés/);
});
