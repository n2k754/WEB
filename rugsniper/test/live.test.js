import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction, PublicKey } from '@solana/web3.js';
import { LiveTrader } from '../src/trader.js';
import { DEFAULTS } from '../src/config.js';

const kp = Keypair.generate();
const unsigned = () => {
  const msg = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: '11111111111111111111111111111111',
    instructions: [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: new PublicKey('11111111111111111111111111111112'), lamports: 1 })] }).compileToV0Message();
  return Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
};

function mockFetch({ executeFails = false } = {}) {
  const log = [];
  globalThis.fetch = async (url, init = {}) => {
    log.push(`${init.method || 'GET'} ${url}`);
    const res = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body });
    if (url.includes('/swap/v2/order')) return res(200, { transaction: unsigned(), requestId: 'req1', outAmount: '123456789', inAmount: '50000000' });
    if (url.includes('/swap/v2/execute')) {
      if (executeFails) throw new TypeError('Load failed');
      const body = JSON.parse(init.body);
      const tx = VersionedTransaction.deserialize(Buffer.from(body.signedTransaction, 'base64'));
      assert.ok(tx.signatures[0].some(b => b !== 0), 'transaction signée par le bot');
      assert.equal(body.requestId, 'req1');
      return res(200, { status: 'Success', signature: 'SIG123', outputAmountResult: '120000000', inputAmountResult: '50000000' });
    }
    if (url.includes('/ultra/v1/holdings/')) return res(200, { amount: '900000000', uiAmount: 0.9, tokens: { MINT: [{ amount: '120000000', uiAmount: 120, decimals: 6 }] } });
    return res(404, { error: 'not found' });
  };
  return log;
}

test('trading réel : solde, achat et vente via Jupiter order/execute, sans RPC', async () => {
  const log = mockFetch();
  const t = new LiveTrader({ ...DEFAULTS, pumpOnly: false, rpcUrl: 'https://rpc.invalid' }, kp);
  assert.equal(await t.balance(), 0.9);
  const b = await t.buy('MINT', 0.05);
  assert.equal(b.sig, 'SIG123'); assert.equal(b.tokenRaw, 120000000n);
  const s = await t.sell('MINT', 50);
  assert.equal(s.soldRaw, 60000000n); assert.ok(s.solOut > 0);
  assert.ok(!log.some(l => l.includes('rpc.invalid')), 'aucun appel RPC');
});

test('exécution incertaine : pas de deuxième ordre (pas de double achat)', async () => {
  const log = mockFetch({ executeFails: true });
  const t = new LiveTrader({ ...DEFAULTS, pumpOnly: false, rpcUrl: 'https://rpc.invalid' }, kp);
  await assert.rejects(t.buy('MINT', 0.05));
  assert.equal(log.filter(l => l.includes('/order') || l.includes('/quote')).length, 1);
});
