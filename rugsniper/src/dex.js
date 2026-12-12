// Données marché : API publique DexScreener (+ GeckoTerminal pour les nouveaux pools et les tendances).
// Toutes les requêtes passent par une couche commune : cache court, requêtes identiques mutualisées,
// cadence maximale par hôte et pause automatique (backoff) quand un hôte refuse ou limite.
import { SOL_MINT, USDC_MINT } from './config.js';

const DS = 'https://api.dexscreener.com';
const GT = 'https://api.geckoterminal.com/api/v2';

// Limites publiques : DexScreener 60 req/min (profils, boosts, recherche) et 300 req/min (paires) ;
// GeckoTerminal ~30 req/min PAR IP (souvent partagée sur la 4G) → on reste très en dessous.
// Un « seau » par limite : les prix des positions (paires DexScreener) ne sont jamais bloqués
// par une limite atteinte sur les listes ou sur GeckoTerminal.
const HOSTS = {
  dex: { name: 'DexScreener', minGapMs: 1100, maxPauseS: 120, next: 0, failUntil: 0, fails: 0 },
  pairs: { name: 'DexScreener', minGapMs: 220, maxPauseS: 8, next: 0, failUntil: 0, fails: 0 },
  gecko: { name: 'GeckoTerminal', minGapMs: 4000, maxPauseS: 300, next: 0, failUntil: 0, fails: 0 },
};
const bucketOf = url => {
  const u = new URL(url);
  if (u.host.includes('geckoterminal')) return 'gecko';
  if (u.host.includes('dexscreener')) return u.pathname.startsWith('/tokens/') ? 'pairs' : 'dex';
  return null;
};
const cache = new Map();    // url -> { t, v }
const inflight = new Map(); // url -> Promise

export class SourceError extends Error {}

const wait = ms => new Promise(r => setTimeout(r, ms));

/** Secondes restantes avant que l'hôte soit réessayé (0 = disponible). */
export function hostPause(bucket) {
  const h = HOSTS[bucket];
  return h ? Math.max(0, Math.ceil((h.failUntil - Date.now()) / 1000)) : 0;
}

async function getJSON(url, { ttlMs = 5000, timeoutMs = 9000 } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  if (inflight.has(url)) return inflight.get(url);

  const bucket = bucketOf(url);
  const h = HOSTS[bucket];
  const p = (async () => {
    if (h) {
      if (Date.now() < h.failUntil) throw new SourceError(`${h.name} en pause (réessai dans ${hostPause(bucket)} s)`);
      const slot = Math.max(Date.now(), h.next);
      h.next = slot + h.minGapMs;
      if (slot > Date.now()) await wait(slot - Date.now());
      // Une requête précédente a pu être refusée pendant l'attente : ne pas insister.
      if (Date.now() < h.failUntil) throw new SourceError(`${h.name} en pause (réessai dans ${hostPause(bucket)} s)`);
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let r;
      try {
        r = await fetch(url, { signal: ctrl.signal });
      } catch (e) {
        // Safari : « Load failed », Chrome : « Failed to fetch ». Le plus souvent une limite de
        // requêtes (la réponse 429 n'a pas d'en-tête CORS) ou une coupure réseau.
        throw new SourceError(e.name === 'AbortError' ? 'délai dépassé' : 'refusé (limite de requêtes ou réseau)');
      }
      if (r.status === 429) throw new SourceError('limite de requêtes atteinte');
      if (!r.ok) throw new SourceError(`HTTP ${r.status}`);
      const v = await r.json();
      if (h) h.fails = 0;
      cache.set(url, { t: Date.now(), v });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      return v;
    } catch (e) {
      if (h && !(e.message || '').includes('en pause')) {
        h.fails++;
        const base = bucket === 'pairs' ? 2 : 15;
        h.failUntil = Date.now() + Math.min(h.maxPauseS, base * 2 ** (h.fails - 1)) * 1000; // 15 s, 30 s, 60 s…
        e.message = `${h.name} : ${e.message} — pause ${hostPause(bucket)} s`;
      }
      throw e;
    } finally {
      clearTimeout(t);
    }
  })();
  inflight.set(url, p);
  try { return await p; } finally { inflight.delete(url); }
}

const geckoMint = pool => {
  const id = pool.relationships?.base_token?.data?.id || '';
  const m = id.startsWith('solana_') ? id.slice(7) : null;
  return m && m !== SOL_MINT && m !== USDC_MINT ? m : null;
};

