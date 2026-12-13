// Stratégie « Double Structure » : analyse automatique (achat, vente en miroir, attente, horaires, réintégration)
// et scanner Forex (données Yahoo, signaux, journal simulé, plafonds de risque).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const { analyze, parisHour, ema } = await import('../src/dstruct/analyze.js');
const { DSWatch, DS_DEFAULTS, parseChart } = await import('../src/dstruct/watch.js');
const { buySetup, mirror } = await import('./fixtures/dstruct-gen.js');

test('achat VALIDÉ : structure 1 baissière, structure 2, zone, EMA 100, clôture, SL, TP, ratio', () => {
  const r = analyze(buySetup(), { tfMin: 60 });
  assert.equal(r.decision, 'VALIDÉ', r.why);
  assert.equal(r.side, 'achat');
  assert.ok(r.sl < r.zoneLo && r.zoneLo < r.zoneHi && r.zoneHi < r.entry && r.entry < r.tp, JSON.stringify(r));
  assert.ok(r.rr >= 2.5);
  assert.ok(['double creux', 'épaule-tête-épaule inversée', 'consolidation'].includes(r.shape));
  assert.ok(['détachée', '2-en-1'].includes(r.archi));
  assert.ok(r.checks.find(c => c.k === 'Actualités, spread, swap').ok === null, 'les actualités restent à vérifier par l’utilisateur');
});

test('vente VALIDÉE sur le graphique en miroir (mots et niveaux remis à l’endroit)', () => {
  const r = analyze(mirror(buySetup()), { tfMin: 60 });
  assert.equal(r.decision, 'VALIDÉ', r.why);
  assert.equal(r.side, 'vente');
  assert.ok(r.sl > r.zoneHi && r.zoneHi > r.zoneLo && r.zoneLo > r.entry && r.entry > r.tp, JSON.stringify(r));
  assert.ok(r.checks.some(c => /tendance haussière/.test(c.txt)));
  assert.ok(r.checks.some(c => /sous l’EMA 100/.test(c.txt)));
});

test('sans clôture hors zone : À ATTENDRE avec le niveau de déclenchement', () => {
  const r = analyze(buySetup({ breakout: false }), { tfMin: 60 });
  assert.equal(r.decision, 'À ATTENDRE');
  assert.ok(r.trigger > r.zoneHi);
  assert.equal(r.entry, null);
});

test('horaires 8 h–21 h, réintégration, unité de temps, données insuffisantes', () => {
  const night = analyze(buySetup({ start: Date.UTC(2026, 9, 5, 0) }), { tfMin: 60 });
  assert.equal(night.decision, 'INVALIDÉ');
  assert.match(night.why, /8 h–21 h/);
  assert.equal(analyze(buySetup({ start: Date.UTC(2026, 9, 5, 0) }), { tfMin: 60, hours: false }).decision, 'VALIDÉ');
  const c = buySetup();
  const last = c.at(-1);
  c.push({ t: last.t + 3600_000, o: last.c, h: last.c + 0.0003, l: 1.0968, c: 1.0970 }); // retour dans la zone
  const back = analyze(c, { tfMin: 60 });
  assert.notEqual(back.decision, 'VALIDÉ');
  assert.equal(analyze(buySetup(), { tfMin: 15 }).decision, 'INVALIDÉ');
  assert.equal(analyze(buySetup().slice(0, 100), { tfMin: 60 }).decision, 'INDÉTERMINABLE');
});

test('outils : heure de Paris (été/hiver), EMA', () => {
  assert.equal(parisHour(Date.UTC(2026, 6, 1, 8)), 10);
  assert.equal(parisHour(Date.UTC(2026, 0, 15, 8)), 9);
  const e = ema(Array.from({ length: 120 }, () => 2), 100);
  assert.equal(e[98], null);
  assert.equal(e[119], 2);
});

const yahooOf = (bars, step = 3600) => ({ chart: { result: [{ meta: { symbol: 'EURUSD=X' }, timestamp: bars.map(b => b.t / 1000), indicators: { quote: [{ open: bars.map(b => b.o), high: bars.map(b => b.h), low: bars.map(b => b.l), close: bars.map(b => b.c) }] } }] } });

test('données Yahoo : bougies clôturées seulement, regroupement H4', () => {
  const c = buySetup();
  const end = c.at(-1).t + 3600_000;
  assert.equal(parseChart(yahooOf(c), 60, end).length, c.length);
  assert.equal(parseChart(yahooOf(c), 60, end - 1).length, c.length - 1, 'la bougie en cours est ignorée');
  const h4 = parseChart(yahooOf(c), 240, end + 4 * 3600_000);
  assert.ok(h4.length >= Math.floor(c.length / 4));
  assert.ok(h4.every(b => b.t % (4 * 3600_000) === 0 && b.h >= b.l));
});

test('scanner : signal VALIDÉ, trade simulé suivi jusqu’à l’objectif, plafonds de risque', async () => {
  store.clear();
  const c = buySetup();
  const end = c.at(-1).t + 3600_000;
  let bars = c;
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => yahooOf(bars) });
  const logs = [];
  const w = new DSWatch({ settings: { ...DS_DEFAULTS, dsPairs: 'EURUSD' }, log: m => logs.push(m), fetchImpl, pauseMs: 0 });
  await w.tick(true, end + 120_000);
  const snap = w.snapshot();
  assert.equal(snap.rows[0].decision, 'VALIDÉ');
  assert.equal(snap.signals.length, 1);
  assert.equal(snap.sim.open, 1);
  assert.ok(logs.some(m => /ACHAT EURUSD H1 VALIDÉ/.test(m)));
  await w.tick(true, end + 180_000);
  assert.equal(w.snapshot().signals.length, 1, 'un signal n’est compté qu’une fois');
  // le prix atteint l'objectif
  const tp = snap.sim.trades[0].tp;
  bars = [...c, { t: end, o: c.at(-1).c, h: tp + 0.001, l: c.at(-1).c - 0.0002, c: tp }];
  await w.tick(true, end + 3600_000 + 120_000);
  const s2 = w.snapshot().sim;
  assert.equal(s2.open, 0);
  assert.equal(s2.wins, 1);
  assert.ok(s2.sumR >= 2.5);
  assert.ok(s2.equity > s2.capital);
  // plafonds : deux pertes aujourd'hui → 2 % du jour atteint, pas de nouveau trade simulé
  w.state.sim.push({ R: -1, closedT: Date.now(), status: 'sl', riskUsd: 10 }, { R: -1, closedT: Date.now(), status: 'sl', riskUsd: 10 });
  assert.equal(w.caps().ok, false);
  assert.match(w.caps().why, /jour/);
});

test('scanner : Yahoo indisponible → erreur affichée, rien ne casse', async () => {
  store.clear();
  const w = new DSWatch({ settings: { ...DS_DEFAULTS, dsPairs: 'EURUSD,GBPUSD' }, fetchImpl: async () => ({ ok: false, status: 503 }), pauseMs: 0 });
  await w.tick(true);
  const s = w.snapshot();
  assert.match(s.err, /indisponibles/);
  assert.ok(s.rows.every(r => r.decision === 'INDÉTERMINABLE'));
});
