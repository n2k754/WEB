import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };

const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const tokens = [['0xB1', 'base'], ['0xB2', 'base'], ['0xB3', 'base'], ['0xB4', 'base'], ['SoL1pump', 'solana'], ['SoL2pump', 'solana'], ['0xC1', 'bsc']];
const reply = x => ({ ok: true, status: 200, json: async () => x, text: async () => JSON.stringify(x) });
const mkPair = (addr, chain, i) => ({
  chainId: chain, dexId: chain === 'solana' ? 'pumpswap' : 'uniswap', pairAddress: 'PA_' + addr,
  baseToken: { address: addr, symbol: 'TK' + i, name: 'Tk' + i },
  quoteToken: chain === 'solana' ? { address: SOL, symbol: 'SOL' } : { address: '0xweth', symbol: 'WETH' },
  priceNative: '0.000001', priceUsd: '0.00015', pairCreatedAt: Date.now() - 3 * 60000, marketCap: 30_000,
  liquidity: { usd: 20_000 }, volume: { m5: 12_000 }, txns: { m5: { buys: 80, sells: 40 } },
  priceChange: { m5: 25, h1: 25 }, info: { socials: [{ type: 'twitter' }] },
});
globalThis.fetch = async url => {
  if (url.includes('token-profiles/latest')) return reply(tokens.map(([a, c]) => ({ chainId: c, tokenAddress: a })));
  if (url.includes('/tokens/v2/search')) {
    const mint = decodeURIComponent(url.split('query=')[1]);
    return reply([{ id: mint, decimals: 6, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 10 } }]);
  }
  if (url.includes('gopluslabs')) {
    const a = url.split('contract_addresses=')[1].toLowerCase();
    return reply({ code: 1, result: { [a]: { is_honeypot: '0', is_open_source: '1', buy_tax: '0.01', sell_tax: '0.01', is_mintable: '0' } } });
  }
  if (url.includes(`/tokens/v1/solana/${SOL}`)) return reply([{ baseToken: { address: SOL }, quoteToken: { address: USDC }, priceUsd: '150', liquidity: { usd: 1e9 } }]);
  const m = url.match(/\/tokens\/v1\/([a-z]+)\/(.+)$/);
  if (m) return reply(m[2].split(',').flatMap(a => { const i = tokens.findIndex(([x, c]) => x === a && c === m[1]); return i >= 0 ? [mkPair(a, m[1], i)] : []; }));
  return reply([]);
};

const { Engine } = await import('../src/engine.js');
const CFG = await import('../src/config.js');
// ces tests vérifient l'analyse multi-chaînes : toutes les chaînes activées (par défaut, seulement Solana)
const DEFAULTS = { ...CFG.DEFAULTS, snipeOnly: false, riskLimits: true, ...Object.fromEntries(CFG.CHAINS.map(c => [`chain_${c.id}`, true])) };

test('scan complet : plusieurs blockchains en même temps, plafond par chaîne, mises différentes', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false, useGecko: false, maxPositions: 4, maxPerChainPct: 50, confirmScans: 0, maxEntriesPerScan: 10 } });
  e.running = true;
  await e.scan();
  for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20)); // les entrées partent en parallèle
  const byChain = {};
  for (const p of e.positions) byChain[p.chain] = (byChain[p.chain] || 0) + 1;
  assert.ok(e.positions.length >= 3 && e.positions.length <= 4, `positions ${e.positions.length}`);
  assert.ok(Object.keys(byChain).length >= 2, `plusieurs chaînes : ${JSON.stringify(byChain)}`);
  assert.ok(Math.max(...Object.values(byChain)) <= 2, `plafond par chaîne : ${JSON.stringify(byChain)}`);
  assert.equal(e.reservedSol, 0); assert.equal(e.analyzing.size, 0);
  assert.ok(e.radar.some(r => r.stage === 'cerveau ✗'), 'les candidats refusés par la diversification sont tracés');
  assert.ok(e.lastScan.chains >= 3);
  e.running = false; e.dispose();
});

test('scan complet en trading réel : seules les positions Solana sont tentées', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, mode: 'live', useRugcheck: false, useGecko: false, confirmScans: 0 } });
  e.running = true;
  await e.scan();
  assert.ok([...e.analyzingKeys.values()].every(k => k.chain === 'solana'), 'aucun token EVM analysé en réel');
  for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));
  assert.ok(e.radar.filter(r => r.pair.chainId !== 'solana').every(r => r.stage === 'simulation seulement'));
  e.running = false; e.dispose();
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rescan = async e => { for (const w of e.watch.values()) w.nextCheck = 0; await e.scan(); for (let i = 0; i < 100 && e.analyzing.size; i++) await sleep(20); };

