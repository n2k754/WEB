import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

let calls = [];
let failGecko = true;
globalThis.fetch = async url => {
  calls.push(url);
  if (url.includes('geckoterminal') && failGecko) throw new TypeError('Load failed');
  if (url.includes('/tokens/v1/')) return { ok: true, status: 200, json: async () => [] };
  return { ok: true, status: 200, json: async () => (url.includes('gecko') ? { data: [] } : []) };
};

const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { discoverTokens, hostPause, fetchPairs } = await import('../src/dex.js');

test('GeckoTerminal refusé : pause automatique, plus de requêtes pendant la pause, DexScreener continue', async () => {
  calls = [];
  const r1 = await discoverTokens({ useGecko: true });
  assert.equal(r1.errors.length, 1);
  assert.match(r1.errors[0], /GeckoTerminal.*pause/);
  assert.ok(hostPause('gecko') > 0);
  calls = [];
  const r2 = await discoverTokens({ useGecko: true });
  assert.equal(calls.filter(u => u.includes('gecko')).length, 0, 'aucune requête Gecko pendant la pause');
  assert.equal(r2.errors.length, 0);
  await fetchPairs(['A']);
  assert.ok(calls.some(u => u.includes('/tokens/v1/')), 'les prix restent disponibles');
});

test('moteur : une seule boucle, dispose arrête tout, surveillance indépendante du bouton Arrêter', async () => {
  const s = { ...DEFAULTS, scanSec: 5, pollSec: 2, useRugcheck: false };
  const e = new Engine({ settings: s });
  await e.start();
  await e.start(); // double démarrage ignoré
  assert.ok(e.timers.scan);
  e.loop('scan', async () => {}, 1000, () => true); // deuxième boucle du même nom refusée
  e.state.positions.push({ id: 'x', mode: 'paper', open: true, mint: 'M', sym: 'M', entryPrice: 1, peakPrice: 1, units: 1, solIn: 0.05, solOut: 0, openedAt: Date.now(), sells: [] });
  e.ensureMonitor();
  assert.ok(e.monitoring);
  e.stop();
  assert.equal(e.timers.scan, undefined);
  assert.ok(e.monitoring, 'les positions restent surveillées après « Arrêter »');
  e.dispose();
  assert.deepEqual(Object.keys(e.timers), []);
  assert.equal(e.running, false);
});
