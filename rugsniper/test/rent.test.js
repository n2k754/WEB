import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { LiveTrader } from '../src/trader.js';
import { priorityLamports } from '../src/costs.js';
import { DEFAULTS } from '../src/config.js';

const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PE9EUQvhcVuTH9';
const acc = (pubkey, amount, lamports = 2_074_080) => ({ pubkey, account: { owner: TOKEN22, lamports, data: { parsed: { info: { tokenAmount: { amount } } } } } });

const mk = accounts => {
  const kp = Keypair.generate();
  const sent = [];
  const t = new LiveTrader({ ...DEFAULTS, rpcUrl: 'http://rpc.invalid' }, kp);
  t.signer = { kind: 'bot', owner: kp.publicKey.toBase58(), send: async tx => { sent.push(tx); return 'SIG_CLOSE'; } };
  t.rpc = {
    call: async m => (m === 'getTokenAccountsByOwner' ? { value: accounts } : 1000),
    latestBlockhash: async () => ({ blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 99 }),
  };
  return { t, sent };
};

test('vente totale : le compte vide du token est fermé et le dépôt revient au wallet', async () => {
  const a = Keypair.generate().publicKey.toBase58();
  const { t, sent } = mk([acc(a, '0')]);
  const r = await t.closeEmpty('Mint1111111111111111111111111111111111pump');
  assert.equal(r.closed, 1);
  assert.ok(Math.abs(r.sol - 0.00207408) < 1e-12);
  assert.equal(sent.length, 1);
  const tx = sent[0];
  assert.ok(tx instanceof VersionedTransaction);
  const ix = tx.message.compiledInstructions[0];
  assert.equal(tx.message.staticAccountKeys[ix.programIdIndex].toBase58(), TOKEN22, 'programme du token (Token-2022 ici)');
  assert.deepEqual([...ix.data], [9], 'instruction CloseAccount');
  assert.equal(tx.message.staticAccountKeys[ix.accountKeyIndexes[0]].toBase58(), a, 'le bon compte');
});

test('il reste des tokens, réglage coupé ou Phantom : rien n’est fermé', async () => {
  const a = Keypair.generate().publicKey.toBase58();
  const full = mk([acc(a, '12345')]);
  assert.equal((await full.t.closeEmpty('M')).closed, 0);
  assert.equal(full.sent.length, 0);
  const off = mk([acc(a, '0')]); off.t.s.closeAccounts = false;
  assert.equal((await off.t.closeEmpty('M')).closed, 0);
  const ph = mk([acc(a, '0')]); ph.t.signer.kind = 'phantom';
  assert.equal((await ph.t.closeEmpty('M')).closed, 0);
});

test('priority fee proportionnée à la mise, maximum pour les sorties urgentes', () => {
  assert.equal(priorityLamports(DEFAULTS, 0.05), 750_000);
  assert.equal(priorityLamports(DEFAULTS, 0.001), 100_000, 'plancher');
  assert.equal(priorityLamports(DEFAULTS, 10), 2_000_000, 'plafond');
  assert.equal(priorityLamports(DEFAULTS, 0.05, true), 2_000_000, 'rug : vitesse maximale');
});
