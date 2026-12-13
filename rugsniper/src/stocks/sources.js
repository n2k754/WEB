// Données et courtier pour les actions US.
// - Yahoo Finance (gratuit, sans compte) : bougies 5 min, une action à la fois, avec une pause polie.
// - Alpaca (compte gratuit, papier par défaut) : bougies de plusieurs actions en une requête, ordres « bracket »
//   (achat + stop + objectif posés en même temps chez le courtier), positions et clôture.
// Les clés Alpaca restent sur le PC : elles ne passent jamais par le navigateur.
import { parseYahoo, parseAlpacaBars } from './market.js';

const UA = 'Mozilla/5.0 (compatible; RugSniper/1.0)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Yahoo {
  constructor({ fetchImpl = globalThis.fetch, pauseMs = 600 } = {}) { this.fetch = fetchImpl; this.pauseMs = pauseMs; this.last = 0; }
  async chart(sym, range = '60d', nowMs = Date.now()) {
    const wait = this.last + this.pauseMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    let lastErr;
    for (const host of ['query2', 'query1']) {
      try {
        const r = await this.fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym.replace('.', '-'))}?range=${range}&interval=5m`, { headers: { 'user-agent': UA, accept: 'application/json' } });
        if (r.status === 404) throw Object.assign(new Error(`Yahoo ne connaît pas ${sym}`), { fatal: true });
        if (!r.ok) { lastErr = new Error(`Yahoo HTTP ${r.status}`); continue; }
        return parseYahoo(await r.json(), nowMs);
      } catch (e) { if (e.fatal) throw e; lastErr = e; }
    }
    throw lastErr;
  }
}

export class Alpaca {
  constructor({ keyId, secret, live = false, fetchImpl = globalThis.fetch }) {
    this.base = live ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets';
    this.data = 'https://data.alpaca.markets';
    this.live = live;
    this.h = { 'APCA-API-KEY-ID': keyId, 'APCA-API-SECRET-KEY': secret, accept: 'application/json' };
    this.fetch = fetchImpl;
  }
  async req(method, url, body) {
    const r = await this.fetch(url, { method, headers: body ? { ...this.h, 'content-type': 'application/json' } : this.h, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let j = null; try { j = text ? JSON.parse(text) : null; } catch { /* texte brut */ }
    if (!r.ok) throw new Error(`Alpaca ${r.status} : ${j?.message || text.slice(0, 120) || 'erreur'}`);
    return j;
  }
  account() { return this.req('GET', `${this.base}/v2/account`); }
  clock() { return this.req('GET', `${this.base}/v2/clock`); }
  positions() { return this.req('GET', `${this.base}/v2/positions`); }
  order(id) { return this.req('GET', `${this.base}/v2/orders/${encodeURIComponent(id)}?nested=true`); }
  openOrders(sym) { return this.req('GET', `${this.base}/v2/orders?status=open&nested=true${sym ? `&symbols=${encodeURIComponent(sym)}` : ''}`); }
  cancel(id) { return this.req('DELETE', `${this.base}/v2/orders/${encodeURIComponent(id)}`); }

  /** Achat au marché avec stop et objectif attachés (ordre « bracket »), valable la journée. */
  bracket({ symbol, qty, stop, target, clientId }) {
    return this.req('POST', `${this.base}/v2/orders`, {
      symbol, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', order_class: 'bracket',
      take_profit: { limit_price: target.toFixed(2) }, stop_loss: { stop_price: stop.toFixed(2) }, client_order_id: clientId,
    });
  }

  /** Sortie : annule d'abord le stop et l'objectif en attente (ils bloquent les actions), puis vend au marché. */
  async flatten(symbol) {
    for (const o of (await this.openOrders(symbol)) || []) await this.cancel(o.id).catch(() => {});
    return this.req('DELETE', `${this.base}/v2/positions/${encodeURIComponent(symbol)}`);
  }

  /** Bougies 5 min de plusieurs actions depuis `startMs` (flux IEX gratuit), toutes pages. */
  async bars(symbols, startMs, nowMs = Date.now()) {
    const out = {};
    let token = null, pages = 0;
    do {
      const q = new URLSearchParams({ symbols: symbols.join(','), timeframe: '5Min', start: new Date(startMs).toISOString(), limit: '10000', feed: 'iex', adjustment: 'raw' });
      if (token) q.set('page_token', token);
      const j = await this.req('GET', `${this.data}/v2/stocks/bars?${q}`);
      for (const [s, list] of Object.entries(j?.bars || {})) (out[s] ||= []).push(...list);
      token = j?.next_page_token || null;
    } while (token && ++pages < 40);
    const res = {};
    for (const [s, list] of Object.entries(out)) res[s] = parseAlpacaBars(list, nowMs);
    return res;
  }

  /** Les actions les plus échangées du moment (scanner gratuit d'Alpaca). */
  async mostActives(top = 30) {
    const j = await this.req('GET', `${this.data}/v1beta1/screener/stocks/most-actives?by=volume&top=${top}`);
    return (j?.most_actives || []).map(x => x.symbol).filter(s => /^[A-Z]{1,5}$/.test(s));
  }
}
