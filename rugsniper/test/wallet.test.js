import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const W = await import('../src/wallet.js');

test('wallet : chiffrement PIN, déverrouillage, export/import', async () => {
  const kp = W.newKeypair();
  await W.saveWallet(kp, '1234');
  assert.equal(W.storedWallet().pubkey, kp.publicKey.toBase58());
  assert.ok(!store.get('rs.wallet.v1').includes(W.exportSecret(kp)));
  await assert.rejects(W.unlockWallet('0000'), /PIN incorrect/);
  const back = await W.unlockWallet('1234');
  assert.equal(back.publicKey.toBase58(), kp.publicKey.toBase58());
  assert.equal(W.importSecret(W.exportSecret(kp)).publicKey.toBase58(), kp.publicKey.toBase58());
  assert.throws(() => W.importSecret('abc'));
});
