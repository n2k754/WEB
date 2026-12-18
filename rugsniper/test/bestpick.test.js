// Petit capital (25 $ ≈ 0,43 SOL), beaucoup de candidats : le bot achète les meilleurs, avec une mise rentable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
// 12 tokens : de très bon (BEST0) à moyen (TK11) — même structure, élan acheteur décroissant.
const N = 12;
const mk = i => ({
  chainId: 'solana', dexId: 'pumpswap', pairAddress: `PBP${i}`, url: `https://dexscreener.com/solana/pbp${i}`,
  baseToken: { address: `BP${i}`, symbol: i === 0 ? 'BEST' : `TK${i}`, name: `Token ${i}` }, quoteToken: { address: SOL, symbol: 'SOL' },
  priceNative: '0.000001', priceUsd: '0.00015', pairCreatedAt: Date.now() - (3 + i) * 60000, marketCap: 25_000 + i * 6_000,
  liquidity: { usd: 30_000 }, volume: { m5: 20_000 - i * 900 }, txns: { m5: { buys: 150 - i * 8, sells: 40 + i * 3 } },
  priceChange: { m5: 20, h1: 25 }, info: { socials: [{ type: 'twitter' }] },
});
globalThis.fetch = async url => {
  if (url.includes('/tokens/v2/search')) {
    const mint = decodeURIComponent(url.split('query=')[1]);
    return reply([{ id: mint, decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 10 } }]);
  }
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  const m = url.match(/\/tokens\/v1\/solana\/(.+)$/);
  if (m) return reply(m[1].split(',').filter(a => /^BP\d+$/.test(a)).map(a => mk(Number(a.slice(2)))));
  return reply([]);
};

const { Engine } = await import('../src/engine.js');
const { DEFAULTS, CHAINS } = await import('../src/config.js');
const { minStakeSol } = await import('../src/costs.js');
const onlySolana = Object.fromEntries(CHAINS.filter(c => c.id !== 'solana').map(c => [`chain_${c.id}`, false]));

test('25 $ de capital : quelques places, le meilleur token acheté en premier, les moyens écartés, mises rentables', async () => {
  store.clear();
  const s = { ...DEFAULTS, snipeOnly: false, riskLimits: true, ...onlySolana, paperStartSol: 0.43, useRugcheck: false, useGecko: false, useTA: false, confirmScans: 0, maxEntriesPerScan: 10, brainOn: false, minScore: 40 };
  const e = new Engine({ settings: s });
  // Le bot a déjà vu passer beaucoup de candidats ces dernières minutes (rangs 60 à 89).
  for (let i = 0; i < 30; i++) e.rankBook.add('old' + i, 60 + i, Date.now() - 60_000);
  e.lastDiscover = Date.now();
  for (let i = 0; i < N; i++) e.watch.set(`BP${i}`, { src: 'test', chain: 'solana', firstSeen: Date.now(), nextCheck: 0 });
  e.running = true;
  await e.scan();
  for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));

  const slots = e.maxSlots();
  assert.ok(slots >= 2 && slots <= 5, `places pour 0,43 SOL : ${slots}`);
  assert.ok(e.positions.length >= 1 && e.positions.length <= slots, `positions ${e.positions.length}`);
  assert.ok(e.positions.some(p => p.sym === 'BEST'), `le meilleur est acheté : ${e.positions.map(p => p.sym)}`);
  const skipped = e.radar.filter(r => r.stage === 'pas le meilleur');
  assert.ok(skipped.length >= 1, `les moyens sont écartés : ${e.radar.map(r => r.stage)}`);
  assert.ok(skipped.every(r => /rang \d+ < \d+/.test(r.fails.at(-1))));
  for (const p of e.positions) assert.ok(p.solIn >= Math.floor(minStakeSol(s) * 1000) / 1000, `mise ${p.solIn} rentable`);
  const d = e.decisions.find(x => x.verdict === 'achat');
  assert.ok(d.checks.some(c => c.k === 'Classement' && /barre/.test(c.txt)));
  assert.ok(d.checks.some(c => c.k === 'Mise' && /frais ~/.test(c.txt)));
  // la simulation paie le dépôt du compte de token comme en réel
  assert.ok(e.state.paper.sol < 0.43 - e.positions.reduce((a, p) => a + p.solIn, 0) - 0.002 * e.positions.length);
  e.running = false; e.dispose();
});
