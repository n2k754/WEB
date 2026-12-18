import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
const H = 3600e3;
// Un memecoin établi (10 h) qui repart fort, et un vieux token sans élan
const PAIRS = {
  TRENDY1pump: { age: 10 * H, mcap: 800_000, liq: 150_000, vol5: 60_000, volH1: 200_000, buys: 150, sells: 50, ch5: 6, h1: 20 },
  TRENDY2bonk: { age: 10 * H, mcap: 800_000, liq: 150_000, vol5: 60_000, volH1: 200_000, buys: 150, sells: 50, ch5: 6, h1: 20, dex: 'raydium' }, // pas un token pump.fun
  SLEEPY1pump: { age: 30 * H, mcap: 900_000, liq: 120_000, vol5: 3_000, volH1: 80_000, buys: 12, sells: 15, ch5: -1, h1: -4 },
};
const mkPair = (addr, x) => ({
  chainId: 'solana', dexId: x.dex || 'pumpswap', pairAddress: 'PA_' + addr, url: 'https://dexscreener.com/solana/' + addr,
  baseToken: { address: addr, symbol: addr.slice(0, 6), name: addr }, quoteToken: { address: SOL, symbol: 'SOL' },
  priceNative: '0.00001', priceUsd: '0.0015', pairCreatedAt: Date.now() - x.age, marketCap: x.mcap,
  liquidity: { usd: x.liq }, volume: { m5: x.vol5, h1: x.volH1 }, txns: { m5: { buys: x.buys, sells: x.sells }, h1: { buys: x.buys * 8, sells: x.sells * 8 } },
  priceChange: { m5: x.ch5, h1: x.h1 }, info: { socials: [{ type: 'twitter' }], websites: [{ url: 'x' }] },
});
let gtCalls = 0;
globalThis.fetch = async url => {
  if (url.includes('geckoterminal') && url.includes('trending_pools')) {
    gtCalls++;
    return reply({ data: Object.keys(PAIRS).map(a => ({ relationships: { base_token: { data: { id: 'solana_' + a } } } })) });
  }
  if (url.includes('/tokens/v2/search')) {
    const mint = decodeURIComponent(url.split('query=')[1]);
    return reply([{ id: mint, decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 10 } }]);
  }
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  const m = url.match(/\/tokens\/v1\/solana\/(.+)$/);
  if (m) return reply(m[1].split(',').flatMap(a => (PAIRS[a] ? [mkPair(a, PAIRS[a])] : [])));
  return reply([]);
};

const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { trendCheck, marketCheck } = await import('../src/risk.js');

test('tendances : un memecoin établi qui repart passe, un vieux token sans élan non', () => {
  const now = Date.now();
  const t = trendCheck(mkPair('TRENDY1pump', PAIRS.TRENDY1pump), DEFAULTS, now);
  assert.equal(t.pass, true, t.fails.join());
  assert.ok(t.score >= 80, `score ${t.score}`);
  assert.equal(t.kind, 'trend');
  const z = trendCheck(mkPair('SLEEPY1pump', PAIRS.SLEEPY1pump), DEFAULTS, now);
  assert.equal(z.pass, false);
  assert.ok(z.fails.some(f => /vs l'heure/.test(f)), 'volume qui n’accélère pas');
  // âge illimité par défaut ; limite possible
  const old = { ...PAIRS.TRENDY1pump, age: 400 * 24 * H };
  assert.equal(trendCheck(mkPair('X', old), DEFAULTS, now).pass, true);
  assert.equal(trendCheck(mkPair('X', old), { ...DEFAULTS, trendAgeMaxH: 72 }, now).pass, false);
  // liquidité quasi nulle = faux volume
  assert.equal(trendCheck(mkPair('X', { ...PAIRS.TRENDY1pump, liq: 50_000, mcap: 30_000_000 }), DEFAULTS, now).pass, false);
  // le sniping, lui, refuse ces tokens trop vieux
  assert.equal(marketCheck(mkPair('TRENDY1pump', PAIRS.TRENDY1pump), DEFAULTS, now).pass, false);
});

test('moteur : les tendances sont découvertes en tâche de fond, analysées et achetées', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, snipeOnly: false, useRugcheck: false, useTA: false, confirmScans: 0, brainOn: false } });
  e.running = true;
  try {
    await e.scan();                                   // lance la recherche des tendances (sans l'attendre)
    for (let i = 0; i < 50 && !e.trendFound; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(gtCalls, 1);
    for (const w of e.watch.values()) w.nextCheck = 0;
    e.lastDiscover = Date.now();
    await e.scan();                                   // fusionne et analyse
    for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(e.watch.get('SLEEPY1pump')?.trend, 'suivi comme tendance');
    assert.equal(e.radar.find(x => x.mint === 'TRENDY1pump')?.kind, 'trend');
    const r = e.radar.find(x => x.mint === 'SLEEPY1pump');
    assert.equal(r?.kind, 'trend'); assert.equal(r.stage, 'filtré');
    const pos = e.positions.find(p => p.mint === 'TRENDY1pump');
    assert.ok(pos, `acheté : ${JSON.stringify(e.radar.find(x => x.mint === 'TRENDY1pump')?.fails)} ${e.decisions[0]?.why || ''}`);
    assert.equal(pos.hunt, 'trend');
    assert.equal(pos.sel, true);
    // « pump.fun seulement » (par défaut) : le même memecoin né ailleurs n'est ni suivi ni acheté
    assert.equal(e.watch.has('TRENDY2bonk'), false);
    assert.equal(e.positions.some(p => p.mint === 'TRENDY2bonk'), false);
  } finally { e.running = false; e.dispose(); }
});

test('pump.fun seulement : désactivable, et refus expliqué si un token hors pump.fun arrive quand même', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, snipeOnly: false, pumpOnly: false, useRugcheck: false, useTA: false, confirmScans: 0, brainOn: false } });
  e.running = true;
  try {
    await e.scan();
    for (let i = 0; i < 400 && !e.trendFound; i++) await new Promise(r => setTimeout(r, 20)); // écart minimal entre deux appels GeckoTerminal
    e.lastDiscover = Date.now();
    await e.scan();
    assert.ok(e.watch.has('TRENDY2bonk'), 'suivi quand le réglage est coupé');
    // réglage remis : un token hors pump.fun déjà suivi est refusé avec une raison claire
    for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));
    e.state.positions = e.state.positions.filter(p => p.mint !== 'TRENDY2bonk'); // (achat éventuel du 1er passage oublié)
    e.s.pumpOnly = true;                              // écrit dans les réglages (vue sélective)
    e.watch.set('TRENDY2bonk', { src: 'tendance', chain: 'solana', firstSeen: Date.now(), nextCheck: 0, trend: true, seenAt: Date.now() }); // déjà suivi
    for (const w of e.watch.values()) w.nextCheck = 0;
    e.lastDiscover = Date.now();
    await e.scan();
    const r = e.radar.find(x => x.mint === 'TRENDY2bonk');
    assert.ok(r?.fails.includes('pas un memecoin pump.fun'), JSON.stringify(r?.fails));
  } finally { e.running = false; e.dispose(); for (let i = 0; i < 100 && e.analyzing?.size; i++) await new Promise(r => setTimeout(r, 20)); }
});

test('chasse : sniping désactivable, tendances désactivables', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, snipeOnly: false, huntTrend: false } });
  e.running = true; gtCalls = 0;
  try {
    await e.scan();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(gtCalls, 0);
  } finally { e.running = false; e.dispose(); }
});