/** Adresses de tokens Solana récemment apparus (profils + boosts DexScreener, nouveaux pools Gecko). */
export async function discoverTokens({ useGecko = true } = {}) {
  const geckoOk = useGecko && !hostPause('gecko');
  const jobs = [
    getJSON(`${DS}/token-profiles/latest/v1`, { ttlMs: 8000 }),
    getJSON(`${DS}/token-boosts/latest/v1`, { ttlMs: 8000 }),
    geckoOk ? getJSON(`${GT}/networks/solana/new_pools?page=1`, { ttlMs: 15000 }) : Promise.resolve(null),
    getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 30000 }),
    geckoOk ? getJSON(`${GT}/networks/solana/trending_pools?page=1&duration=5m`, { ttlMs: 30000 }) : Promise.resolve(null),
  ];
  const [profiles, boosts, gecko, topBoosts, trending] = await Promise.allSettled(jobs);
  const out = new Map(); // mint -> source
  const add = (mint, src) => { if (mint && !out.has(mint)) out.set(mint, src); };

  for (const [res, src] of [[profiles, 'profil'], [boosts, 'boost'], [topBoosts, 'top boost']]) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      for (const p of res.value) if (p.chainId === 'solana') add(p.tokenAddress, src);
    }
  }
  for (const [res, src] of [[gecko, 'nouveau pool'], [trending, 'tendance']]) {
    if (res.status === 'fulfilled' && res.value?.data) for (const pool of res.value.data) add(geckoMint(pool), src);
  }
  // « en pause » = conséquence d'un refus déjà signalé : inutile de le répéter.
  const errors = [profiles, boosts, gecko, topBoosts, trending].filter(r => r.status === 'rejected').map(r => r.reason?.message).filter(m => !/en pause/.test(m || ''));
  return { tokens: out, errors: [...new Set(errors)] };
}

/** Paires DexScreener pour jusqu'à 30 tokens par appel. Retourne Map mint -> meilleure paire. */
export async function fetchPairs(mints, { ttlMs = 2000 } = {}) {
  const result = new Map();
  const list = [...new Set(mints)];
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const pairs = await getJSON(`${DS}/tokens/v1/solana/${chunk.join(',')}`, { ttlMs });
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

// ------------------------------------------------------------------ listes « Marché »
/** Retourne { mints: [...], errors: [...] } pour une vue du marché. */
export async function marketList(view) {
  const errors = [];
  const safe = async (p, f) => { try { return f(await p); } catch (e) { errors.push(e.message); return []; } };
  let mints = [];
  if (view === 'new') {
    const [g, prof] = await Promise.all([
      safe(getJSON(`${GT}/networks/solana/new_pools?page=1`, { ttlMs: 20000 }), j => j.data.map(geckoMint)),
      safe(getJSON(`${DS}/token-profiles/latest/v1`, { ttlMs: 10000 }), j => j.filter(x => x.chainId === 'solana').map(x => x.tokenAddress)),
    ]);
    mints = [...g, ...prof];
  } else if (view === 'trend') {
    const [g, top] = await Promise.all([
      safe(getJSON(`${GT}/networks/solana/trending_pools?page=1`, { ttlMs: 30000 }), j => j.data.map(geckoMint)),
      safe(getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 20000 }), j => j.filter(x => x.chainId === 'solana').map(x => x.tokenAddress)),
    ]);
    mints = [...g, ...top];
  } else if (view === 'boost') {
    const [latest, top] = await Promise.all([
      safe(getJSON(`${DS}/token-boosts/latest/v1`, { ttlMs: 10000 }), j => j.filter(x => x.chainId === 'solana').map(x => x.tokenAddress)),
      safe(getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 20000 }), j => j.filter(x => x.chainId === 'solana').map(x => x.tokenAddress)),
    ]);
    mints = [...latest, ...top];
  }
  return { mints: [...new Set(mints.filter(Boolean))].slice(0, 90), errors: [...new Set(errors)] };
}

/** Recherche DexScreener (nom, symbole ou adresse) limitée à Solana. */
export async function searchPairs(q) {
  const j = await getJSON(`${DS}/latest/dex/search?q=${encodeURIComponent(q)}`, { ttlMs: 10000 });
  const best = new Map();
  for (const p of j.pairs || []) {
    if (p.chainId !== 'solana' || ![SOL_MINT, USDC_MINT].includes(p.quoteToken?.address)) continue;
    const m = p.baseToken.address;
    if (!best.has(m) || pairRank(p) > pairRank(best.get(m))) best.set(m, p);
  }
  return [...best.values()];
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
    const pairs = await getJSON(`${DS}/tokens/v1/solana/${SOL_MINT}`, { ttlMs: 60000 });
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
