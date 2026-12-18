import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletPnl, aimText } from '../src/pnl.js';
import { windowed } from '../src/series.js';
import { netPnl } from '../src/golive.js';
import { DEFAULTS } from '../src/config.js';

const now = new Date('2026-12-18T15:00:00').getTime();
const s = { ...DEFAULTS };

test('wallet en direct : PnL réalisé (frais compris), latent, du jour, % du capital de départ', () => {
  const trades = [
    { solIn: 0.1, solOut: 0.2, pnlSol: 0.1, closedAt: now - 3600_000 },              // aujourd'hui
    { solIn: 0.1, solOut: 0.05, pnlSol: -0.05, closedAt: now - 2 * 86_400_000 },     // avant-hier
  ];
  const positions = [{ solIn: 0.1, solOut: 0.05, valueSol: 0.12 }];                  // x2 déjà encaissé en partie : +0,07 latent
  const P = walletPnl({ trades, positions, equity: 1.2, s, now });
  const n0 = netPnl(trades[0], s), n1 = netPnl(trades[1], s);
  assert.ok(Math.abs(P.realized - (n0 + n1)) < 1e-5);
  assert.ok(n0 < 0.1, 'frais déduits');
  assert.ok(Math.abs(P.unrealized - 0.07) < 1e-9);
  assert.ok(Math.abs(P.total - (n0 + n1 + 0.07)) < 1e-5);
  assert.ok(Math.abs(P.today - (n0 + 0.07)) < 1e-5);
  assert.ok(Math.abs(P.start - (1.2 - P.total)) < 1e-5);
  assert.ok(Math.abs(P.totalPct - (P.total / P.start) * 100) < 0.01);
  assert.equal(P.invested, 0.05);
  assert.equal(P.n, 2); assert.equal(P.wins, 1); assert.equal(P.losses, 1);
  const E = walletPnl({ equity: null, s, now });
  assert.equal(E.total, 0); assert.equal(E.start, null); assert.equal(E.totalPct, null);
});

test('graphique : fenêtre de temps et réduction du nombre de points', () => {
  const pts = Array.from({ length: 2000 }, (_, i) => [now - (2000 - i) * 1000, i]);
  assert.equal(windowed(pts, 60_000, now).length, 60);
  const all = windowed(pts, Infinity, now, 400);
  assert.ok(all.length <= 401); assert.deepEqual(all.at(-1), pts.at(-1));
});

test('objectif affiché : prochain palier, paliers atteints', () => {
  assert.equal(aimText({ xDone: 0 }, s), 'vise x2');
  assert.equal(aimText({ xDone: 1 }, s), 'x2 ✓ · vise x3');
  assert.equal(aimText({ plan: { tp2Pct: 80 } }, { ...s, sellAtX: '' }), 'vise +80 %');
});
