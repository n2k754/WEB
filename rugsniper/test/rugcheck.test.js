import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rugcheckVerdict } from '../src/services.js';
import { DEFAULTS } from '../src/config.js';

test('RugCheck : « Low Liquidity » seul ne bloque pas', () => {
  const v = rugcheckVerdict({ score_normalised: 20, risks: [{ name: 'Low Liquidity', level: 'danger' }] }, DEFAULTS);
  assert.equal(v.pass, true);
  assert.match(v.label, /20\/100/);
});
test('RugCheck : risques critiques et score trop haut bloquent', () => {
  assert.equal(rugcheckVerdict({ score_normalised: 10, risks: [{ name: 'Freeze Authority still enabled', level: 'danger' }] }, DEFAULTS).pass, false);
  assert.equal(rugcheckVerdict({ score_normalised: 10, risks: [{ name: 'Large Amount of LP Unlocked', level: 'danger' }] }, DEFAULTS).pass, false);
  assert.equal(rugcheckVerdict({ score_normalised: 85, risks: [] }, DEFAULTS).pass, false);
  assert.equal(rugcheckVerdict({ score_normalised: 10, risks: [{ name: 'Single holder ownership', level: 'warn' }] }, DEFAULTS).pass, true);
});
