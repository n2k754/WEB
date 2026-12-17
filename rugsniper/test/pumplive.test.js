// pump.fun en temps réel : flux trade par trade, sorties instantanées, créateur qui vend, exécution PumpPortal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
let dexCalls = 0;
globalThis.fetch = async url => {
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  if (url.includes('/tokens/v1/')) dexCalls++;
  return reply([]); // DexScreener ne connaît pas encore ces tokens : seul le flux pump.fun les voit
};

const { PumpFeed } = await import('../src/pumpfeed.js');
const { Engine } = await import('../src/engine.js');
const { LiveTrader, isPumpToken } = await import('../src/trader.js');
const { DEFAULTS } = await import('../src/config.js');

const MINT = 'Mint1111111111111111111111111111111111pump', DEV = 'DevWallet', TOTAL = 1_073_000_000;
const create = (feed, t, vSol = 31) => feed.handle({ txType: 'create', mint: MINT, name: 'Chat', symbol: 'CHAT', traderPublicKey: DEV, initialBuy: 30_000_000, solAmount: 1, vSolInBondingCurve: vSol, vTokensInBondingCurve: TOTAL * 30 / vSol, marketCapSol: 29, bondingCurveKey: 'Curve1' }, t);
const trade = (feed, t, type, who, vSol, tokenAmount = 1_000_000, solAmount = 0.5) =>
  feed.handle({ txType: type, mint: MINT, traderPublicKey: who, solAmount, tokenAmount, vSolInBondingCurve: vSol, vTokensInBondingCurve: TOTAL * 30 / vSol, marketCapSol: vSol, pool: 'pump' }, t);
const until = async (cond, ms = 2000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10)); return cond(); };

test('flux pump.fun : paire calculée trade par trade (prix, achats/ventes, liquidité, acheteurs)', () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 60_000;
  create(feed, t0);
  trade(feed, t0 + 1000, 'buy', 'A', 32);
  trade(feed, t0 + 2000, 'buy', 'B', 33);
  trade(feed, t0 + 3000, 'sell', 'C', 32.5);
  const p = feed.pairOf(MINT, 150, t0 + 3500);
  assert.equal(p.dexId, 'pumpfun');
  assert.equal(p.baseToken.symbol, 'CHAT');
  assert.ok(Math.abs(Number(p.priceNative) - 32.5 / (TOTAL * 30 / 32.5)) < 1e-15);
  assert.deepEqual(p.txns.m5, { buys: 3, sells: 1 }); // l'achat du créateur à la création compte
  assert.equal(p.live.buyers5, 3);
  assert.ok(Math.abs(p.liquidity.usd - 2.5 * 150 * 2) < 1e-6, 'liquidité = vrai SOL de la courbe');
  assert.ok(p.priceChange.m5 > 0);
  assert.equal(feed.extraTokens().get(MINT), 'pump.fun live', 'transmis au moteur dès la création');
  assert.equal(feed.extraTokens().size, 0, 'une seule fois');
  feed.handle({ txType: 'migrate', mint: MINT }, t0 + 4000);
  assert.equal(feed.pairOf(MINT, 150, t0 + 4000), null, 'migré : DexScreener prend le relais');
});

test('flux pump.fun : créateur qui vend, ticks des positions, rafales d’achats', () => {
  const ev = { dev: [], tick: [], act: [] };
  const feed = new PumpFeed({ onDevSell: (m, T) => ev.dev.push(T.devSoldPct), onTick: m => ev.tick.push(m), onActivity: m => ev.act.push(m) });
  const t0 = Date.now();
  create(feed, t0);
  trade(feed, t0 + 100, 'buy', 'A', 32);
  trade(feed, t0 + 200, 'buy', 'B', 33);
  assert.equal(ev.act.length, 1, 'rafale (3 achats en 10 s) signalée');
  trade(feed, t0 + 300, 'buy', 'C', 34);
  assert.equal(ev.act.length, 1, 'au plus une fois par seconde');
  trade(feed, t0 + 400, 'sell', DEV, 33, 15_000_000);
  assert.deepEqual(ev.dev, [50], 'le créateur a vendu la moitié de ses tokens');
  assert.equal(feed.pairOf(MINT, 150, t0 + 500).live.devSoldPct, 50);
  assert.equal(ev.tick.length, 0);
  feed.hold(MINT);
  trade(feed, t0 + 500, 'buy', 'D', 34);
  assert.deepEqual(ev.tick, [MINT], 'token en position : chaque trade est transmis');
  feed.prune(t0 + 30 * 60_000);
  assert.ok(feed.tape.has(MINT), 'un token en position reste suivi');
  feed.release(MINT);
  feed.prune(t0 + 30 * 60_000);
  assert.ok(!feed.tape.has(MINT));
});

