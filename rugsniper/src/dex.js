// Données marché : API publique DexScreener (+ GeckoTerminal pour les nouveaux pools et les tendances).
// Toutes les requêtes passent par une couche commune : cache court, requêtes identiques mutualisées,
// cadence maximale par hôte et pause automatique (backoff) quand un hôte refuse ou limite.
import { SOL_MINT, USDC_MINT, CHAINS } from './config.js';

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
  cg: { name: 'CoinGecko', minGapMs: 6000, maxPauseS: 600, next: 0, failUntil: 0, fails: 0 },
};
// DexScreener limite chaque endpoint séparément (60 req/min) : profils, boosts et top boosts ont chacun leur seau
// et partent en parallèle (≈1 s de latence au lieu de ≈3 s quand ils attendaient en file).
const bucketOf = url => {
  const u = new URL(url);
  if (u.host.includes('geckoterminal')) return 'gecko';
  if (u.host.includes('coingecko')) return 'cg';
  if (u.host.includes('dexscreener')) {
    if (u.pathname.startsWith('/tokens/')) return 'pairs';
    if (u.pathname.startsWith('/token-')) { const b = 'dex:' + u.pathname; HOSTS[b] ||= { ...HOSTS.dex, next: 0, failUntil: 0, fails: 0 }; return b; }
    return 'dex';
  }
  return null;
};
const cache = new Map();    // url -> { t, v }
const inflight = new Map(); // url -> Promise

export class SourceError extends Error {}

// ------------------------------------------------------------------ blockchains
let enabled = new Set(CHAINS.map(c => c.id));
const chainByAddr = new Map(); // adresse du token -> chaîne (rempli par la découverte, les recherches et les positions)
export function configureChains(s) {
  const on = CHAINS.filter(c => s[`chain_${c.id}`] !== false).map(c => c.id);
  enabled = new Set(on.length ? on : ['solana']);
}
export const enabledChains = () => [...enabled];
export const chainOf = addr => chainByAddr.get(addr) || 'solana';
export function rememberChain(addr, chain) {
  if (!addr || !chain) return;
  chainByAddr.set(addr, chain);
  if (chainByAddr.size > 4000) chainByAddr.delete(chainByAddr.keys().next().value);
}
const QUOTE_SYMBOLS = new Set(['WETH', 'ETH', 'WBNB', 'BNB', 'USDC', 'USDT', 'DAI', 'WAVAX', 'AVAX', 'WMATIC', 'WPOL', 'POL', 'MATIC', 'USDBC', 'USDC.E', 'WSOL', 'SOL']);
/** Cotation acceptée : SOL/USDC sur Solana, monnaie native ou stable ailleurs. */
const quoteOk = p => (p.chainId === 'solana'
  ? [SOL_MINT, USDC_MINT].includes(p.quoteToken?.address)
  : QUOTE_SYMBOLS.has(String(p.quoteToken?.symbol || '').toUpperCase()) && !QUOTE_SYMBOLS.has(String(p.baseToken?.symbol || '').toUpperCase()));
const normAddr = (chain, a) => (chain === 'solana' ? a : String(a).toLowerCase());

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

const geckoToken = pool => {
  const id = pool.relationships?.base_token?.data?.id || '';
  for (const c of CHAINS) {
    if (!id.startsWith(c.gecko + '_')) continue;
    const mint = id.slice(c.gecko.length + 1);
    if (c.id === 'solana' && (mint === SOL_MINT || mint === USDC_MINT)) return null;
    return mint ? { mint, chain: c.id } : null;
  }
  return null;
};
const geckoMint = pool => geckoToken(pool)?.mint ?? null;

let geckoRot = 0;
/** Une chaîne par appel (limite GeckoTerminal) : Solana revient 1 fois sur 2, les autres tournent. */
function geckoTurn() {
  const others = [...enabled].filter(c => c !== 'solana');
  const seq = enabled.has('solana') ? others.flatMap(c => ['solana', c]) : others;
  const turn = geckoRot++;
  const list = seq.length ? seq : ['solana'];
  return { chain: list[turn % list.length], trending: turn % 4 === 0 };
}

/** Lecture JSON avec la couche commune (cache, cadence par hôte, pause automatique). */
export const fetchJSON = (url, opts) => getJSON(url, opts);

