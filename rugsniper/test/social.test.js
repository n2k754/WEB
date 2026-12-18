// Infos X et pump.fun (achat et revente), et plus de sniping : un token de quelques secondes n'est jamais acheté.
// pump.fun, IPFS et X sont simulés (aucun appel réseau réel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = (x, status = 200) => ({ ok: status < 400, status, json: async () => x, text: async () => JSON.stringify(x) });
const CID = 'Qm' + 'a'.repeat(44);
const META = { name: 'Chat', symbol: 'CHAT', description: 'Le chat le plus rapide de Solana, communauté active', twitter: 'https://x.com/chatsol', telegram: 'https://t.me/chatsol', website: 'https://chat.example' };
const NOW_S = () => Math.floor(Date.now() / 1000);
let creatorCoins = [], xCalls = 0, ipfsDown = false;
globalThis.fetch = async (url, o = {}) => {
  url = String(url);
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  if (url.startsWith('https://ipfs.io/')) return reply({}, 504);                       // passerelle en panne : une autre répond
  if (url.includes('/ipfs/')) return ipfsDown ? reply({}, 504) : reply(META);
  if (url.includes('/coins/user-created-coins/')) return reply(creatorCoins);
  if (url.includes('frontend-api-v3.pump.fun/coins/')) return reply({ reply_count: 7, twitter: META.twitter });
  if (url.includes('api.x.com/2/tweets/counts/recent')) {
    xCalls++;
    assert.match(o.headers?.authorization || '', /^Bearer TESTKEY/);
    const now = Date.now(), m = 60_000;
    const rows = [];
    for (let i = 14; i >= 0; i--) rows.push({ start: new Date(now - (i + 1) * m).toISOString(), end: new Date(now - i * m).toISOString(), tweet_count: i < 5 ? 1 : i < 10 ? 4 : 0 });
    return reply({ data: rows, meta: { total_tweet_count: rows.reduce((a, r) => a + r.tweet_count, 0) } });
  }
  return reply([]);
};
const { PumpFeed } = await import('../src/pumpfeed.js');
const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { exitDecision } = await import('../src/risk.js');
const { Socials, ipfsCid, xLink, socialAdjust } = await import('../src/socials.js');

const TOTAL = 1_073_000_000;
let n = 0;
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10)); return cond(); };
const launch = (feed, t0, { dev = 'DevL' + n, devTokens = 30_000_000, buyers = 3, mint = `Launch${++n}`.padEnd(40, 'x') + 'pump' } = {}) => {
  feed.handle({ txType: 'create', mint, name: 'Chat', symbol: 'CHAT' + n, uri: `https://cf-ipfs.com/ipfs/${CID}`, traderPublicKey: dev, initialBuy: devTokens, solAmount: 1, vSolInBondingCurve: 31, vTokensInBondingCurve: TOTAL * 30 / 31, marketCapSol: 29, bondingCurveKey: 'CurveL' + n }, t0);
  let v = 31;
  const trade = (tt, type, who, sol = 0.2) => { v += type === 'buy' ? sol : -sol; feed.handle({ txType: type, mint, traderPublicKey: who, solAmount: sol, tokenAmount: 6_000_000, vSolInBondingCurve: v, vTokensInBondingCurve: TOTAL * 30 / v, marketCapSol: v, pool: 'pump' }, tt); };
  for (let i = 0; i < buyers; i++) trade(t0 + 2_500 + i * 400, 'buy', `L${n}B${i}`, 0.2);
  return { mint, dev, trade };
};
const okMeta = (x = {}) => ({ meta: { state: 'ok', twitter: META.twitter, telegram: META.telegram, website: null, description: META.description, ...x }, creator: { state: 'ok', coins24h: 0, total: 2, graduated: 1 }, x: null, replies: null });

test('infos pump.fun : passerelles IPFS en parallèle, liens X/Telegram, créateur en série, posts X', async () => {
  assert.equal(ipfsCid(`https://cf-ipfs.com/ipfs/${CID}`), CID);
  assert.equal(xLink('twitter.com/abc'), 'https://twitter.com/abc');
  assert.equal(xLink('https://evil.com/x.com'), null);
  const so = new Socials({ xToken: () => 'TESTKEY', settings: () => DEFAULTS });
  creatorCoins = [1, 2, 3, 4].map(i => ({ mint: 'Old' + i, created_timestamp: (NOW_S() - 3600 * i) * 1000, complete: i === 4 }));
  await Promise.all(so.request('MintA', { uri: `https://ipfs.io/ipfs/${CID}`, dev: 'DevA' }));
  const s1 = so.snap('MintA', { dev: 'DevA' });
  assert.equal(s1.meta.state, 'ok', 'ipfs.io en panne, une autre passerelle a répondu');
  assert.equal(s1.meta.twitter, META.twitter);
  assert.equal(s1.meta.telegram, META.telegram);
  assert.equal(s1.creator.coins24h, 4);
  assert.equal(s1.creator.graduated, 1);
  // X : posts qui citent l'adresse (5 dernières min vs 5 d'avant)
  xCalls = 0;
  await so.loadX('MintA');
  const x = so.snap('MintA').x;
  assert.equal(x.n5, 5); assert.equal(x.prev5, 20);
  await so.loadX('MintA');
  assert.equal(xCalls, 1, 'pas de nouvel appel avant 60 s (chaque appel coûte)');
  // plafond d'appels par heure
  const cheap = new Socials({ xToken: () => 'TESTKEY', settings: () => ({ ...DEFAULTS, xMaxPerHour: 2 }) });
  for (const m of ['A', 'B', 'C', 'D']) await cheap.loadX('Mint' + m);
  assert.equal(cheap.xCalls.length, 2);
  assert.match(cheap.status.x, /plafond/);
  // sans clé : rien n'est appelé
  const none = new Socials({ settings: () => DEFAULTS });
  assert.equal(await none.loadX('MintA'), null);
  assert.equal(none.status.x, 'pas de clé');
});