const engineWith = (feed, extra = {}) => {
  store.clear();
  feed.status.state = 'connecté';
  const e = new Engine({ settings: { ...DEFAULTS, mode: 'paper', useRugcheck: false, useGecko: false, useTA: false, ...extra }, hooks: { pump: feed, extraTokens: () => feed.extraTokens() } });
  e.solLast = 150;
  return e;
};

test('position pump.fun : la chute est vendue au trade suivant, sans attendre le cycle de suivi', async () => {
  const feed = new PumpFeed({});
  const t0 = Date.now();
  create(feed, t0, 40);
  const e = engineWith(feed);
  const pair = feed.pairOf(MINT, 150);
  assert.ok(await e.openPosition(pair, Number(pair.priceNative), 6, 0.1, null));
  const pos = e.positions[0];
  assert.equal(pos.liqSrc, 'tape');
  assert.ok(feed.held.has(MINT), 'la position est suivie trade par trade');
  dexCalls = 0;
  const t1 = Date.now();
  trade(feed, t1, 'sell', 'X', 30.5, 300_000_000, 9.5); // prix −40 % en un trade
  assert.ok(await until(() => !pos.open), 'position vendue');
  assert.ok(Date.now() - t1 < 1000, `vendue en ${Date.now() - t1} ms`);
  assert.match(pos.closeReason, /RUG|stop/);
  assert.equal(dexCalls, 0, 'aucune requête DexScreener : le prix vient du flux');
  assert.ok(!feed.held.has(MINT), 'plus suivi une fois vendu');
  e.dispose();
  assert.equal(feed.onTick, null, 'le moteur remplacé se détache du flux');
});

test('position pump.fun : le créateur vend → sortie immédiate, et plus d’achat de ce token', async () => {
  const feed = new PumpFeed({});
  create(feed, Date.now(), 40);
  const e = engineWith(feed);
  const pair = feed.pairOf(MINT, 150);
  assert.ok(await e.openPosition(pair, Number(pair.priceNative), 6, 0.1, null));
  const pos = e.positions[0];
  trade(feed, Date.now(), 'sell', DEV, 39.9, 9_000_000, 0.1); // 30 % de ses tokens, prix quasi inchangé
  assert.ok(await until(() => !pos.open));
  assert.match(pos.closeReason, /créateur vend \(30%/);
  assert.ok(e.blacklist.has(MINT));
  e.dispose();
});

test('scan : un token pump.fun tout neuf est analysé avec le flux, sans DexScreener ; créateur vendeur refusé', async () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 90_000;
  create(feed, t0, 31);
  for (let i = 1; i <= 12; i++) trade(feed, t0 + i * 5000, 'buy', 'W' + i, 31 + i * 0.4);
  const e = engineWith(feed, { discoverSec: 3600 });
  e.lastDiscover = Date.now();
  e.running = true;
  await e.scan();
  const r = e.radar.find(x => x.mint === MINT);
  assert.ok(r, 'analysé');
  assert.ok(r.reasons.some(x => /pump\.fun en direct/.test(x)), JSON.stringify(r.reasons));
  // petite vente du créateur (3 %) : le token n'est plus acheté (refus à l'analyse, mode sélectif)
  trade(feed, Date.now(), 'sell', DEV, 35, 900_000);
  e.watch.get(MINT).nextCheck = 0;
  e.radar = [];
  await e.scan();
  const r2 = e.radar.find(x => x.mint === MINT);
  assert.ok(r2 && r2.fails.some(x => /créateur a vendu 3%/.test(x)), 'refusé : ' + JSON.stringify(r2?.fails));
  // vente plus grosse (≥ devSellExitPct, 5 %) : token écarté tout de suite, sans attendre le scan
  trade(feed, Date.now(), 'sell', DEV, 34, 900_000);
  assert.ok(e.blacklist.has(MINT) && !e.watch.has(MINT));
  e.running = false; e.dispose();
});

