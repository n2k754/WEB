// Bitcoin en direct sur 50+ marchés : plateformes d'échange (CoinGecko) + pools DEX de BTC « emballé » (DexScreener).
// Le bot compare les prix et repère les écarts de courte durée. Il les AFFICHE seulement : les exploiter demande des comptes
// sur plusieurs plateformes, des transferts (minutes) et des frais. Des robots spécialisés les referment en quelques
// millisecondes, et un écart qui ne couvre pas les frais n'est pas un gain.
import { fetchJSON } from './dex.js';

const CG = 'https://api.coingecko.com/api/v3/coins/bitcoin/tickers?order=volume_desc&page=';
const USDISH = new Set(['USD', 'USDT', 'USDC', 'FDUSD', 'USDE', 'DAI', 'PYUSD', 'TUSD', 'USD1']);
const BTC_WRAPS = new Set(['WBTC', 'CBBTC', 'TBTC', 'BTCB', 'BTC.B', 'ZBTC', 'LBTC']);
const STABLES = new Set(['USDC', 'USDT', 'USDC.E', 'USDBC', 'DAI', 'USDS', 'PYUSD']);

/** Tickers CoinGecko → marchés { id, name, kind:'cex', pair, price, volUsd, spreadPct, t, url }. */
export function parseCexTickers(json, now = Date.now()) {
  const out = [];
  for (const k of json?.tickers || []) {
    if (k.is_anomaly || k.is_stale || k.trust_score === 'red') continue;
    if (String(k.base).toUpperCase() !== 'BTC' || !USDISH.has(String(k.target).toUpperCase())) continue;
    const price = Number(k.converted_last?.usd);
    const volUsd = Number(k.converted_volume?.usd) || 0;
    const t = Date.parse(k.last_traded_at || k.timestamp || '') || null;
    if (!(price > 0) || volUsd < 100_000 || (t && now - t > 15 * 60_000)) continue;
    out.push({
      id: `cex:${k.market?.identifier}:${k.target}`, name: k.market?.name || k.market?.identifier, kind: 'cex', pair: `BTC/${k.target}`,
      price, volUsd, spreadPct: Number.isFinite(k.bid_ask_spread_percentage) ? k.bid_ask_spread_percentage : null, t, url: k.trade_url || null,
    });
  }
  return out;
}

/** Paires DexScreener de BTC « emballé » contre un stablecoin, avec assez de liquidité pour être un vrai prix. */
export function parseDexPairs(json, now = Date.now()) {
  const out = [];
  for (const p of json?.pairs || []) {
    const base = String(p.baseToken?.symbol || '').toUpperCase();
    const quote = String(p.quoteToken?.symbol || '').toUpperCase();
    const price = Number(p.priceUsd);
    const liq = p.liquidity?.usd || 0;
    if (!BTC_WRAPS.has(base) || !STABLES.has(quote) || !(price > 0) || liq < 250_000) continue;
    out.push({
      id: `dex:${p.chainId}:${p.pairAddress}`, name: `${p.dexId} · ${p.chainId}`, kind: 'dex', chain: p.chainId, pair: `${p.baseToken.symbol}/${p.quoteToken.symbol}`,
      price, volUsd: p.volume?.h24 || 0, liqUsd: liq, spreadPct: null, t: now, url: p.url || null,
    });
  }
  return out;
}

const median = v => { const a = [...v].sort((x, y) => x - y); const m = a.length >> 1; return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : null; };

/**
 * Compare les marchés : prix médian, écart max, et les meilleurs écarts « acheter ici / vendre là »
 * avec leur gain NET estimé (frais de transaction des deux côtés + demi-spread).
 * @param opts { feePct: frais par côté en % (0,1 % = taker courant), now }
 */
