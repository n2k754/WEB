// Flux de la version PC : nouveaux tokens pump.fun en temps réel (WebSocket PumpPortal),
// actualité (RSS), Reddit, tendances CoinGecko. Tout est optionnel : une source en panne n'arrête rien.
import { parseFeed, computeNarratives, themesOf } from '../src/narrative.js';
import { PumpFeed } from '../src/pumpfeed.js';

const NEWS_FEEDS = [
  ['Cointelegraph', 'https://cointelegraph.com/rss', 1],
  ['CoinDesk', 'https://www.coindesk.com/arc/outboundfeeds/rss/', 1],
  ['Decrypt', 'https://decrypt.co/feed', 1],
  ['Google News · memecoins', 'https://news.google.com/rss/search?q=memecoin+OR+solana+OR+pump.fun&hl=en-US&gl=US&ceid=US:en', 1.2],
  ['Google News · à la une (US)', 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en', 0.8],
  ['Google News · à la une (FR)', 'https://news.google.com/rss?hl=fr&gl=FR&ceid=FR:fr', 0.6],
];
const REDDIT = ['solana', 'memecoins', 'SolanaMemeCoins', 'CryptoCurrency'];
const UA = 'Mozilla/5.0 (RugSniper desktop; +local)';

async function get(url, type = 'json', timeoutMs = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, accept: type === 'json' ? 'application/json' : 'application/rss+xml, application/xml, text/xml' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return type === 'json' ? r.json() : r.text();
  } finally { clearTimeout(t); }
}

export class Feeds {
  constructor({ log }) {
    this.log = log;
    this.news = [];             // [{ title, link, source, t, themes }]
    this.docs = [];             // documents pour les narratives
    this.narratives = computeNarratives([], []);
    // Les noms des nouveaux tokens pump.fun disent aussi ce qui est à la mode.
    this.pump = new PumpFeed({ log, onCreate: m => { this.docs.push({ text: `${m.name} ${m.symbol}`, source: 'pump.fun', weight: 0.08, t: Date.now() }); if (this.docs.length > 4000) this.docs.splice(0, this.docs.length - 4000); } });
    this.status = { pump: this.pump.status, news: {}, reddit: {}, coingecko: {} };
  }

  start() {
    this.pump.start();
    this.refreshNews();
    this.newsTimer = setInterval(() => this.refreshNews(), 5 * 60000);
  }

  /** Tokens pump.fun à transmettre au moteur : dès leur création (le moteur les analyse avec le flux trade par trade). */
  extraTokens(minAgeMs = 0) { return this.pump.extraTokens(minAgeMs); }

  // ------------------------------------------------------------------ actualité & narratives
  async refreshNews() {
    const docs = [];
    const news = [];
    await Promise.all(NEWS_FEEDS.map(async ([name, url, w]) => {
      try {
        const items = parseFeed(await get(url, 'text')).slice(0, 40);
        for (const it of items) {
          docs.push({ text: it.title, source: name, weight: w, t: it.t });
          news.push({ ...it, source: name, themes: themesOf(it.title) });
        }
        this.status.news[name] = { ok: true, count: items.length };
      } catch (e) { this.status.news[name] = { ok: false, error: e.message }; }
    }));
    await Promise.all(REDDIT.map(async sub => {
      try {
        const j = await get(`https://www.reddit.com/r/${sub}/hot.json?limit=30&raw_json=1`);
        for (const c of j.data?.children || []) {
          const d = c.data;
          docs.push({ text: d.title, source: `r/${sub}`, weight: 0.4 + Math.min(1.2, Math.log10(1 + (d.score || 0)) / 3), t: (d.created_utc || 0) * 1000 });
        }
        this.status.reddit[sub] = { ok: true };
      } catch (e) { this.status.reddit[sub] = { ok: false, error: e.message }; }
    }));
    try {
      const j = await get('https://api.coingecko.com/api/v3/search/trending');
      for (const c of j.coins || []) docs.push({ text: `${c.item?.name} ${c.item?.symbol}`, source: 'CoinGecko tendances', weight: 2, t: Date.now() });
      for (const c of j.categories || []) docs.push({ text: c.name, source: 'CoinGecko catégories', weight: 1.5, t: Date.now() });
      this.status.coingecko = { ok: true };
    } catch (e) { this.status.coingecko = { ok: false, error: e.message }; }

    if (news.length) {
      news.sort((a, b) => (b.t || 0) - (a.t || 0));
      const seen = new Set();
      this.news = news.filter(n => !seen.has(n.title) && seen.add(n.title)).slice(0, 80);
    }
    // On garde les documents « pump.fun » récents + les nouveaux documents d'actualité
    const live = this.docs.filter(d => d.source === 'pump.fun' && Date.now() - d.t < 6 * 3600000);
    this.docs = [...live, ...docs];
    const ok = Object.values(this.status.news).filter(x => x.ok).length;
    this.log(`Actualité : ${news.length} titres (${ok}/${NEWS_FEEDS.length} sources), ${docs.length} documents analysés`, ok ? 'info' : 'warn', 'news');
  }

  /** Recalcule les narratives avec les tokens que le moteur voit en ce moment. */
  updateNarratives(pairs) {
    this.narratives = computeNarratives(this.docs, pairs);
    return this.narratives;
  }
}