// ------------------------------------------------------------------ exécution réelle via PumpPortal
const fakeTxBytes = () => {
  const kp = Keypair.generate();
  const msg = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: '11111111111111111111111111111111', instructions: [] }).compileToV0Message();
  return new VersionedTransaction(msg).serialize();
};
const mkTrader = ({ status = 200, sendFails = false } = {}) => {
  const calls = { pp: [], sent: 0, jup: 0 };
  const signer = { kind: 'bot', owner: 'OwnerPubkey', send: async () => { calls.sent++; if (sendFails) throw new Error('rejet réseau'); return 'SIG_PUMP'; }, sign: async t => t };
  const t = new LiveTrader({ ...DEFAULTS, rpcUrl: 'http://rpc.invalid', jupiterBase: 'http://jup.invalid', pumpTrade: true, slippageBps: 1500, priorityMaxLamports: 200_000 }, signer);
  let sol = 1.0;
  t.rpc = { call: async () => 1000, tokenBalanceRaw: async () => 5_000_000_000n, solBalance: async () => (sol += 0.25) - 0.25 };
  t.fetch = async (url, o) => { calls.pp.push(JSON.parse(o.body)); return { status, text: async () => 'erreur', arrayBuffer: async () => fakeTxBytes().buffer }; };
  t.jupBuy = async () => { calls.jup++; return { sig: 'SIG_JUP', tokenRaw: 1n, via: 'Jupiter' }; };
  t.jupSell = async () => { calls.jup++; return { sig: 'SIG_JUP', solOut: 0.1, soldRaw: 1n, via: 'Jupiter' }; };
  return { t, calls };
};

test('réel : tokens pump.fun achetés et vendus via PumpPortal (transaction signée ici)', async () => {
  assert.ok(isPumpToken(MINT, 'raydium'));
  assert.ok(isPumpToken('Abc', 'pumpfun'));
  assert.ok(!isPumpToken('Abc', 'raydium'));
  const { t, calls } = mkTrader();
  const b = await t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' });
  assert.equal(b.sig, 'SIG_PUMP');
  assert.equal(b.tokenRaw, 5_000_000_000n);
  assert.match(b.via, /PumpPortal/);
  assert.deepEqual(calls.pp[0], { publicKey: 'OwnerPubkey', action: 'buy', mint: MINT, amount: 0.1, denominatedInSol: 'true', slippage: 15, priorityFee: 0.0002, pool: 'auto' });
  const s = await t.sell(MINT, 100, 1e-7, { dex: 'pumpfun' });
  assert.equal(calls.pp[1].action, 'sell');
  assert.equal(calls.pp[1].amount, '100%');
  assert.equal(calls.pp[1].denominatedInSol, 'false');
  assert.equal(s.sig, 'SIG_PUMP');
  assert.ok(Math.abs(s.solOut - 0.25) < 1e-9, 'SOL reçu = écart de solde');
  assert.equal(calls.jup, 0);
});

