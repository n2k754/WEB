// Sniping au lancement sur les infos X et pump.fun, et revente dès que le bénéfice est menacé.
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
const { launchCheck, snipePlan, inLaunchWindow } = await import('../src/snipe.js');
const { exitDecision } = await import('../src/risk.js');
const { Socials, ipfsCid, xLink } = await import('../src/socials.js');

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
const withSoc = (pair, social) => ({ ...pair, live: { ...pair.live, social } });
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

test('sniping au lancement : achat décidé sur les infos du créateur et de pump.fun, pièges refusés', () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 4_000;
  const k = launch(feed, t0);
  const pair = feed.pairOf(k.mint, 150);
  assert.equal(inLaunchWindow(pair, DEFAULTS), true);
  let m = launchCheck(withSoc(pair, okMeta()), DEFAULTS);
  assert.equal(m.pass, true, m.fails.join(' ; '));
  assert.equal(m.kind, 'launch');
  assert.ok(m.score >= 60, `note ${m.score}`);
  // pas de compte X → refusé (réglable)
  m = launchCheck(withSoc(pair, okMeta({ twitter: null })), DEFAULTS);
  assert.ok(m.fails.includes('aucun compte X sur pump.fun'));
  assert.equal(launchCheck(withSoc(pair, okMeta({ twitter: null })), { ...DEFAULTS, snipeLaunchNeedX: false }).fails.includes('aucun compte X sur pump.fun'), false);
  // infos pas encore lues → on attend
  assert.ok(launchCheck(withSoc(pair, { meta: { state: 'pending' } }), DEFAULTS).fails.some(f => /en cours de lecture/.test(f)));
  // créateur en série (API pump.fun)
  assert.ok(launchCheck(withSoc(pair, { ...okMeta(), creator: { state: 'ok', coins24h: 6, graduated: 0 } }), DEFAULTS).fails.some(f => /créateur en série : 6/.test(f)));
  // API pump.fun injoignable : neutre (pas de refus)
  assert.equal(launchCheck(withSoc(pair, { ...okMeta(), creator: { state: 'err' } }), DEFAULTS).pass, true);
  // le créateur garde 20 % de l'offre
  const big = launch(feed, t0, { devTokens: 200_000_000 });
  assert.ok(launchCheck(withSoc(feed.pairOf(big.mint, 150), okMeta()), DEFAULTS).fails.some(f => /créateur détient 20/.test(f)));
  // bundle : 5 portefeuilles dans la seconde qui suit la création
  const b = launch(feed, t0);
  for (let i = 0; i < 5; i++) b.trade(t0 + 200 + i * 100, 'buy', 'Bdl' + i, 1);
  assert.ok(launchCheck(withSoc(feed.pairOf(b.mint, 150), okMeta()), DEFAULTS).fails.some(f => /achats groupés/.test(f)));
  // aucun acheteur réel
  const lone = launch(feed, t0, { buyers: 0 });
  assert.ok(launchCheck(withSoc(feed.pairOf(lone.mint, 150), okMeta()), DEFAULTS).fails.some(f => /acheteur\(s\) au lancement/.test(f)));
});

test('moteur : token acheté dès son lancement grâce à ses infos pump.fun (sans attendre la foule)', async () => {
  store.clear();
  creatorCoins = [];
  const feed = new PumpFeed({});
  feed.status.state = 'connecté';
  const e = new Engine({ settings: { ...DEFAULTS, mode: 'paper', useGecko: false, useTA: false, discoverSec: 3600 }, hooks: { pump: feed, extraTokens: () => feed.extraTokens() } });
  e.solLast = 150;
  e.lastDiscover = Date.now();
  e.running = true;
  try {
    const k = launch(feed, Date.now() - 4_000);
    assert.ok(e.watch.has(k.mint), 'suivi dès sa création');
    assert.ok(await until(() => e.social.meta.get(k.mint)?.state === 'ok' && e.social.creators.get(k.dev)?.state === 'ok'), 'infos pump.fun lues');
    const S = feed.pairOf(k.mint, 150).live.snipe;
    assert.ok(S.buyers60 < DEFAULTS.snipeMinBuyers, 'pas encore assez de foule pour le sniping classique');
    await e.scan();
    assert.ok(await until(() => e.positions.some(p => p.mint === k.mint)), `acheté : ${JSON.stringify(e.radar.find(r => r.mint === k.mint)?.fails)}`);
    const pos = e.positions.find(p => p.mint === k.mint);
    assert.equal(pos.hunt, 'launch');
    assert.equal(pos.plan.snipe, true);
    const d = e.decisions.find(x => x.mint === k.mint);
    assert.match(d?.checks.find(c => c.k === 'X / pump.fun')?.txt || '', /compte X \+ Telegram \+ site/);
  } finally { e.running = false; e.dispose(); }
});

test('revente : bénéfice verrouillé, encaissé quand l’élan retombe sur pump.fun ou sur X', () => {
  const plan = snipePlan(DEFAULTS);
  const pos = (extra = {}) => ({ entryPrice: 1, peakPrice: 1, openedAt: Date.now(), plan, ...extra });
  const L = (snipe = {}, social = null) => ({ curvePct: 30, bigSell30: 0, netOut30: 0, snipe: { accel: 1, sellPct: 20, sellPct20: 20, lastBuySec: 2, ...snipe }, social });
  const ex = (p, price, live = L()) => { p.peakPrice = Math.max(p.peakPrice, price); return exitDecision(p, { live, liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } }, price, { ...DEFAULTS, sellAtX: '' }); };
  // monté à +30 %, retombé à +5 % : vendu avant de repasser en perte
  const a = pos(); assert.equal(ex(a, 1.3), null);
  assert.match(ex(a, 1.05).reason, /bénéfice verrouillé/);
  // +20 % et plus aucun achat depuis 9 s : bénéfice encaissé
  assert.match(ex(pos(), 1.2, L({ lastBuySec: 9 })).reason, /bénéfice encaissé \+20\.0% : plus d'achat/);
  // +20 % et les ventes dépassent les achats sur 20 s
  assert.match(ex(pos(), 1.2, L({ sellPct20: 140 })).reason, /les ventes dépassent les achats/);
  // +20 % et X en parle beaucoup moins
  assert.match(ex(pos(), 1.2, L({}, { x: { n5: 2, prev5: 12, n15: 20 } })).reason, /X en parle moins/);
  // pas encore assez de bénéfice : on garde (le stop et les autres exceptions restent)
  assert.equal(ex(pos(), 1.08, L({ lastBuySec: 9 })), null);
  // en perte, le buzz X qui retombe ne fait pas vendre (seuls stop / plus d'acheteurs / rug)
  assert.equal(ex(pos(), 0.95, L({}, { x: { n5: 0, prev5: 12, n15: 12 } })), null);
  // ×2 : tout vendu, comme avant
  assert.match(ex(pos(), 2.01).reason, /tout vendu/);
});
