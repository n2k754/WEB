import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safetyCheck } from '../src/risk.js';
import { DEFAULTS } from '../src/config.js';

const pair = { dexId: 'pumpswap', pairAddress: 'P', baseToken: { address: 'M', symbol: 'T' } };
const deadRpc = { call: async () => { throw new Error('RPC api.mainnet-beta.solana.com injoignable'); } };
const okRug = async () => ({ score_normalised: 10, risks: [] });
const down = async () => { throw new Error('injoignable'); };
const jupOk = async () => ({ decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 18 } });

test('RPC public mort mais Jupiter OK : le token passe (le bug « vérif on-chain impossible »)', async () => {
  const r = await safetyCheck({ pair, s: DEFAULTS, rpc: deadRpc, tokenInfo: jupOk, rugcheck: okRug });
  assert.equal(r.pass, true, r.fails.join());
  assert.equal(r.decimals, 6);
  assert.deepEqual(r.sources, ['Jupiter', 'RugCheck']);
});

test('mint authority active ou holders concentrés : rejet définitif', async () => {
  const bad = async () => ({ decimals: 6, audit: { mintAuthorityDisabled: false, freezeAuthorityDisabled: true, topHoldersPercentage: 18 } });
  let r = await safetyCheck({ pair, s: DEFAULTS, rpc: deadRpc, tokenInfo: bad, rugcheck: okRug });
  assert.equal(r.pass, false); assert.equal(r.definitive, true);
  const conc = async () => ({ decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 70 } });
  r = await safetyCheck({ pair, s: DEFAULTS, rpc: deadRpc, tokenInfo: conc, rugcheck: okRug });
  assert.equal(r.pass, false); assert.equal(r.definitive, true);
});

test('Jupiter et RPC indisponibles : RugCheck prend le relais', async () => {
  const r = await safetyCheck({ pair, s: DEFAULTS, rpc: deadRpc, tokenInfo: down, rugcheck: okRug });
  assert.equal(r.pass, true, r.fails.join());
});

test('aucune source : mis en attente (pas de blacklist définitive)', async () => {
  const r = await safetyCheck({ pair, s: DEFAULTS, rpc: deadRpc, tokenInfo: down, rugcheck: down });
  assert.equal(r.pass, false);
  assert.equal(r.definitive, false);
});
