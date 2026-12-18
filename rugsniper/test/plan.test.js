import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marketCheck, exitDecision } from '../src/risk.js';
import { planTrade } from '../src/plan.js';
import { isNewer } from '../src/version.js';
import { DEFAULTS as CFG, loadSettings } from '../src/config.js';
const DEFAULTS = { ...CFG, quickProfitPct: 0, sellAtX: '' };   // sorties classiques du plan (boucle de profit : dernier test)

const now = 1_800_000_000_000;
const pair = (o = {}) => ({
  dexId: 'pumpswap', pairAddress: 'P', baseToken: { address: 'M', symbol: 'TST' },
  quoteToken: { address: 'So11111111111111111111111111111111111111112' },
  priceNative: '0.000001', pairCreatedAt: now - 4 * 60000, marketCap: 30_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } },
  priceChange: { m5: 25, h1: 25 }, info: { socials: [{ type: 'twitter' }] }, ...o,
});

test('bandeau : seulement si la version distante est strictement plus récente', () => {
  assert.equal(isNewer('202612130100', '202612122251'), true);
  assert.equal(isNewer('202612122251', '202612122251'), false);
  assert.equal(isNewer('202612120900', '202612122251'), false); // ancienne copie en cache
  assert.equal(isNewer(undefined, '202612122251'), false);
  assert.equal(isNewer('abc', '202612122251'), false);
});

test('le bot décide : jeune token à petit mcap = gros gain possible, ratio gain/risque accepté', () => {
  const p = pair();
  const m = marketCheck(p, DEFAULTS, now);
  const plan = planTrade(p, m, DEFAULTS);
  assert.equal(plan.ok, true, plan.why);
  assert.ok(plan.tp2Pct > plan.tp1Pct && plan.tp1Pct >= 20);
  assert.ok(plan.stopPct >= 15 && plan.stopPct <= 35);
  assert.ok(plan.maxChasePct >= 3 && plan.maxChasePct <= 10);
});

test('le bot décide : token qui a déjà explosé sur 5 min = refusé (gain restant trop faible vs risque)', () => {
  const p = pair({ marketCap: 220_000, priceChange: { m5: 110, h1: 300 }, pairCreatedAt: now - 28 * 60000 });
  const plan = planTrade(p, marketCheck(p, { ...DEFAULTS, change5mMax: 200, mcapMax: 300_000 }, now), DEFAULTS);
  assert.equal(plan.ok, false, plan.why);
});

const pos = (plan, o = {}) => ({ entryPrice: 1, peakPrice: 1, lastPrice: 1, entryLiq: 20_000, openedAt: now - 60000, tp1Done: false, plan, ...o });
const mk = (b = 50, s = 40) => ({ liquidity: { usd: 20_000 }, txns: { m5: { buys: b, sells: s } } });
const plan = { stopPct: 20, tp1Pct: 40, tp2Pct: 100, trailActPct: 25, trailPct: 15, maxHoldMin: 20 };

test('sorties avec plan du bot : stop et cible propres au token', () => {
  assert.equal(exitDecision(pos(plan), mk(), 0.85, DEFAULTS, now), null);           // -15 % < stop du bot (20)
  assert.match(exitDecision(pos(plan), mk(), 0.79, DEFAULTS, now).reason, /stop loss/);
  assert.ok(exitDecision(pos(plan), mk(), 1.41, DEFAULTS, now).tp1);
  assert.match(exitDecision(pos(plan, { tp1Done: true, peakPrice: 1.9, lastPrice: 1.9 }), mk(), 2.05, DEFAULTS, now).reason, /cible/);
});

test('après TP1 le stop remonte au prix d’entrée', () => {
  const d = exitDecision(pos(plan, { tp1Done: true, peakPrice: 1.4, lastPrice: 1.02 }), mk(), 0.99, DEFAULTS, now);
  assert.match(d.reason, /remonté/);
  assert.equal(exitDecision(pos(plan, { tp1Done: true, peakPrice: 1.4, lastPrice: 1.3 }), mk(), 1.25, DEFAULTS, now), null);
});

