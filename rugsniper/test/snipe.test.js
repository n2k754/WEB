// Sniping pump.fun : achat dans les premières secondes sur le flux en direct, pièges de rug refusés, sortie rapide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
let rugcheckCalls = 0;
globalThis.fetch = async url => {
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  if (/rugcheck|tokens\/v2\/search/.test(url)) rugcheckCalls++;
  return reply([]);   // DexScreener et Jupiter ne connaissent pas encore un token de quelques secondes
};
const { PumpFeed } = await import('../src/pumpfeed.js');
const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { snipeCheck, snipePlan } = await import('../src/snipe.js');
const { exitDecision } = await import('../src/risk.js');

const TOTAL = 1_073_000_000;
let n = 0;
const mkToken = (feed, t, { dev = 'Dev', devTokens = 30_000_000, mint = `Snipe${++n}`.padEnd(40, 'x') + 'pump' } = {}) => {
  feed.handle({ txType: 'create', mint, name: 'Chat', symbol: 'CHAT' + n, traderPublicKey: dev, initialBuy: devTokens, solAmount: 1, vSolInBondingCurve: 31, vTokensInBondingCurve: TOTAL * 30 / 31, marketCapSol: 29, bondingCurveKey: 'Curve' + n }, t);
  let v = 31;
  return {
    mint,
    trade: (tt, type, who, sol = 0.3, tokens = 8_000_000) => {
      v += type === 'buy' ? sol : -sol;
      feed.handle({ txType: type, mint, traderPublicKey: who, solAmount: sol, tokenAmount: tokens, vSolInBondingCurve: v, vTokensInBondingCurve: TOTAL * 30 / v, marketCapSol: v, pool: 'pump' }, tt);
    },
  };
};
// lancement sain : 12 acheteurs différents sur 40 s, qui accélèrent, quelques petites ventes
const healthy = (feed, t0) => {
  const k = mkToken(feed, t0);
  for (let i = 0; i < 12; i++) k.trade(t0 + 5_000 + i * 3_000 - (i > 8 ? 1500 : 0), 'buy', 'B' + i, 0.25 + i * 0.03);
  k.trade(t0 + 30_000, 'sell', 'S1', 0.2);
  return k;
};
const engineWith = (feed, extra = {}) => {
  store.clear();
  feed.status.state = 'connecté';
  const e = new Engine({ settings: { ...DEFAULTS, mode: 'paper', useRugcheck: true, useGecko: false, useTA: false, ...extra }, hooks: { pump: feed, extraTokens: () => feed.extraTokens() } });
  e.solLast = 150;
  return e;
};
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10)); return cond(); };

test('sniping : un lancement sain passe, avec une note et un plan de sortie rapide', () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 45_000;
  const k = healthy(feed, t0);
  const pair = feed.pairOf(k.mint, 150);
  const S = pair.live.snipe;
  assert.equal(S.buyers60, 12);
  assert.equal(S.bundleWallets, 0);
  assert.ok(Math.abs(S.devPct - 3) < 1e-9, `créateur ${S.devPct}%`);
  const m = snipeCheck(pair, DEFAULTS);
  assert.equal(m.pass, true, m.fails.join(' ; '));
  assert.equal(m.kind, 'snipe');
  const plan = snipePlan(DEFAULTS);
  assert.equal(plan.snipe, true);
  assert.equal(plan.targetX, 2);
  assert.equal(plan.tp2Pct, 100, 'tout vendu à ×2');
});