test('infos pump.fun dans la décision : créateur en série refusé, bonus pour X / Telegram / buzz, neutre sans infos', () => {
  const m = () => ({ pass: true, score: 70, reasons: [], fails: [] });
  let r = socialAdjust(m(), okMeta(), DEFAULTS);
  assert.equal(r.pass, true);
  assert.ok(r.score > 70 && r.score <= 80, `bonus ${r.score}`);
  assert.ok(r.reasons.some(x => /pump\.fun : X \+ Telegram/.test(x)));
  r = socialAdjust(m(), { ...okMeta(), creator: { state: 'ok', coins24h: 5, graduated: 0 } }, DEFAULTS);
  assert.equal(r.pass, false);
  assert.match(r.fails[0], /créateur en série : 5/);
  r = socialAdjust(m(), { ...okMeta(), x: { n5: 6, prev5: 2, n15: 9 } }, DEFAULTS);
  assert.ok(r.reasons.some(x => /X : 6 posts/.test(x)));
  r = socialAdjust(m(), { meta: { state: 'err' }, creator: { state: 'err' }, x: null, replies: null }, DEFAULTS);
  assert.deepEqual([r.pass, r.score], [true, 70], 'API injoignable : ni refus ni bonus');
});

test('plus de sniping : un token de 45 s très actif n’est pas acheté (3 min d’historique minimum)', async () => {
  store.clear();
  const feed = new PumpFeed({});
  feed.status.state = 'connecté';
  const e = new Engine({ settings: { ...DEFAULTS, mode: 'paper', useGecko: false, useTA: false, discoverSec: 3600, confirmScans: 0 }, hooks: { pump: feed, extraTokens: () => feed.extraTokens() } });
  assert.equal(e.s.ageMinMin, 3);
  e.solLast = 150;
  e.lastDiscover = Date.now();
  e.running = true;
  try {
    const t0 = Date.now() - 45_000;
    const k = launch(feed, t0, { buyers: 0 });
    for (let i = 0; i < 40; i++) k.trade(t0 + 5_000 + i * 900, 'buy', 'W' + i, 0.5);
    await e.scan();
    await new Promise(r => setTimeout(r, 100));
    assert.equal(e.positions.length, 0);
    const r = e.radar.find(x => x.mint === k.mint);
    assert.ok(r?.fails.some(f => /^âge/.test(f)), JSON.stringify(r?.fails));
  } finally { e.running = false; e.dispose(); }
});

test('revente : bénéfice encaissé quand X parle beaucoup moins du token (et jamais à perte pour ça)', () => {
  const plan = { ok: true, stopPct: 15, tp1Pct: 40, tp2Pct: 120, trailActPct: 30, trailPct: 15, maxHoldMin: 60, maxChasePct: 10 };
  const pos = () => ({ entryPrice: 1, peakPrice: 1, openedAt: Date.now(), plan, tp1Done: false });
  const L = social => ({ curvePct: 30, bigSell30: 0, netOut30: 0, social });
  const ex = (p, price, live) => { p.peakPrice = Math.max(p.peakPrice, price); return exitDecision(p, { live, liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } }, price, DEFAULTS); };
  assert.match(ex(pos(), 1.15, L({ x: { n5: 2, prev5: 12, n15: 20 } }))?.reason || '', /X en parle moins/);
  assert.equal(ex(pos(), 1.15, L({ x: { n5: 10, prev5: 12, n15: 30 } })), null, 'buzz stable : on garde');
  assert.equal(ex(pos(), 0.95, L({ x: { n5: 0, prev5: 12, n15: 12 } })), null, 'en perte : le buzz seul ne fait pas vendre');
  assert.equal(exitDecision(pos(), { live: L({ x: { n5: 2, prev5: 12 } }), liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } }, 1.15, { ...DEFAULTS, xOn: false }), null, 'X désactivé');
});
