import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskGate } from '../src/riskgate.js';
import { timeMachine } from '../src/simulate.js';
import { sizeTrade } from '../src/size.js';
import { DEFAULTS as CFG_DEFAULTS } from '../src/config.js';
const DEFAULTS = { ...CFG_DEFAULTS, riskLimits: true };

const NOW = new Date(); NOW.setHours(14, 0, 0, 0);
const now = NOW.getTime();
const tr = (pnl, minAgo) => ({ pnlSol: pnl, solIn: 0.03, closedAt: now - minAgo * 60000 });
const gate = (o) => riskGate({ trades: [], investedSol: 0, equity: 1, dayPnl: 0, s: DEFAULTS, now, ...o });

test('garde-fou : tout va bien → PASS', () => assert.equal(gate({}).pass, true));
test('garde-fou : perte du jour, exposition → BLOCK ; trades/jour illimités par défaut', () => {
  assert.match(gate({ dayPnl: -0.2, s: { ...DEFAULTS, dailyLossLimitSol: 0.1 } }).blocks.join(), /perte max/);
  const many = Array.from({ length: 40 }, () => tr(0.01, 5));
  assert.equal(DEFAULTS.maxTradesPerDay, 0, 'aucune limite de trades par jour par défaut');
  assert.doesNotMatch(gate({ trades: many }).blocks.join(), /trades aujourd/, '40 trades : toujours autorisé');
  assert.match(gate({ trades: many, s: { ...DEFAULTS, maxTradesPerDay: 40 } }).blocks.join(), /trades aujourd/, 'limite possible si tu la remets');
  assert.match(gate({ investedSol: 0.8, equity: 1 }).blocks.join(), /exposition/);
});
test('garde-fou : série de pertes → pause, puis reprise automatique', () => {
  const losses = Array.from({ length: 5 }, (_, i) => tr(-0.01, 2 + i));
  const g = gate({ trades: losses });
  assert.equal(g.pass, false); assert.match(g.blocks[0], /pertes d'affilée/);
  const later = gate({ trades: losses.map(x => ({ ...x, closedAt: x.closedAt - 30 * 60000 })) });
  assert.equal(later.pass, true);
  assert.equal(gate({ trades: [tr(0.02, 1), ...losses] }).pass, true, 'un gain casse la série');
});

test('time machine : pas assez de trades → pas de simulation', () => {
  assert.equal(timeMachine([tr(0.01, 1)], { equity: 1 }).ok, false);
});
test('time machine : bot gagnant → forte chance de profit ; bot perdant → faible', () => {
  const win = Array.from({ length: 30 }, (_, i) => tr(i % 4 === 0 ? -0.01 : 0.02, i));
  const lose = Array.from({ length: 30 }, (_, i) => tr(i % 4 === 0 ? 0.01 : -0.02, i));
  const a = timeMachine(win, { equity: 0.5, seed: 7 }), b = timeMachine(lose, { equity: 0.5, seed: 7 });
  assert.ok(a.ok && a.runs === 10000);
  assert.ok(a.probProfit > 0.9, `gagnant ${a.probProfit}`);
  assert.ok(b.probProfit < 0.1, `perdant ${b.probProfit}`);
  assert.ok(a.p5 <= a.median && a.median <= a.p95);
  assert.deepEqual(timeMachine(win, { equity: 0.5, seed: 7 }).median, a.median, 'reproductible');
});

test('budget de risque : la mise est plafonnée pour que la perte au stop reste ≤ X % du capital', () => {
  const plan = { rr: 4, stopPct: 25 };
  const args = { plan, m: { score: 90, mcap: 100_000 }, pair: { liquidity: { usd: 1e6 } }, solUsd: 150, avail: 10, equity: 1, mult: 1 };
  const r = sizeTrade({ ...args, s: { ...DEFAULTS, maxLossTradePct: 4, maxTradePct: 100, tradeSol: 0.5 } });
  assert.ok(r.sol * 0.25 <= 0.04 + 1e-9, `perte au stop ${r.sol * 0.25}`);
  assert.ok(r.why.some(w => /perte max/.test(w)));
  const off = sizeTrade({ ...args, s: { ...DEFAULTS, maxLossTradePct: 0, maxTradePct: 100, tradeSol: 0.5 } });
  assert.ok(off.sol > r.sol);
});
