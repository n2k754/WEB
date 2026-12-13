// Priorité aux memecoins Solana : les autres chaînes et les actions US sont coupées (réactivables dans Réglages).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const { loadSettings, DEFAULTS, CHAINS } = await import('../src/config.js');

test('nouvel utilisateur : Solana seulement', () => {
  store.clear();
  const s = loadSettings();
  assert.equal(s.chain_solana, true);
  for (const c of CHAINS.filter(c => c.id !== 'solana')) assert.equal(s[`chain_${c.id}`], false, c.id);
});

test('mise à jour : anciennes valeurs par défaut migrées vers Solana seulement, choix personnels gardés', () => {
  store.clear();
  store.set('rs.settings.v1', JSON.stringify({ settingsVersion: 8, chain_solana: true, chain_base: true, chain_bsc: true, stocksOn: true, minScore: 70 }));
  const s = loadSettings();
  assert.equal(s.chain_base, false); assert.equal(s.chain_bsc, false); assert.equal(s.stocksOn, false);
  assert.equal(s.chain_solana, true); assert.equal(s.minScore, 70);
  assert.equal(s.settingsVersion, DEFAULTS.settingsVersion);
  // après la migration, réactiver une chaîne est respecté
  store.set('rs.settings.v1', JSON.stringify({ ...s, chain_base: true }));
  assert.equal(loadSettings().chain_base, true);
});