/** Réglage de la cadence GeckoTerminal (le PC a sa propre IP : il peut aller un peu plus vite que la 4G). */
export function configureRate({ geckoGapMs } = {}) {
  if (geckoGapMs >= 0) HOSTS.gecko.minGapMs = geckoGapMs; // tests : 0 ; PC : 2500 ; téléphone : 4000 (défaut)
  HOSTS.gecko.next = Math.min(HOSTS.gecko.next, Date.now() + HOSTS.gecko.minGapMs);
}

/**
 * Bougies 1 min d'une paire (GeckoTerminal OHLCV), pour l'analyse technique.
 * Ne fait JAMAIS attendre le bot : si GeckoTerminal est en pause ou si la file d'attente dépasse maxQueueMs,
 * la fonction échoue tout de suite et le bot décide avec ses autres contrôles.
 */
export async function fetchCandles(pair, { limit = 60, ttlMs = 25000, maxQueueMs = 6000 } = {}) {
  const net = CHAINS.find(c => c.id === (pair.chainId || 'solana'))?.gecko;
  if (!net || !pair.pairAddress) throw new SourceError('paire inconnue de GeckoTerminal');
  const url = `${GT}/networks/${net}/pools/${pair.pairAddress}/ohlcv/minute?aggregate=1&limit=${limit}&currency=usd`;
  const hit = cache.get(url);
  if (!(hit && Date.now() - hit.t < ttlMs) && !inflight.has(url)) {
    if (hostPause('gecko')) throw new SourceError(`GeckoTerminal en pause (${hostPause('gecko')} s)`);
    if (HOSTS.gecko.next - Date.now() > maxQueueMs) throw new SourceError('GeckoTerminal occupé');
  }
  return getJSON(url, { ttlMs });
}

/** Tokens récemment apparus sur toutes les chaînes actives (profils + boosts DexScreener, nouveaux pools Gecko). Map adresse -> { src, chain }. */
export async function discoverTokens({ useGecko = true } = {}) {
  const geckoOk = useGecko && !hostPause('gecko');
  const turn = geckoTurn();
  const net = CHAINS.find(c => c.id === turn.chain)?.gecko || 'solana';
  const jobs = [
    getJSON(`${DS}/token-profiles/latest/v1`, { ttlMs: 8000 }),
    getJSON(`${DS}/token-boosts/latest/v1`, { ttlMs: 8000 }),
    geckoOk ? getJSON(`${GT}/networks/${net}/new_pools?page=1`, { ttlMs: 15000 }) : Promise.resolve(null),
    getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 30000 }),
    geckoOk && turn.trending ? getJSON(`${GT}/networks/${net}/trending_pools?page=1&duration=5m`, { ttlMs: 30000 }) : Promise.resolve(null),
  ];
  const [profiles, boosts, gecko, topBoosts, trending] = await Promise.allSettled(jobs);
  const out = new Map(); // adresse -> { src, chain }
  const add = (mint, src, chain) => {
    if (!mint || !enabled.has(chain) || out.has(mint)) return;
    out.set(mint, { src, chain });
    rememberChain(mint, chain);
  };

  for (const [res, src] of [[profiles, 'profil'], [boosts, 'boost'], [topBoosts, 'top boost']]) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      for (const p of res.value) add(p.tokenAddress, src, p.chainId);
    }
  }
  for (const [res, src] of [[gecko, 'nouveau pool'], [trending, 'tendance']]) {
    if (res.status === 'fulfilled' && res.value?.data) for (const pool of res.value.data) { const g = geckoToken(pool); if (g) add(g.mint, src, g.chain); }
  }
  // « en pause » = conséquence d'un refus déjà signalé : inutile de le répéter.
  const errors = [profiles, boosts, gecko, topBoosts, trending].filter(r => r.status === 'rejected').map(r => r.reason?.message).filter(m => !/en pause/.test(m || ''));
  return { tokens: out, errors: [...new Set(errors)] };
}

/**
 * Tendances Solana : memecoins déjà établis qui bougent (GeckoTerminal, tendances 5 min / 1 h / 6 h, pages 1 et 2).
 * Une seule requête par appel, en rotation, pour rester dans la limite de GeckoTerminal.
 */
