import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

// Prix « live » que DexScreener renvoie au moment de l'achat, par token.
const live = {};
const basePair = mint => ({
  dexId: 'pumpswap', pairAddress: 'PA_' + mint, baseToken: { address: mint, symbol: mint },
  quoteToken: { address: 'So11111111111111111111111111111111111111112' },
  priceNative: String(live[mint]), pairCreatedAt: Date.now() - 3 * 60000, marketCap: 30_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } },
  priceChange: { m5: 25, h1: 25 }, info: { socials: [{ type: 'twitter' }] },
});
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
globalThis.fetch = async url => {
  if (url.includes('/tokens/v2/search')) {
    const mint = decodeURIComponent(url.split('query=')[1]);
    return reply([{ id: mint, decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 12 } }]);
  }
  if (url.includes('/tokens/v1/solana/')) {
    const mints = url.split('/solana/')[1].split(',');
    return reply(mints.filter(m => live[m]).map(basePair));
  }
  return reply([]);
};

const { Engine } = await import('../src/engine.js');
const { DEFAULTS } = await import('../src/config.js');
const { marketCheck } = await import('../src/risk.js');

const mkEngine = o => (store.clear(), new Engine({ settings: { ...DEFAULTS, useRugcheck: false, ...o } }));
const candidate = mint => { const pair = basePair(mint); return { mint, pair, m: marketCheck(pair, DEFAULTS) }; };

test('snipe : le bot achète au prix du moment et fixe cible/stop selon le gain possible', async () => {
  live.AAA = 0.000001;
  const e = mkEngine();
  const c = candidate('AAA');
  live.AAA = 0.00000104; // +4 % pendant les vérifications : accepté
  await e.tryEnter(c, 150);
  const pos = e.positions.find(p => p.mint === 'AAA');
  assert.ok(pos, 'position ouverte');
  assert.ok(pos.plan && pos.plan.tp2Pct > pos.plan.stopPct * 2, JSON.stringify(pos.plan));
  assert.ok(pos.entryPrice > 0.00000104 * 0.99, 'acheté au prix actualisé, pas à l’ancien');
  e.dispose();
});

test('snipe : prix déjà parti pendant l’analyse → pas d’achat, on attend un repli', async () => {
  live.BBB = 0.000001;
  const e = mkEngine();
  const c = candidate('BBB');
  live.BBB = 0.00000135; // +35 % : le bot refuse de courir après
  await e.tryEnter(c, 150);
  assert.equal(e.positions.length, 0);
  assert.equal(e.radar.find(r => r.mint === 'BBB').stage, 'prix déjà parti');
  e.dispose();
});

test('snipe : token qui chute pendant l’analyse → pas d’achat', async () => {
  live.CCC = 0.000001;
  const e = mkEngine();
  const c = candidate('CCC');
  live.CCC = 0.00000085; // -15 %
  await e.tryEnter(c, 150);
  assert.equal(e.positions.length, 0);
  assert.equal(e.radar.find(r => r.mint === 'CCC').stage, 'chute en cours');
  e.dispose();
});

test('« le bot décide » désactivé : achat classique sans plan, sorties fixes', async () => {
  live.DDD = 0.000001;
  const e = mkEngine({ autoPrice: false });
  await e.tryEnter(candidate('DDD'), 150);
  const pos = e.positions[0];
  assert.ok(pos && pos.plan === null);
  e.dispose();
});
