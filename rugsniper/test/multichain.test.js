import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const live = {};     // adresse -> { chain, price }
let honeypot = new Set();
const calls = [];
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
const mkPair = (addr, { chain, price }) => ({
  chainId: chain, dexId: chain === 'solana' ? 'pumpswap' : 'uniswap', pairAddress: 'PA_' + addr,
  baseToken: { address: addr, symbol: 'T' + addr.slice(-3) },
  quoteToken: chain === 'solana' ? { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL' } : { address: '0xweth', symbol: 'WETH' },
  priceNative: String(price), priceUsd: String(price * 150), pairCreatedAt: Date.now() - 3 * 60000, marketCap: 30_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } },
  priceChange: { m5: 25, h1: 25 }, info: { socials: [{ type: 'twitter' }] },
});
globalThis.fetch = async url => {
  calls.push(url);
  if (url.includes('token-profiles/latest')) return reply([
    { chainId: 'base', tokenAddress: '0xAaa111' }, { chainId: 'solana', tokenAddress: 'SoLmint1' }, { chainId: 'tron', tokenAddress: 'TRX1' }]);
  if (url.includes('/tokens/v2/search')) {
    const mint = decodeURIComponent(url.split('query=')[1]);
    return reply([{ id: mint, decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 12 } }]);
  }
  if (url.includes('gopluslabs')) {
    const addr = url.split('contract_addresses=')[1].toLowerCase();
    return reply({ code: 1, result: { [addr]: { is_honeypot: honeypot.has(addr) ? '1' : '0', is_open_source: '1', buy_tax: '0.01', sell_tax: '0.02', is_mintable: '0' } } });
  }
  const m = url.match(/\/tokens\/v1\/([a-z]+)\/(.+)$/);
  if (m) return reply(m[2].split(',').filter(a => live[a]?.chain === m[1]).map(a => mkPair(a, live[a])));
  return reply([]);
};

const { discoverTokens, fetchPairs, rememberChain, configureChains } = await import('../src/dex.js');
const { Engine } = await import('../src/engine.js');
const CFG = await import('../src/config.js');
// ces tests vérifient l'analyse multi-chaînes : toutes les chaînes activées (par défaut, seulement Solana)
const DEFAULTS = { ...CFG.DEFAULTS, riskLimits: true, ...Object.fromEntries(CFG.CHAINS.map(c => [`chain_${c.id}`, true])) };
const { marketCheck } = await import('../src/risk.js');
const { evmVerdict } = await import('../src/evm.js');
const { pnlHistogram, rollingWinRate, maxDrawdownPct } = await import('../src/cockpit.js');

test('découverte : toutes les chaînes actives, chaîne inconnue ignorée', async () => {
  configureChains({ ...DEFAULTS });
  const { tokens } = await discoverTokens({ useGecko: false });
  assert.equal(tokens.get('0xAaa111').chain, 'base');
  assert.equal(tokens.get('SoLmint1').chain, 'solana');
  assert.equal(tokens.has('TRX1'), false);
  configureChains({ ...DEFAULTS, chain_base: false });
  assert.equal((await discoverTokens({ useGecko: false })).tokens.has('0xAaa111'), false, 'chaîne désactivée dans les réglages');
  configureChains({ ...DEFAULTS });
});

test('prix : une requête par chaîne, en parallèle, résultats fusionnés', async () => {
  live['0xBbb222'] = { chain: 'base', price: 0.001 }; live['SoLmint2'] = { chain: 'solana', price: 0.000001 };
  rememberChain('0xBbb222', 'base'); rememberChain('SoLmint2', 'solana');
  calls.length = 0;
  const r = await fetchPairs(['0xBbb222', 'SoLmint2'], { ttlMs: 0 });
  assert.ok(r.has('0xBbb222') && r.has('SoLmint2'));
  assert.ok(calls.some(u => u.includes('/tokens/v1/base/')) && calls.some(u => u.includes('/tokens/v1/solana/')));
});

test('anti-rug EVM : honeypot, taxes élevées, rapport propre', () => {
  assert.ok(evmVerdict({ is_honeypot: '1', is_open_source: '1' }, DEFAULTS).fails.some(f => /honeypot/.test(f)));
  assert.ok(evmVerdict({ is_honeypot: '0', is_open_source: '1', sell_tax: '0.35' }, DEFAULTS).fails.some(f => /taxe vente/.test(f)));
  assert.ok(evmVerdict({ is_open_source: '1' }, DEFAULTS).fails.some(f => /non vérifié/.test(f)), 'champ absent = inconnu, jamais sûr');
  assert.equal(evmVerdict({ is_honeypot: '0', is_open_source: '1', buy_tax: '0.01', sell_tax: '0.01', is_mintable: '0' }, DEFAULTS).fails.length, 0);
});

const mkEngine = o => (store.clear(), new Engine({ settings: { ...DEFAULTS, useRugcheck: false, ...o } }));
const cand = (addr, chain = 'solana') => { const pair = mkPair(addr, live[addr]); rememberChain(addr, chain); return { mint: addr, pair, m: marketCheck(pair, DEFAULTS) }; };

test('plusieurs achats en même temps : jamais plus de positions que le maximum, solde respecté', async () => {
  const addrs = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
  addrs.forEach(a => { live[a] = { chain: 'solana', price: 0.000001 }; });
  const e = mkEngine({ maxPositions: 4 });
  await Promise.all(addrs.map(a => e.tryEnter(cand(a), 150)));
  assert.equal(e.positions.length, 4);
  assert.equal(e.reservedSol, 0);
  assert.equal(e.opening.size, 0);
  e.dispose();
});

test('autre chaîne : achat en simulation après GoPlus OK, refus si honeypot', async () => {
  live['0xGood'] = { chain: 'base', price: 0.001 }; live['0xBad'] = { chain: 'base', price: 0.001 };
  honeypot = new Set(['0xbad']);
  const e = mkEngine();
  await e.tryEnter(cand('0xGood', 'base'), 150);
  await e.tryEnter(cand('0xBad', 'base'), 150);
  assert.equal(e.positions.length, 1);
  assert.equal(e.positions[0].chain, 'base');
  assert.equal(e.radar.find(r => r.mint === '0xBad').stage, 'anti-rug ✗');
  e.dispose();
});

test('cockpit : histogramme, taux de réussite glissant, drawdown', () => {
  const t = [{ solIn: 1, solOut: 0.6, pnlSol: -0.4 }, { solIn: 1, solOut: 1.5, pnlSol: 0.5 }, { solIn: 1, solOut: 2.2, pnlSol: 1.2 }];
  const h = pnlHistogram(t);
  assert.equal(h.reduce((a, x) => a + x, 0), 3);
  assert.deepEqual(rollingWinRate(t), [0, 0.5, 2 / 3]);
  assert.ok(Math.abs(maxDrawdownPct([{ v: 1 }, { v: 2 }, { v: 1.5 }, { v: 3 }]) - 25) < 1e-9);
});