test('réel : « pump.fun seulement » → achat sur pump.fun ou rien ; tokens hors pump.fun refusés', async () => {
  const down = mkTrader({ status: 503 });
  await assert.rejects(down.t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' }), /achat pump\.fun impossible/);
  assert.equal(down.calls.jup, 0, 'pas d’achat via Jupiter');
  await assert.rejects(down.t.buy('So1aNaTokenSansSuffixe1111111111111111111', 0.1, 1e-7, { dex: 'raydium' }), /pas un memecoin pump\.fun/);
  assert.equal(down.calls.jup, 0);
  const out = await down.t.sell(MINT, 100, 1e-7, { dex: 'pumpfun' }); // vendre reste toujours possible : Jupiter en secours
  assert.equal(out.sig, 'SIG_JUP');
  const off = mkTrader();
  off.t.s.pumpTrade = false;                       // l'ancien réglage ne fait pas passer par Jupiter tant que « pump.fun seulement » est actif
  await off.t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' });
  assert.equal(off.calls.pp.length, 1);
  assert.equal(off.calls.jup, 0);
});

test('réel : PumpPortal indisponible → Jupiter ; ordre déjà envoyé → jamais de second ordre', async () => {
  const down = mkTrader({ status: 503 });
  down.t.s.pumpOnly = false;
  const b = await down.t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' });
  assert.equal(b.sig, 'SIG_JUP');
  assert.match(b.via, /PumpPortal HTTP 503/);
  assert.equal(down.calls.sent, 0);
  const failing = mkTrader({ sendFails: true });
  await assert.rejects(failing.t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' }), /rejet réseau/);
  assert.equal(failing.calls.jup, 0, 'pas de doublon via Jupiter');
  const off = mkTrader();
  off.t.s.pumpTrade = false; off.t.s.pumpOnly = false;
  await off.t.buy(MINT, 0.1, 1e-7, { dex: 'pumpfun' });
  assert.equal(off.calls.pp.length, 0, 'réglage coupé : Jupiter seulement');
});

// ------------------------------------------------------------------ vendre AVANT le rug
test('anti-rug : un gros portefeuille ou la foule qui vide la réserve → sortie immédiate, et pas d’achat', async () => {
  const { exitDecision } = await import('../src/risk.js');
  const feed = new PumpFeed({});
  const t0 = Date.now() - 20_000;
  create(feed, t0, 40);                                              // 10 SOL réels dans la courbe
  for (let i = 1; i <= 6; i++) trade(feed, t0 + i * 1000, 'buy', 'B' + i, 40 + i * 0.5, 1_000_000, 0.5);   // 13 SOL
  const calm = feed.pairOf(MINT, 150, t0 + 7000);
  assert.equal(calm.live.bigSell30, 0); assert.equal(calm.live.netOut30, 0);
  const pos = { entryPrice: Number(calm.priceNative), peakPrice: Number(calm.priceNative), lastPrice: Number(calm.priceNative), openedAt: t0, entryLiq: calm.liquidity.usd };
  assert.equal(exitDecision(pos, calm, Number(calm.priceNative), DEFAULTS, t0 + 7000), null, 'rien d’anormal : on garde');
  // un seul portefeuille revend 2,5 SOL (≈ 19 % de la réserve) en quelques secondes
  trade(feed, t0 + 9000, 'sell', 'WHALE', 41.75, 5_000_000, 1.25);
  trade(feed, t0 + 10000, 'sell', 'WHALE', 40.5, 5_000_000, 1.25);
  const dump = feed.pairOf(MINT, 150, t0 + 10000);
  assert.ok(dump.live.bigSell30 >= 12, `gros vendeur ${dump.live.bigSell30}%`);
  const d = exitDecision(pos, dump, Number(dump.priceNative), DEFAULTS, t0 + 10000);
  assert.ok(d?.urgent && /ANTI-RUG : un portefeuille vend/.test(d.reason), JSON.stringify(d));
  assert.equal(exitDecision(pos, dump, Number(dump.priceNative), { ...DEFAULTS, rugEarlyExit: false }, t0 + 10000)?.reason?.startsWith('ANTI-RUG') ?? false, false, 'désactivable');
  // la foule : beaucoup de petits vendeurs différents
  const feed2 = new PumpFeed({});
  create(feed2, t0, 40);
  for (let i = 1; i <= 6; i++) trade(feed2, t0 + i * 1000, 'buy', 'B' + i, 40 + i * 0.5, 1_000_000, 0.5);
  for (let i = 0; i < 10; i++) trade(feed2, t0 + 8000 + i * 200, 'sell', 'S' + i, 43 - (i + 1) * 0.7, 1_000_000, 0.7);
  const crowd = feed2.pairOf(MINT, 150, t0 + 10000);
  assert.ok(crowd.live.netOut30 >= 20 && crowd.live.bigSell30 < 12, JSON.stringify(crowd.live));
  assert.ok(exitDecision(pos, crowd, Number(crowd.priceNative), DEFAULTS, t0 + 10000)?.urgent);
  assert.match(exitDecision({ ...pos, entryLiq: null, lastPrice: null }, crowd, Number(crowd.priceNative), DEFAULTS, t0 + 10000)?.reason || '', /réserve sortie/);
  // à l'entrée : le bot n'achète pas un token qu'on est en train de vider
  const e = engineWith(feed, { discoverSec: 3600 });
  e.lastDiscover = Date.now(); e.running = true;
  e.watch.set(MINT, { src: 'pump.fun live', chain: 'solana', firstSeen: Date.now(), nextCheck: 0 });
  try {
    await e.scan();
    const r = e.radar.find(x => x.mint === MINT);
    assert.ok(r?.fails.some(f => /on vide la réserve/.test(f)), JSON.stringify(r?.fails));
  } finally { e.running = false; e.dispose(); }
});
