// Infos X (Twitter) et pump.fun sur un memecoin, pour décider l'achat et la revente.
//
// Trois sources, toutes « au mieux » : si l'une ne répond pas, le bot décide sans elle (jamais bloqué).
//  1. Les métadonnées du token (fichier IPFS donné par pump.fun à la création) : lien X, Telegram, site, description.
//  2. L'API du site pump.fun (frontend-api-v3, NON officielle : elle peut changer ou refuser) :
//     commentaires du token, et les autres tokens lancés par le même créateur (créateur « en série » = rugs à la chaîne).
//  3. L'API X officielle (payante à l'usage, clé « Bearer token » fournie par l'utilisateur et gardée sur son PC) :
//     nombre de posts qui citent l'adresse du token, minute par minute (buzz qui monte ou qui retombe).
//     Chaque appel coûte (≈ 0,005 $) : nombre d'appels plafonné par heure (xMaxPerHour).

const GATEWAYS = ['https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/', 'https://gateway.pinata.cloud/ipfs/'];
const PUMP_API = 'https://frontend-api-v3.pump.fun';
const X_COUNTS = 'https://api.x.com/2/tweets/counts/recent';
const META_TIMEOUT = 2500, API_TIMEOUT = 3000;

/** Identifiant IPFS (CID) d'une adresse de métadonnées, ou null. */
export function ipfsCid(uri) {
  const m = String(uri || '').match(/\/ipfs\/([A-Za-z0-9]{40,})/) || String(uri || '').match(/^ipfs:\/\/([A-Za-z0-9]{40,})/);
  return m ? m[1] : null;
}

/** Lien X/Twitter propre (profil, post ou communauté), ou null. */
export function xLink(v) {
  const u = String(v || '').trim();
  if (!/^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\/[A-Za-z0-9_]/i.test(u)) return null;
  return u.startsWith('http') ? u : `https://${u}`;
}