test('sortie snipe : tout vendu à ×2, sauf exceptions', async () => {
  const pos = (extra = {}) => ({ entryPrice: 1, peakPrice: 1, openedAt: Date.now(), plan: snipePlan(DEFAULTS), ...extra });
  const L = (snipe = {}) => ({ curvePct: 30, bigSell30: 0, netOut30: 0, snipe: { accel: 1, sellPct: 20, lastBuySec: 2, ...snipe } });
  const ex = (p, price, live = L()) => { p.peakPrice = Math.max(p.peakPrice, price); return exitDecision(p, { live, liquidity: {}, txns: { m5: { buys: 50, sells: 10 } } }, price, { ...DEFAULTS, sellAtX: '' }); };
  // ×2 : tout vendu
  let d = ex(pos(), 2.05);
  assert.equal(d.pct, 100); assert.match(d.reason, /×2\.05 atteint : tout vendu/);
  // +60 % : on garde (la cible n'est pas atteinte, rien d'anormal)
  assert.equal(ex(pos(), 1.6), null);
  // exception « ça monte encore fort » à la cible : 80 % vendus, 20 % gardés
  const p = pos();
  d = ex(p, 2.1, L({ accel: 2.5, sellPct: 10, lastBuySec: 1 }));
  assert.equal(d.pct, 80); assert.equal(d.tp1, true); assert.match(d.reason, /20% gardés/);
  p.tp1Done = true;
  assert.equal(ex(p, 2.6), null, 'le reste continue de monter');
  d = ex(p, 2.1);                                    // −19 % depuis le plus haut (2,6)
  assert.equal(d.pct, 100); assert.match(d.reason, /reste vendu/);
  // exception « danger » : stop, plus d'acheteurs, durée max
  assert.match(ex(pos(), 0.79).reason, /stop/);
  assert.match(ex(pos(), 1.1, L({ lastBuySec: 25 })).reason, /plus d'acheteurs/);
  assert.match(ex(pos({ openedAt: Date.now() - 9 * 60_000 }), 1.2).reason, /durée max/);
  // exception « gain qui fond » : monté à +80 %, retombé à +40 % → vendu avant que ça disparaisse
  const g = pos(); ex(g, 1.8);
  assert.match(ex(g, 1.4).reason, /gains protégés/);
  // les alarmes de rug passent avant tout
  assert.match(ex(pos(), 1.5, { ...L(), bigSell30: 30 }).reason, /ANTI-RUG/);
});

test('sniping : les pièges de rug sont refusés avant l’achat', () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 45_000;
  // 1. bundle : 5 portefeuilles achètent dans la seconde qui suit la création
  const b = healthy(feed, t0);
  for (let i = 0; i < 5; i++) b.trade(t0 + 300 + i * 100, 'buy', 'Bundle' + i, 1);
  assert.ok(snipeCheck(feed.pairOf(b.mint, 150), DEFAULTS).fails.some(f => /achats groupés/.test(f)));
  // 2. le créateur garde 25 % de l'offre
  const d = mkToken(feed, t0, { devTokens: 250_000_000 });
  for (let i = 0; i < 12; i++) d.trade(t0 + 5_000 + i * 3_000, 'buy', 'B' + i, 0.3);
  assert.ok(snipeCheck(feed.pairOf(d.mint, 150), DEFAULTS).fails.some(f => /créateur détient 25/.test(f)));
  // 3. un seul gros portefeuille fait le marché
  const w = mkToken(feed, t0);
  for (let i = 0; i < 10; i++) w.trade(t0 + 5_000 + i * 3_000, 'buy', 'B' + i, 0.1);
  w.trade(t0 + 36_000, 'buy', 'Whale', 4);
  assert.ok(snipeCheck(feed.pairOf(w.mint, 150), DEFAULTS).fails.some(f => /plus gros acheteur/.test(f)));
  // 4. les ventes suivent déjà les achats
  const s = healthy(feed, t0);
  for (let i = 0; i < 6; i++) s.trade(t0 + 38_000 + i * 500, 'sell', 'S' + i, 0.4);
  assert.ok(snipeCheck(feed.pairOf(s.mint, 150), DEFAULTS).fails.some(f => /ventes \d+% des achats/.test(f)));
});

test('moteur : snipe acheté dès la rafale, sans attendre RugCheck, puis vendu quand plus personne n’achète', async () => {
  const feed = new PumpFeed({});
  const t0 = Date.now() - 45_000;
  const k = healthy(feed, t0);
  const e = engineWith(feed, { discoverSec: 3600, confirmScans: 2 });
  e.lastDiscover = Date.now();
  e.running = true;
  rugcheckCalls = 0;
  try {
    await e.scan();
    assert.ok(await until(() => e.positions.some(p => p.mint === k.mint)), `acheté : ${JSON.stringify(e.radar.find(r => r.mint === k.mint)?.fails)} ${e.decisions[0]?.why || ''}`);
    const pos = e.positions.find(p => p.mint === k.mint);
    assert.equal(pos.hunt, 'snipe');
    assert.equal(pos.plan.snipe, true);
    assert.equal(rugcheckCalls, 0, 'aucune attente RugCheck/Jupiter pour un snipe');
    assert.match(e.decisions.find(d => d.mint === k.mint)?.checks.find(c => c.k === 'Anti-rug')?.txt || '', /mint et freeze verrouillés/);
    // plus aucun achat depuis 25 s : sortie (sans attendre le stop)
    const pair = feed.pairOf(k.mint, 150);
    const dead = { ...pair, live: { ...pair.live, snipe: { ...pair.live.snipe, lastBuySec: 25 } } };
    const d = exitDecision(pos, dead, pos.entryPrice * 1.05, e.s);
    assert.match(d?.reason || '', /plus d'acheteurs/);
  } finally { e.running = false; e.dispose(); }
});

test('sniping désactivable : le token passe alors par l’analyse classique', () => {
  const feed = new PumpFeed({});
  const k = healthy(feed, Date.now() - 45_000);
  const e = engineWith(feed, { snipeOn: false });
  const pair = feed.pairOf(k.mint, 150);
  return import('../src/snipe.js').then(({ inSnipeWindow }) => {
    assert.equal(inSnipeWindow(pair, e.s), false);
    assert.equal(inSnipeWindow(pair, DEFAULTS), true);
    assert.equal(inSnipeWindow({ ...pair, live: { ...pair.live, snipe: { ...pair.live.snipe, ageSec: 400 } } }, DEFAULTS), false, 'trop vieux : analyse classique');
    e.dispose();
  });
});

test('100 % sniping (par défaut) : pas de découverte DexScreener ni de tendances, rien d’acheté hors des premières minutes', async () => {
  const feed = new PumpFeed({});
  const old = mkToken(feed, Date.now() - 400_000);               // 6 min 40 : hors fenêtre de sniping
  for (let i = 0; i < 15; i++) old.trade(Date.now() - 30_000 + i * 1000, 'buy', 'B' + i, 0.4);
  const e = engineWith(feed);
  assert.equal(e.s.snipeOnly, true);
  const calls = [];
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, o) => { calls.push(String(url)); return f0(url, o); };
  e.running = true;
  try {
    await e.scan();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(calls.filter(u => /token-profiles|token-boosts|geckoterminal/.test(u)).length, 0, 'aucune découverte hors pump.fun');
    assert.equal(e.radar.some(r => r.mint === old.mint), false, 'token trop vieux : pas analysé pour un achat');
    assert.equal(e.positions.length, 0);
  } finally { globalThis.fetch = f0; e.running = false; e.dispose(); }
});
