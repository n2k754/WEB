import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankCandidate, RankBook, pickBar } from '../src/pick.js';
import { capitalSlots, minStakeSol, roundTripCostSol, ACCOUNT_RENT_SOL, CLOSE_TX_SOL } from '../src/costs.js';
import { DEFAULTS } from '../src/config.js';

test('coûts : aller-retour = 2 transactions + compte du token (Solana seulement)', () => {
  // ancien fonctionnement : priority fee pleine (payée en entier via pump.fun) et dépôt jamais récupéré
  const old = { priorityMaxLamports: 2_000_000, maxFeePct: 8, closeAccounts: false };
  assert.ok(Math.abs(roundTripCostSol(old) - (2 * 0.002005 + ACCOUNT_RENT_SOL)) < 1e-9);
  assert.ok(roundTripCostSol(old, 'base') < roundTripCostSol(old));
  assert.ok(Math.abs(minStakeSol(old) - roundTripCostSol(old) / 0.08) < 1e-6);
  // nouveau : priority 1,5 % de la mise (urgences au max) et dépôt récupéré en fermant le compte
  const s = { ...DEFAULTS };
  assert.ok(Math.abs(roundTripCostSol(s, 'solana', 0.05) - (2 * (0.000005 + 0.00075) + CLOSE_TX_SOL)) < 1e-9);
  assert.ok(roundTripCostSol(s, 'solana', 0.05) / 0.05 < 0.035, 'frais fixes d’un aller-retour de 0,05 SOL : moins de 3,5 %');
  assert.ok(roundTripCostSol(old, 'solana', 0.05) / 0.05 > 0.11, 'avant : plus de 11 %');
  const min = minStakeSol(s);
  assert.ok(Math.abs(roundTripCostSol(s, 'solana', min) - 0.08 * min) < 1e-6, 'mise minimale : frais = 8 %');
});

test('nombre de positions selon le capital : 25 $ ≈ 0,43 SOL → quelques positions rentables, gros capital → max', () => {
  const s = { ...DEFAULTS, riskLimits: true };
  const small = capitalSlots(0.43, s);
  assert.ok(small >= 2 && small <= 5, `0,43 SOL → ${small}`);
  assert.equal(capitalSlots(0.025, s), 1);
  assert.equal(capitalSlots(50, s), s.maxPositions);
  assert.equal(capitalSlots(0.43, { ...s, autoSlots: false }), s.maxPositions);
});

test('rang : score + qualité du pari + fraîcheur', () => {
  const s = { minRewardRisk: 2.5 };
  const a = rankCandidate({ m: { score: 70, ageMin: 3 } }, { rr: 5 }, s);
  const b = rankCandidate({ m: { score: 70, ageMin: 20 } }, { rr: 2.5 }, s);
  assert.ok(a > b);
  assert.equal(rankCandidate({ m: { score: 60, ageMin: 9 }, brain: { score: 66 } }, null, s), 66);
});

test('barre : il faut être dans le haut du classement, et plus encore quand il reste peu de places', () => {
  const book = new RankBook();
  const t0 = Date.now();
  for (let i = 0; i < 40; i++) book.add('m' + i, 50 + i, t0);   // rangs 50 … 89
  book.add('m0', 99, t0 + 1000);                                 // même token dans la minute : ignoré
  assert.equal(book.size, 40);
  const empty = pickBar(book, { free: 4, slots: 4, top: 50 });
  const last = pickBar(book, { free: 1, slots: 4, top: 50 });
  assert.equal(empty.topPct, 50);
  assert.ok(last.topPct < empty.topPct);
  assert.ok(last.bar > empty.bar, `${last.bar} > ${empty.bar}`);
  assert.equal(empty.bar, 70);
  assert.equal(pickBar(new RankBook(), { free: 2, slots: 2 }).bar, null, 'pas assez de comparaisons');
});

test('fenêtre glissante : les vieux rangs sortent du classement', () => {
  const book = new RankBook(60_000);
  book.add('a', 90, 0);
  book.add('b', 60, 120_000);
  assert.equal(book.size, 1);
  assert.equal(book.quantile(0.5), 60);
});

test('garde-fous désactivés : tout le capital est utilisable, mais jamais plus de maxPositions (5)', () => {
  const s = { ...DEFAULTS, riskLimits: false, tradeSol: 0.05, reserveSol: 0.03 };
  assert.equal(DEFAULTS.maxPositions, 5);
  assert.equal(capitalSlots(50, s), 5);
  // mises proportionnelles au capital (10 % max, ~6 % en moyenne, 0,01 SOL minimum) : 0,2 SOL → 5 petites positions
  assert.equal(capitalSlots(0.2, s), 5);
  assert.equal(capitalSlots(0.06, s), 3);                          // 0,03 SOL investissable : 3 mises de 0,01 SOL
  assert.equal(capitalSlots(0.025, s), 1);
});