const cleanUrl = v => (/^https?:\/\/[^\s]+\.[^\s]+/i.test(String(v || '').trim()) ? String(v).trim() : null);
const tgLink = v => (/(t\.me|telegram\.me)\//i.test(String(v || '')) ? cleanUrl(String(v).startsWith('http') ? v : `https://${v}`) : null);

export class Socials {
  /**
   * fetchImpl : fetch (injecté dans les tests) ; xToken() : clé X (Bearer) ou null ; settings() : réglages courants.
   */
  constructor({ fetchImpl = (...a) => globalThis.fetch(...a), xToken = () => null, settings = () => ({}), log = () => {}, now = () => Date.now() } = {}) {
    this.fetch = fetchImpl;
    this.xToken = xToken;
    this.settings = settings;
    this.log = log;
    this.now = now;
    this.meta = new Map();     // mint → { state, twitter, telegram, website, description, at }
    this.pump = new Map();     // mint → { state, replies, at }
    this.creators = new Map(); // dev → { state, coins24h, total, graduated, at }
    this.x = new Map();        // mint → { state, n5, prev5, n15, at, err }
    this.xCalls = [];          // horodatage des appels X (plafond par heure)
    this.status = { x: 'pas de clé', xCallsHour: 0, meta: 0, pumpApi: 'jamais appelée' };
  }

  async get(url, ms, headers) {
    const r = await this.fetch(url, { headers, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  /** Lance (une seule fois) la lecture des infos d'un token qui vient de naître. → promesses en cours. */
  request(mint, { uri, dev } = {}) {
    const s = this.settings();
    if (s.socialOn === false) return [];
    const out = [];
    if (uri && !this.meta.has(mint)) out.push(this.loadMeta(mint, uri));
    if (s.pumpApi !== false && dev && !this.creators.has(dev)) out.push(this.loadCreator(dev, mint));
    for (const M of [this.meta, this.creators, this.x, this.pump]) while (M.size > 3000) M.delete(M.keys().next().value);
    return out;
  }

  loadMeta(mint, uri) {
    const e = { state: 'pending', at: this.now() };
    this.meta.set(mint, e);
    const cid = ipfsCid(uri);
    const urls = cid ? [...new Set([uri, ...GATEWAYS.map(g => g + cid)])].filter(u => /^https:\/\//.test(u)) : /^https:\/\//.test(uri) ? [uri] : [];
    if (!urls.length) { Object.assign(e, { state: 'err', err: 'adresse illisible' }); return Promise.resolve(e); }
    // Toutes les passerelles en même temps : la première qui répond gagne (lancement = chaque seconde compte)
    return Promise.any(urls.map(u => this.get(u, META_TIMEOUT)))
      .then(j => {
        Object.assign(e, { state: 'ok', twitter: xLink(j.twitter || j.x || j.extensions?.twitter), telegram: tgLink(j.telegram || j.extensions?.telegram), website: cleanUrl(j.website || j.extensions?.website), description: String(j.description || '').slice(0, 280), at: this.now() });
        this.status.meta++;
      })
      .catch(() => { Object.assign(e, { state: 'err', err: 'métadonnées injoignables', at: this.now() }); })
      .then(() => e);
  }

  /** Autres tokens du même créateur (API pump.fun non officielle) : créateur en série = signal de rug. */
  loadCreator(dev, mint) {
    const e = { state: 'pending', at: this.now() };
    this.creators.set(dev, e);
    return this.get(`${PUMP_API}/coins/user-created-coins/${dev}?offset=0&limit=50&includeNsfw=true`, API_TIMEOUT)
      .then(j => {
        const list = Array.isArray(j) ? j : Array.isArray(j?.coins) ? j.coins : null;
        if (!list) throw new Error('format inconnu');
        const now = this.now();
        const others = list.filter(c => c && c.mint !== mint);
        const ts = c => { const t = Number(c.created_timestamp); return t > 1e12 ? t : t * 1000; };
        Object.assign(e, { state: 'ok', total: others.length, coins24h: others.filter(c => now - ts(c) < 86_400_000).length, graduated: others.filter(c => c.complete === true || c.raydium_pool || c.pump_swap_pool).length, at: now });
        this.status.pumpApi = 'ok';
      })
      .catch(err => { Object.assign(e, { state: 'err', err: err.message, at: this.now() }); this.status.pumpApi = `indisponible (${err.message})`; })
      .then(() => e);
  }

  /** Commentaires du token sur pump.fun (API non officielle), relus au plus toutes les 60 s. */
  loadPump(mint) {
    const old = this.pump.get(mint);
    if (old && (old.state === 'pending' || this.now() - old.at < 60_000)) return Promise.resolve(old);
    const e = { ...(old || {}), state: 'pending', at: this.now() };
    this.pump.set(mint, e);
    return this.get(`${PUMP_API}/coins/${mint}`, API_TIMEOUT)
      .then(j => {
        Object.assign(e, { state: 'ok', replies: Number(j.reply_count) || 0, at: this.now() });
        const m = this.meta.get(mint);
        if (m && m.state !== 'ok') Object.assign(m, { state: 'ok', twitter: xLink(j.twitter), telegram: tgLink(j.telegram), website: cleanUrl(j.website), description: String(j.description || '').slice(0, 280) });
        this.status.pumpApi = 'ok';
      })
      .catch(err => { Object.assign(e, { state: 'err', err: err.message, at: this.now() }); this.status.pumpApi = `indisponible (${err.message})`; })
      .then(() => e);
  }

  xBudget() {
    const now = this.now(), max = Number(this.settings().xMaxPerHour) || 60;
    this.xCalls = this.xCalls.filter(t => now - t < 3_600_000);
    this.status.xCallsHour = this.xCalls.length;
    return this.xCalls.length < max;
  }

  /**
   * Posts X qui citent l'adresse du token, minute par minute sur 15 min (API X « counts recent », payante à l'usage).
   * Relu au plus toutes les maxAgeMs ; rien sans clé, sans budget, ou si X est désactivé.
   */
  loadX(mint, maxAgeMs = 60_000) {
    const s = this.settings(), token = this.xToken();
    if (s.xOn === false || !token) { this.status.x = s.xOn === false ? 'désactivé' : 'pas de clé'; return Promise.resolve(null); }
    const old = this.x.get(mint);
    if (old && (old.state === 'pending' || this.now() - old.at < maxAgeMs)) return Promise.resolve(old);
    if (!this.xBudget()) { this.status.x = `plafond atteint (${this.xCalls.length} appels/h)`; return Promise.resolve(old || null); }
    const e = { ...(old || {}), state: 'pending', at: this.now() };
    this.x.set(mint, e);
    this.xCalls.push(this.now());
    const start = new Date(this.now() - 15 * 60_000 + 5_000).toISOString();
    const q = encodeURIComponent(`${mint} OR url:${mint}`);
    return this.get(`${X_COUNTS}?query=${q}&granularity=minute&start_time=${start}`, API_TIMEOUT, { authorization: `Bearer ${token}` })
      .then(j => {
        const rows = (j.data || []).map(d => ({ end: Date.parse(d.end), n: Number(d.tweet_count) || 0 }));
        const now = this.now();
        const sum = (a, b) => rows.filter(r => now - r.end >= a * 60_000 && now - r.end < b * 60_000).reduce((x, r) => x + r.n, 0);
        Object.assign(e, { state: 'ok', n5: sum(-1, 5), prev5: sum(5, 10), n15: Number(j.meta?.total_tweet_count) || rows.reduce((x, r) => x + r.n, 0), at: now, err: null });
        this.status.x = 'ok';
      })
      .catch(err => {
        Object.assign(e, { state: 'err', err: err.message, at: this.now() });
        this.status.x = /401|403/.test(err.message) ? `clé refusée (${err.message})` : /402|429/.test(err.message) ? `crédits ou limite X (${err.message})` : `injoignable (${err.message})`;
      })
      .then(() => e);
  }

  /** Résumé synchrone pour le moteur (et relance en tâche de fond de ce qui est périmé). */
  snap(mint, { dev, x = false, xMaxAgeMs = 60_000, pump = false } = {}) {
    if (x) this.loadX(mint, xMaxAgeMs);
    if (pump && this.settings().pumpApi !== false) this.loadPump(mint);
    const m = this.meta.get(mint), c = dev ? this.creators.get(dev) : null, X = this.x.get(mint), P = this.pump.get(mint);
    return {
      meta: m ? { state: m.state, twitter: m.twitter || null, telegram: m.telegram || null, website: m.website || null, description: m.description || '' } : null,
      creator: c ? { state: c.state, coins24h: c.coins24h ?? null, total: c.total ?? null, graduated: c.graduated ?? null } : null,
      x: X?.n5 != null ? { n5: X.n5, prev5: X.prev5, n15: X.n15, ageSec: Math.round((this.now() - X.at) / 1000), state: X.state } : X ? { state: X.state, err: X.err } : null,
      replies: P?.replies ?? null,
    };
  }
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * Infos X et pump.fun appliquées à la décision d'achat (m = résultat de marketCheck / trendCheck, modifié) :
 *  - créateur « en série » (maxCreatorCoins autres tokens ou plus en 24 h) : refusé ;
 *  - bonus de note (10 max) : compte X, Telegram, site, posts X qui citent le token, créateur qui a déjà réussi, commentaires.
 * Sans infos (pas encore lues, API injoignable) : neutre.
 */
export function socialAdjust(m, soc, s) {
  if (!soc) return m;
  const c = soc.creator, max = Number(s.maxCreatorCoins) || 3;
  if (c?.state === 'ok' && c.coins24h != null && c.coins24h >= max) { m.pass = false; m.fails.push(`créateur en série : ${c.coins24h} autres tokens lancés en 24 h`); }
  let p = 0;
  const meta = soc.meta, X = soc.x;
  if (meta?.state === 'ok') {
    const list = [meta.twitter && 'X', meta.telegram && 'Telegram', meta.website && 'site'].filter(Boolean);
    p += (meta.twitter ? 3 : 0) + (meta.telegram ? 1 : 0) + (meta.website ? 1 : 0);
    if (list.length) m.reasons.push(`pump.fun : ${list.join(' + ')}`);
  }
  if (X?.n5 != null && X.n5 > 0) {
    p += clamp(X.n5, 0, 6) * (X.prev5 > 0 && X.n5 < X.prev5 * 0.5 ? 0.3 : 1);   // buzz qui retombe : peu de points
    m.reasons.push(`X : ${X.n5} posts en 5 min (${X.prev5} avant)`);
  }
  if (c?.state === 'ok' && c.graduated > 0) { p += 2; m.reasons.push(`créateur : ${c.graduated} token(s) déjà réussi(s)`); }
  if (soc.replies > 0) p += clamp(soc.replies / 5, 0, 2);
  m.score = Math.round(clamp((m.score || 0) + clamp(p, 0, 10), 0, 100));
  return m;
}