test('élan retombé : le bot sort d’une position gagnante quand les vendeurs prennent le dessus', () => {
  const d = exitDecision(pos(plan), mk(10, 30), 1.1, DEFAULTS, now);
  assert.match(d.reason, /élan/);
});

test('durée prolongée tant que le token reste fort', () => {
  const p = pos(plan, { openedAt: now - 25 * 60000, peakPrice: 1.3, lastPrice: 1.3 });
  assert.equal(exitDecision(p, mk(80, 40), 1.3, DEFAULTS, now), null);                 // fort : limite 32 min
  assert.match(exitDecision(pos(plan, { openedAt: now - 25 * 60000 }), mk(), 1.0, DEFAULTS, now).reason, /durée|stagnation/); // pas fort : 20 min
});

test('sans plan (ou « le bot décide » désactivé) : seuils fixes des Réglages', () => {
  assert.equal(exitDecision(pos(null), mk(), 0.74, DEFAULTS, now).pct, 100);
  assert.equal(exitDecision(pos(plan), mk(), 0.74, { ...DEFAULTS, autoPrice: false }, now).pct, 100);
  assert.equal(exitDecision(pos(plan), mk(), 0.81, { ...DEFAULTS, autoPrice: false }, now), null); // stop fixe 25 %
});

test('réglages migrés sans écraser les choix de l’utilisateur (plus de sniping : 3 min d’historique minimum)', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  store.set('rs.settings.v1', JSON.stringify({ settingsVersion: 2, scanSec: 10, ageMaxMin: 90, ageMinMin: 1 }));
  const s = loadSettings();
  assert.equal(s.scanSec, 2); assert.equal(s.ageMinMin, 3);
  store.set('rs.settings.v1', JSON.stringify({ settingsVersion: 12, ageMinMin: 5, snipeOn: true, snipeOnly: true }));
  const s2 = loadSettings();
  assert.equal(s2.ageMinMin, 5, 'choix de l’utilisateur conservé');
  assert.equal('snipeOn' in s2 || 'snipeOnly' in s2, false, 'réglages de sniping supprimés');
  assert.equal(s.ageMaxMin, 90); // réglé par l'utilisateur : conservé
  assert.equal(s.autoPrice, true);
});

test('boucle de profit : tout vendu dès +20 % (au moins 1,2 × le stop), le stop reste actif', async () => {
  const { exitDecision } = await import('../src/risk.js');
  const DEFAULTS = { ...(await import('../src/config.js')).DEFAULTS, sellAtX: '' };
  const plan = { ok: true, stopPct: 15, tp1Pct: 40, tp2Pct: 120, trailActPct: 30, trailPct: 15, maxHoldMin: 60 };
  const pos = p => ({ entryPrice: 1, peakPrice: 1, openedAt: Date.now(), plan: p, tp1Done: false });
  const pair = { liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } };
  const ex = (p, price, s = DEFAULTS) => { const q = pos(p); q.peakPrice = Math.max(1, price); return exitDecision(q, pair, price, s); };
  assert.equal(ex(plan, 1.15), null, '+15 % : pas encore');
  const d = ex(plan, 1.21);
  assert.equal(d.pct, 100); assert.match(d.reason, /profit pris \+21\.0% \(objectif \+20%\)/);
  // stop large (25 %) : objectif relevé à +30 % pour gagner plus qu'on ne risque
  assert.equal(ex({ ...plan, stopPct: 25 }, 1.25), null);
  assert.match(ex({ ...plan, stopPct: 25 }, 1.31).reason, /objectif \+30%/);
  assert.match(ex(plan, 0.84).reason, /stop loss/);
  assert.equal(ex(plan, 1.21, { ...DEFAULTS, quickProfitPct: 0 }), null, 'désactivable');
});
