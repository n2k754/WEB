// Le moteur avec l'analyse technique : elle confirme plus vite, bloque les erreurs (vetos) et ne bloque jamais le bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
let candles = 'up';      // 'up' | 'dump' | 'down' (HTTP 500)
let geckoCalls = 0;
let id = 0;                // nouveau token à chaque test (les caches de dex.js sont partagés)
const TOKEN = () => `TOKEN${id}`;
const closes = () => {
  const out = [0.0001];
  for (let i = 1; i < 30; i++) out.push(out[i - 1] * (i % 4 === 3 ? 0.98 : 1.025));
  if (candles === 'dump') out.push(out.at(-1) * 0.7);
  return out;
};
const ohlcv = () => {
  const c = closes(), now = Math.floor(Date.now() / 60000) * 60;
  return { data: { attributes: { ohlcv_list: c.map((x, i) => [now - (c.length - 1 - i) * 60, i ? c[i - 1] : x, Math.max(x, i ? c[i - 1] : x) * 1.005, Math.min(x, i ? c[i - 1] : x) * 0.995, x, i >= c.length - 3 ? 3000 : 1000]).reverse() } } };
};
const pair = () => ({
  chainId: 'solana', dexId: 'pumpswap', pairAddress: `POOL${id}`, url: `https://dexscreener.com/solana/pool${id}`,
  baseToken: { address: TOKEN(), symbol: 'TK', name: 'Token' }, quoteToken: { address: SOL, symbol: 'SOL' },
  priceNative: String(closes().at(-1) / 150), priceUsd: String(closes().at(-1)), pairCreatedAt: Date.now() - 4 * 60000, marketCap: 30_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } }, priceChange: { m5: 25, h1: 25 }, info: { socials: [{ type: 'twitter' }] },
});
globalThis.fetch = async url => {
  if (url.includes('geckoterminal')) {
    geckoCalls++;
    if (candles === 'down') return { ok: false, status: 500, json: async () => ({}) };
    return reply(ohlcv());
  }
  if (url.includes('token-profiles/latest')) return reply([{ chainId: 'solana', tokenAddress: TOKEN() }]);
  if (url.includes('/tokens/v2/search')) return reply([{ id: TOKEN(), decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 10 } }]);
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  if (url.includes('/tokens/v1/solana/')) return reply(url.includes(TOKEN()) ? [pair()] : []);
  return reply([]);
};

const { Engine } = await import('../src/engine.js');
const { configureRate } = await import('../src/dex.js');
configureRate({ geckoGapMs: 0 });
const { DEFAULTS, CHAINS } = await import('../src/config.js');
const onlySolana = Object.fromEntries(CHAINS.filter(c => c.id !== 'solana').map(c => [`chain_${c.id}`, false]));
const settings = extra => ({ ...DEFAULTS, snipeOnly: false, ...onlySolana, useRugcheck: false, useGecko: false, maxEntriesPerScan: 10, ...extra });
const tick = () => new Promise(r => setTimeout(r, 30));
async function run(e, scans) {
  for (let i = 0; i < scans; i++) {
    for (const w of e.watch.values()) { w.nextCheck = 0; for (const h of w.hist || []) h.t -= 3000; } // le temps passe entre deux passages
    // Pas de découverte (ses réponses sont en cache entre les tests) : le token du test est suivi directement.
    e.lastDiscover = Date.now();
    if (i === 0 && !e.watch.has(TOKEN())) e.watch.set(TOKEN(), { src: 'test', chain: 'solana', firstSeen: Date.now(), nextCheck: 0 });
    await e.scan();
    for (let j = 0; j < 50 && e.analyzing.size; j++) await tick();
    await tick();
  }
}

test('note technique positive : confirmation sans attendre 3 observations, contrôles tracés', async () => {
  store.clear(); id++; candles = 'up';
  const e = new Engine({ settings: settings({ confirmScans: 3 }) });
  e.running = true;
  await run(e, 1);
  assert.equal(e.positions.length, 0, 'premier passage : une seule observation');
  await run(e, 1);
  assert.equal(e.positions.length, 1, `achat au 2e passage au lieu du 3e (stages : ${e.radar.map(r => r.stage)})`);
  assert.match(e.decisions[0].checks.find(c => c.k === 'Timing').txt, /analyse technique/);
  const d = e.decisions[0];
  assert.equal(d.verdict, 'achat');
  const tech = d.checks.find(c => c.k === 'Technique');
  assert.equal(tech.ok, true); assert.match(tech.txt, /Achat/);
  for (const k of ['Marché', 'Qualité', 'Timing', 'Anti-rug', 'Mise']) assert.ok(d.checks.some(c => c.k === k && c.ok), k);
  e.running = false; e.dispose();
});

test('veto technique (dump en cours) : aucun achat', async () => {
  store.clear(); id++; candles = 'dump';
  const e = new Engine({ settings: settings({ confirmScans: 2 }) });
  e.running = true;
  await run(e, 3);
  assert.equal(e.positions.length, 0);
  const r = e.radar.find(x => x.stage === 'technique ✗');
  assert.ok(r, `stages : ${e.radar.map(x => x.stage)}`);
  assert.ok(r.fails.some(f => /dump/.test(f)));
  e.running = false; e.dispose();
});

test('GeckoTerminal en panne : le bot ne reste pas bloqué, il décide avec ses autres contrôles', async () => {
  store.clear(); id++; candles = 'down'; geckoCalls = 0;
  const e = new Engine({ settings: settings({ confirmScans: 2, taWaitSec: 0.05 }) });
  e.running = true;
  await run(e, 3);
  assert.ok(geckoCalls >= 1);
  assert.equal(e.positions.length, 1, `stages : ${e.radar.map(x => x.stage)}`);
  const tech = e.decisions[0].checks.find(c => c.k === 'Technique');
  assert.equal(tech.ok, null);
  assert.match(tech.txt, /indisponible|lente/);
  e.running = false; e.dispose();
});

test('note technique pas encore reçue : le bot l’attend quelques secondes au lieu d’acheter à l’aveugle', async () => {
  store.clear(); id++; candles = 'up';
  const e = new Engine({ settings: settings({ confirmScans: 1 }) });
  e.taFor = () => ({ pending: true });
  e.running = true;
  await run(e, 2);
  assert.equal(e.positions.length, 0);
  assert.equal(e.radar[0].stage, 'analyse technique…');
  e.running = false; e.dispose();
});

test('désactivée : aucun appel GeckoTerminal pour l’analyse technique', async () => {
  store.clear(); id++; candles = 'up'; geckoCalls = 0;
  const e = new Engine({ settings: settings({ confirmScans: 0, useTA: false }) });
  e.running = true;
  await run(e, 1);
  assert.equal(geckoCalls, 0);
  assert.equal(e.positions.length, 1, `stages : ${e.radar.map(x => [x.stage, x.fails])}`);
  e.running = false; e.dispose();
});