export function compareMarkets(markets, { feePct = 0.1, now = Date.now() } = {}) {
  const list = markets.filter(m => m.price > 0);
  if (list.length < 2) return { n: list.length, median: list[0]?.price ?? null, spreadPct: 0, gaps: [], markets: list };
  const med = median(list.map(m => m.price));
  // Un prix à plus de 3 % de la médiane = donnée suspecte (marché illiquide, cotation figée) : on l'écarte des écarts.
  const sane = list.filter(m => Math.abs(m.price / med - 1) < 0.03);
  const byPrice = [...sane].sort((a, b) => a.price - b.price);
  const gaps = [];
  for (const lo of byPrice.slice(0, 5)) for (const hi of byPrice.slice(-5).reverse()) {
    if (lo.id === hi.id || hi.price <= lo.price) continue;
    const grossPct = (hi.price / lo.price - 1) * 100;
    // Pool DEX : frais du pool + impact (~0,3 %). Deux chaînes différentes : il faut un bridge (~0,5 % et plusieurs minutes).
    const bridge = lo.kind === 'dex' && hi.kind === 'dex' && lo.chain !== hi.chain;
    const costPct = 2 * feePct + ((lo.spreadPct ?? 0.02) + (hi.spreadPct ?? 0.02)) / 2 + (lo.kind === 'dex' || hi.kind === 'dex' ? 0.3 : 0) + (bridge ? 0.5 : 0);
    const netPct = grossPct - costPct;
    const fresh = [lo, hi].every(m => !m.t || now - m.t < 5 * 60_000);
    gaps.push({ buy: lo, sell: hi, grossPct, costPct, netPct, fresh, bridge, covers: netPct > 0 && fresh });
  }
  gaps.sort((a, b) => b.netPct - a.netPct);
  return {
    n: list.length, median: med, min: byPrice[0], max: byPrice.at(-1),
    spreadPct: byPrice.length > 1 ? (byPrice.at(-1).price / byPrice[0].price - 1) * 100 : 0,
    gaps: gaps.slice(0, 5),
    markets: list.map(m => ({ ...m, devPct: (m.price / med - 1) * 100 })).sort((a, b) => b.volUsd - a.volUsd),
  };
}

/** Veille Bitcoin : rafraîchit les marchés toutes les minutes (CoinGecko + DexScreener), sans jamais bloquer le bot. */
export class BtcWatch {
  constructor({ intervalMs = 60_000, log = () => {}, onUpdate = () => {} } = {}) {
    this.intervalMs = intervalMs;
    this.log = log;
    this.onUpdate = onUpdate;
    this.data = null;
    this.status = { cex: { ok: null }, dex: { ok: null }, t: null };
    this.history = [];   // [{ t, spreadPct, median }] pour suivre les écarts dans le temps
  }
  start() { if (!this.timer) { this.refresh(); this.timer = setInterval(() => this.refresh(), this.intervalMs); } }
  stop() { clearInterval(this.timer); this.timer = null; }
  get price() { return this.data?.median ?? null; }

  async refresh() {
    const now = Date.now();
    const [p1, p2, d1, d2] = await Promise.allSettled([
      fetchJSON(CG + '1', { ttlMs: 55_000 }), fetchJSON(CG + '2', { ttlMs: 55_000 }),
      fetchJSON('https://api.dexscreener.com/latest/dex/search?q=cbBTC%20USDC', { ttlMs: 55_000 }),
      fetchJSON('https://api.dexscreener.com/latest/dex/search?q=WBTC%20USDC', { ttlMs: 55_000 }),
    ]);
    const cex = [p1, p2].filter(r => r.status === 'fulfilled').flatMap(r => parseCexTickers(r.value, now));
    const dex = [d1, d2].filter(r => r.status === 'fulfilled').flatMap(r => parseDexPairs(r.value, now));
    const err = r => (r.status === 'rejected' ? r.reason?.message : null);
    this.status = {
      cex: { ok: p1.status === 'fulfilled', n: cex.length, error: err(p1) },
      dex: { ok: d1.status === 'fulfilled' || d2.status === 'fulfilled', n: dex.length, error: err(d1) || err(d2) },
      t: now,
    };
    const seen = new Set();
    const markets = [...cex, ...dex].filter(m => !seen.has(m.id) && seen.add(m.id));
    if (markets.length) {
      this.data = { ...compareMarkets(markets, { now }), t: now };
      this.history.push({ t: now, spreadPct: this.data.spreadPct, median: this.data.median });
      if (this.history.length > 240) this.history.shift();
    }
    try { this.onUpdate(this.data); } catch {}
    return this.data;
  }
}
