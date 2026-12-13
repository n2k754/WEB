import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOhlcv, ema, rsi, vwap, technicalRating, taSummary, ratingLabel } from '../src/ta.js';

const NOW = Date.parse('2026-12-13T12:00:00Z');
/** Bougies 1 min se terminant à NOW, à partir d'une liste de clôtures. */
const series = (closes, { vol = 1000, volLast } = {}) => closes.map((c, i) => {
  const o = i ? closes[i - 1] : c;
  const v = volLast && i >= closes.length - 3 ? volLast : vol;
  return { t: NOW - (closes.length - 1 - i) * 60000, o, h: Math.max(o, c) * 1.01, l: Math.min(o, c) * 0.99, c, v };
});
/** Hausse réaliste : 3 bougies vertes (+2,5 %) puis un petit repli (−2 %). */
const up = n => { const out = [1]; for (let i = 1; i < n; i++) out.push(out[i - 1] * (i % 4 === 3 ? 0.98 : 1.025)); return out; };

test('indicateurs de base', () => {
  assert.deepEqual(ema([1, 1, 1], 3), [1, 1, 1]);
  assert.equal(rsi([1, 2, 3, 4, 5, 6], 5), 100);
  assert.equal(rsi([6, 5, 4, 3, 2, 1], 5), 0);
  assert.equal(rsi([1, 2], 14), null);
  assert.ok(Math.abs(vwap([{ h: 2, l: 2, c: 2, v: 1 }, { h: 4, l: 4, c: 4, v: 3 }]) - 3.5) < 1e-9);
  assert.equal(ratingLabel(0.6), 'Achat fort');
  assert.equal(ratingLabel(0), 'Neutre');
  assert.equal(ratingLabel(-0.7), 'Vente forte');
});

test('parseOhlcv : format GeckoTerminal, tri chronologique, bougies invalides retirées', () => {
  const j = { data: { attributes: { ohlcv_list: [[1700000120, 2, 3, 1, 2.5, 10], [1700000060, 1, 2, 0.5, 2, 5], [1700000000, 0, 0, 0, 0, 0]] } } };
  const k = parseOhlcv(j);
  assert.equal(k.length, 2);
  assert.equal(k[0].t, 1700000060000);
  assert.equal(k[1].c, 2.5);
  assert.deepEqual(parseOhlcv({}), []);
});

test('tendance haussière saine avec volume acheteur → Achat, aucun veto', () => {
  const k = series(up(30), { vol: 1000, volLast: 2500 });
  const ta = technicalRating(k, { now: NOW, priceUsd: k.at(-1).c });
  assert.equal(ta.ok, true);
  assert.ok(ta.rating >= 0.25, `rating ${ta.rating}`);
  assert.match(ta.label, /Achat/);
  assert.equal(ta.veto, null);
  assert.ok(ta.adjust > 0);
  assert.match(taSummary(ta), /RSI/);
});

test('tendance baissière → Vente (note négative)', () => {
  const k = series(up(30).reverse());
  const ta = technicalRating(k, { now: NOW });
  assert.ok(ta.rating <= -0.1, `rating ${ta.rating}`);
  assert.match(ta.label, /Vente/);
});

test('vetos : dump en cours, chute depuis le plus haut, pic au-dessus du VWAP', () => {
  const dump = up(20); dump.push(dump.at(-1) * 0.75);
  assert.match(technicalRating(series(dump), { now: NOW }).veto, /dump en cours/);

  const fall = up(20); const top = fall.at(-1); fall.push(top * 0.9, top * 0.8, top * 0.65);
  assert.match(technicalRating(series(fall), { now: NOW }).veto, /chute|bougies rouges|dump/);

  const spike = Array(20).fill(1); spike.push(1.3, 1.7, 2.2);
  assert.match(technicalRating(series(spike, { vol: 1000, volLast: 400 }), { now: NOW }).veto, /VWAP|RSI/);
});

test('données insuffisantes, périmées ou incohérentes → note ignorée (ok=false)', () => {
  assert.equal(technicalRating(series([1, 1.1, 1.2]), { now: NOW }).ok, false);
  const stale = technicalRating(series(up(20)), { now: NOW + 10 * 60000 });
  assert.equal(stale.ok, false); assert.match(stale.why, /périmées/);
  const k = series(up(20));
  const bad = technicalRating(k, { now: NOW, priceUsd: k.at(-1).c * 2 });
  assert.equal(bad.ok, false); assert.match(bad.why, /incohérentes/);
});

test('veto essoufflement : prix étiré, RSI très haut, volume qui baisse → pas d’achat', () => {
  const c = Array(15).fill(1);
  for (let i = 0; i < 10; i++) c.push(c.at(-1) * 1.04);
  const k = series(c, { vol: 2000, volLast: 600 });
  const ta = technicalRating(k, { now: NOW });
  assert.match(ta.veto || '', /essoufflement|sans volume|VWAP|RSI/);
  // même tendance mais volume qui accélère : pas de veto d'essoufflement
  const ok = technicalRating(series(up(30), { vol: 1000, volLast: 2500 }), { now: NOW });
  assert.equal(ok.veto, null);
});
