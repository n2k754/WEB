// Données marché : API publique DexScreener (+ GeckoTerminal pour les tout nouveaux pools).
import { SOL_MINT, USDC_MINT } from './config.js';

const DS = 'https://api.dexscreener.com';
const GT = 'https://api.geckoterminal.com/api/v2';

async function getJSON(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url.split('?')[0]}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** Adresses de tokens Solana récemment apparus (profils + boosts DexScreener, nouveaux pools Gecko). */
export async function discoverTokens({ useGecko = true } = {}) {
  const jobs = [
    getJSON(`${DS}/token-profiles/latest/v1`),
    getJSON(`${DS}/token-boosts/latest/v1`),
    useGecko ? getJSON(`${GT}/networks/solana/new_pools?page=1`) : Promise.resolve(null),
  ];
  const [profiles, boosts, gecko] = await Promise.allSettled(jobs);
  const out = new Map(); // mint -> source
  const add = (mint, src) => { if (mint && !out.has(mint)) out.set(mint, src); };

  for (const [res, src] of [[profiles, 'profil'], [boosts, 'boost']]) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      for (const p of res.value) if (p.chainId === 'solana') add(p.tokenAddress, src);
    }
  }
  if (gecko.status === 'fulfilled' && gecko.value?.data) {
    for (const pool of gecko.value.data) {
      const base = pool.relationships?.base_token?.data?.id || '';
      const mint = base.startsWith('solana_') ? base.slice(7) : null;
      if (mint && mint !== SOL_MINT && mint !== USDC_MINT) add(mint, 'nouveau pool');
    }
  }
  const errors = [profiles, boosts, gecko].filter(r => r.status === 'rejected').map(r => r.reason?.message);
  return { tokens: out, errors };
}

/** Paires DexScreener pour jusqu'à 30 tokens par appel. Retourne Map mint -> meilleure paire. */
export async function fetchPairs(mints) {
  const result = new Map();
  const list = [...mints];
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const pairs = await getJSON(`${DS}/tokens/v1/solana/${chunk.join(',')}`);
    if (!Array.isArray(pairs)) continue;
    for (const p of pairs) {
      const mint = p.baseToken?.address;
      if (!chunk.includes(mint)) continue;
      if (![SOL_MINT, USDC_MINT].includes(p.quoteToken?.address)) continue;
      const prev = result.get(mint);
      if (!prev || pairRank(p) > pairRank(prev)) result.set(mint, p);
    }
  }
  return result;
}

function pairRank(p) {
  return (p.liquidity?.usd || 0) + (p.volume?.h1 || 0) * 0.1 + (p.dexId === 'pumpfun' ? 1 : 0);
}

/** Prix SOL par token (priceNative est exprimé dans le token de cotation). */
export function priceInSol(pair, solUsd) {
  const native = parseFloat(pair.priceNative);
  if (pair.quoteToken?.address === SOL_MINT) return native;
  const usd = parseFloat(pair.priceUsd);
  return solUsd ? usd / solUsd : NaN;
}

let solUsdCache = { v: 0, t: 0 };
export async function solUsd() {
  if (Date.now() - solUsdCache.t < 60_000 && solUsdCache.v) return solUsdCache.v;
  try {
    const pairs = await getJSON(`${DS}/tokens/v1/solana/${SOL_MINT}`);
    const best = pairs
      .filter(p => p.baseToken?.address === SOL_MINT && p.quoteToken?.address === USDC_MINT)
      .sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
    if (best) solUsdCache = { v: parseFloat(best.priceUsd), t: Date.now() };
  } catch { /* garde l'ancienne valeur */ }
  return solUsdCache.v;
}

export function dexscreenerLink(pair) {
  return pair?.url || `https://dexscreener.com/solana/${pair?.pairAddress}`;
}