test('confirmation : le bot n’achète pas à la première observation, mais à la deuxième si la dynamique tient', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false, useGecko: false, maxPositions: 8, maxPerChainPct: 100, maxEntriesPerScan: 10 } });
  e.running = true;
  await e.scan();
  assert.equal(e.positions.length, 0, 'aucun achat sur une seule observation');
  assert.ok(e.radar.some(r => r.stage === 'confirmation'));
  await sleep(3100);
  await rescan(e);
  assert.ok(e.positions.length >= 1, 'achat après confirmation');
  assert.ok(e.positions.every(p => Array.isArray(p.feat) && p.feat.length === 3), 'le profil du token est mémorisé');
  e.running = false; e.dispose();
});

test('plafond d’entrées par cycle : seulement les meilleurs sont achetés', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false, useGecko: false, maxPositions: 8, maxPerChainPct: 100, confirmScans: 0, maxEntriesPerScan: 1 } });
  e.running = true;
  await e.scan();
  assert.ok(e.positions.length <= 1, `positions ${e.positions.length}`);
  e.running = false; e.dispose();
});

test('vitesse : la découverte est espacée, l’anti-rug est préparé pendant l’attente de confirmation', async () => {
  store.clear();
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false, useGecko: false, maxPositions: 8, maxPerChainPct: 100, maxEntriesPerScan: 10 } });
  e.running = true;
  await e.scan();
  const d1 = e.lastDiscover;
  assert.ok(e.safetyCache.size > 0, 'anti-rug lancé pendant la confirmation');
  await e.scan();
  assert.equal(e.lastDiscover, d1, 'pas de nouvelle découverte avant discoverSec');
  assert.ok(e.watch.size > 0, 'les tokens suivis restent analysés');
  e.running = false; e.dispose();
});

test('garde-fou : BLOCK → aucun achat et alerte envoyée, PASS → achats repris', async () => {
  store.clear();
  const alerts = [];
  const e = new Engine({ settings: { ...DEFAULTS, useRugcheck: false, useGecko: false, maxPositions: 8, maxPerChainPct: 100, confirmScans: 0, maxEntriesPerScan: 10, maxTradesPerDay: 1 }, onAlert: (k, t) => alerts.push(k) });
  e.state.trades.unshift({ mode: 'paper', pnlSol: 0.01, solIn: 0.03, closedAt: Date.now() });
  e.running = true;
  await e.scan();
  assert.equal(e.positions.length, 0);
  assert.equal(e.gate.pass, false);
  assert.deepEqual(alerts, ['block']);
  assert.ok(e.radar.some(r => r.stage === 'garde-fou ⛔'));
  e.s.maxTradesPerDay = 40;
  for (const w of e.watch.values()) w.nextCheck = 0;
  await e.scan();
  for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));
  assert.ok(e.positions.length >= 1);
  assert.deepEqual(alerts, ['block', 'resume']);
  e.running = false; e.dispose();
});

test('garde-fous désactivés (par défaut) : pas de limite de trades/jour ni de perte du jour, plafond de positions respecté', async () => {
  store.clear();
  const s = { ...DEFAULTS, riskLimits: false, useRugcheck: false, useGecko: false, maxPositions: 3, maxPerChainPct: 50, confirmScans: 0, maxTradesPerDay: 1, dailyLossLimitSol: 0.01 };
  assert.equal(CFG.DEFAULTS.riskLimits, false);
  const e = new Engine({ settings: s });
  e.state.dayPnl = -0.5;                                             // bien au-delà de la « perte max du jour »
  e.running = true;
  try {
    await e.scan();
    for (let i = 0; i < 100 && e.analyzing.size; i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(e.running, 'le bot ne s’arrête pas sur la perte du jour');
    assert.ok(e.positions.length >= 2 && e.positions.length <= 3, `positions ${e.positions.length} (max 3)`);
    assert.equal(e.gate.pass, true);
    assert.ok(!e.radar.some(r => r.stage === 'garde-fou ⛔'));
  } finally { e.running = false; e.dispose(); }
});