const TREND_FEEDS = [['5m', 1], ['1h', 1], ['5m', 2], ['6h', 1], ['1h', 2], ['24h', 1]];
let trendRot = 0;
export async function discoverTrends() {
  const out = new Map();
  if (!enabled.has('solana') || hostPause('gecko')) return { tokens: out, errors: [] };
  const [duration, page] = TREND_FEEDS[trendRot++ % TREND_FEEDS.length];
  try {
    const r = await getJSON(`${GT}/networks/solana/trending_pools?page=${page}&duration=${duration}`, { ttlMs: 60000 });
    for (const pool of r?.data || []) {
      const g = geckoToken(pool);
      if (g?.chain === 'solana' && !out.has(g.mint)) { out.set(g.mint, { src: `tendance ${duration}`, chain: 'solana', trend: true }); rememberChain(g.mint, 'solana'); }
    }
    return { tokens: out, errors: [] };
  } catch (e) {
    return { tokens: out, errors: /en pause/.test(e.message) ? [] : [e.message] };
  }
}

/** Paires DexScreener (30 tokens par appel, une requête par chaîne, en parallèle). Retourne Map adresse -> meilleure paire. */
export async function fetchPairs(mints, { ttlMs = 2000 } = {}) {
  const result = new Map();
  const byChain = new Map();
  for (const a of new Set(mints)) {
    const c = chainOf(a);
    if (!byChain.has(c)) byChain.set(c, []);
    byChain.get(c).push(a);
  }
  const jobs = [];
  for (const [chain, list] of byChain) {
    for (let i = 0; i < list.length; i += 30) {
      const chunk = list.slice(i, i + 30);
      jobs.push((async () => {
        const pairs = await getJSON(`${DS}/tokens/v1/${chain}/${chunk.join(',')}`, { ttlMs });
        if (!Array.isArray(pairs)) return;
        const requested = new Map(chunk.map(a => [normAddr(chain, a), a]));
        for (const p of pairs) {
          const mint = requested.get(normAddr(chain, p.baseToken?.address));
          if (!mint || (p.chainId || chain) !== chain || !quoteOk({ ...p, chainId: chain })) continue;
          const prev = result.get(mint);
          if (!prev || pairRank(p) > pairRank(prev)) result.set(mint, p);
        }
      })());
    }
  }
  // Une chaîne qui échoue ne bloque pas les autres : on ne remonte l'erreur que si rien n'a répondu.
  const res = await Promise.allSettled(jobs);
  const bad = res.find(r => r.status === 'rejected');
  if (bad && !result.size) throw bad.reason;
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
      safe(getJSON(`${DS}/token-profiles/latest/v1`, { ttlMs: 10000 }), j => j.filter(x => enabled.has(x.chainId)).map(x => (rememberChain(x.tokenAddress, x.chainId), x.tokenAddress))),
    ]);
    mints = [...g, ...prof];
  } else if (view === 'trend') {
    const [g, top] = await Promise.all([
      safe(getJSON(`${GT}/networks/solana/trending_pools?page=1`, { ttlMs: 30000 }), j => j.data.map(geckoMint)),
      safe(getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 20000 }), j => j.filter(x => enabled.has(x.chainId)).map(x => (rememberChain(x.tokenAddress, x.chainId), x.tokenAddress))),
    ]);
    mints = [...g, ...top];
  } else if (view === 'boost') {
    const [latest, top] = await Promise.all([
      safe(getJSON(`${DS}/token-boosts/latest/v1`, { ttlMs: 10000 }), j => j.filter(x => enabled.has(x.chainId)).map(x => (rememberChain(x.tokenAddress, x.chainId), x.tokenAddress))),
      safe(getJSON(`${DS}/token-boosts/top/v1`, { ttlMs: 20000 }), j => j.filter(x => enabled.has(x.chainId)).map(x => (rememberChain(x.tokenAddress, x.chainId), x.tokenAddress))),
    ]);
    mints = [...latest, ...top];
  }
  return { mints: [...new Set(mints.filter(Boolean))].slice(0, 90), errors: [...new Set(errors)] };
}

/** Recherche DexScreener (nom, symbole ou adresse) sur les chaînes actives. */
export async function searchPairs(q) {
  const j = await getJSON(`${DS}/latest/dex/search?q=${encodeURIComponent(q)}`, { ttlMs: 10000 });
  const best = new Map();
  for (const p of j.pairs || []) {
    if (!enabled.has(p.chainId) || !quoteOk(p)) continue;
    const m = p.baseToken.address;
    if (!best.has(m) || pairRank(p) > pairRank(best.get(m))) { best.set(m, p); rememberChain(m, p.chainId); }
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
  return pair?.url || `https://dexscreener.com/${pair?.chainId || 'solana'}/${pair?.pairAddress}`;
}
