// Onglet « Marché » : memecoins Solana en direct (nouveaux, tendances, boostés, recherche, analysés par le bot).
import { marketList, searchPairs, fetchPairs } from './dex.js';
import { marketCheck, k } from './risk.js';
import { rugcheckSummary, rugcheckVerdict, dexChartEmbed } from './services.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = x => (x == null || !Number.isFinite(+x) ? '—' : `${x > 0 ? '+' : ''}${(+x).toFixed(Math.abs(x) >= 100 ? 0 : 1)}%`);
const cls = x => (+x > 0 ? 'pos' : +x < 0 ? 'neg' : 'muted');
const usd = p => {
  const v = parseFloat(p);
  if (!Number.isFinite(v)) return '—';
  if (v >= 1) return '$' + v.toFixed(3);
  const z = Math.max(0, -Math.floor(Math.log10(v)) - 1);
  return z >= 4 ? `$0.0<sub>${z}</sub>${Math.round(v * 10 ** (z + 3))}` : '$' + v.toPrecision(3);
};
const age = t => {
  if (!t) return '?';
  const m = (Date.now() - t) / 60000;
  return m < 60 ? `${Math.max(0, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
};

const SORTS = {
  recent: (a, b) => (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0),
  vol: (a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0),
  ch5: (a, b) => (b.priceChange?.m5 || 0) - (a.priceChange?.m5 || 0),
  mcap: (a, b) => (b.marketCap || b.fdv || 0) - (a.marketCap || a.fdv || 0),
  txns: (a, b) => (b.txns?.h1?.buys || 0) + (b.txns?.h1?.sells || 0) - (a.txns?.h1?.buys || 0) - (a.txns?.h1?.sells || 0),
};

export function initMarket({ $, getEngine, getSettings, toast, dialog, addLog }) {
  let view = 'new';
  let sort = 'recent';
  let pairs = [];          // paires affichées
  let lastPrice = new Map();
  let timer = null;
  let loading = false;
  let query = '';

  const root = $('#tab-market');
  root.innerHTML = `
    <div class="mk-tabs" id="mkTabs">
      ${[['new', 'Nouveaux'], ['trend', 'Tendance'], ['boost', 'Boostés'], ['bot', 'Vus par le bot'], ['search', 'Recherche']]
        .map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}
    </div>
    <div class="row mk-ctrl">
      <input id="mkSearch" type="search" placeholder="Nom, symbole ou adresse…" autocomplete="off" autocapitalize="off" hidden>
      <select id="mkSort">
        <option value="recent">Plus récents</option><option value="vol">Volume 24 h</option>
        <option value="ch5">Hausse 5 min</option><option value="mcap">Market cap</option><option value="txns">Transactions 1 h</option>
      </select>
      <span class="small muted" id="mkInfo"></span>
    </div>
    <div id="mkList"></div>`;

  const list = root.querySelector('#mkList');
  const info = root.querySelector('#mkInfo');
  const search = root.querySelector('#mkSearch');

  root.querySelector('#mkTabs').onclick = e => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    view = b.dataset.v;
    pairs = [];
    paint();
    refresh(true);
  };
  root.querySelector('#mkSort').onchange = e => { sort = e.target.value; paint(); };
  let deb;
  search.oninput = () => { clearTimeout(deb); deb = setTimeout(() => { query = search.value.trim(); refresh(true); }, 450); };
  list.onclick = e => {
    const row = e.target.closest('[data-mint]');
    if (row) openToken(pairs.find(p => p.baseToken.address === row.dataset.mint));
  };

  async function refresh(force = false) {
    if (loading && !force) return;
    loading = true;
    const v = view;
    try {
      let errors = [];
      let next;
      if (v === 'search') {
        next = query.length >= 2 ? await searchPairs(query) : [];
      } else if (v === 'bot') {
        const eng = getEngine();
        next = eng ? eng.radar.map(r => r.pair) : [];
      } else {
        const r = await marketList(v);
        errors = r.errors;
        next = [...(await fetchPairs(r.mints, { ttlMs: 4000 })).values()];
      }
      if (v !== view) return;
      pairs = next;
      info.textContent = `${pairs.length} tokens · ${new Date().toLocaleTimeString('fr-FR')}${errors.length ? ' · source partielle' : ''}`;
      if (errors.length) addLog({ t: Date.now(), svc: 'dex', level: 'warn', msg: `Marché : ${errors[0]}` });
      paint();
    } catch (e) {
      info.textContent = `Erreur : ${e.message}`;
    } finally {
      loading = false;
    }
  }

  function paint() {
    root.querySelectorAll('#mkTabs button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    search.hidden = view !== 'search';
    if (view === 'search' && !search.hidden && !query) setTimeout(() => search.focus(), 50);
    const rows = view === 'bot' && sort === 'recent' ? [...pairs] : [...pairs].sort(SORTS[sort]);
    if (!rows.length) {
      list.innerHTML = `<p class="muted small center" style="padding:24px">${view === 'search' ? 'Tape au moins 2 caractères.' : view === 'bot' ? 'Démarre le bot pour voir les tokens qu’il analyse.' : 'Chargement des memecoins en direct…'}</p>`;
      return;
    }
    const eng = getEngine();
    const held = new Set(eng?.positions.map(p => p.mint) || []);
    const radar = new Map((eng?.radar || []).map(r => [r.mint, r]));
    list.innerHTML = rows.map(p => {
      const m = p.baseToken.address;
      const price = parseFloat(p.priceUsd);
      const prev = lastPrice.get(m);
      const flash = prev && price !== prev ? (price > prev ? 'up' : 'down') : '';
      lastPrice.set(m, price);
      const img = p.info?.imageUrl;
      const ch = p.priceChange || {};
      const tx = p.txns?.h1 || {};
      return `<div class="mk-row ${flash}" data-mint="${esc(m)}">
        ${img ? `<img class="mk-img" src="${esc(img)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'mk-img ph',textContent:this.dataset.s}))" data-s="${esc((p.baseToken.symbol || '?').slice(0, 2))}">` : `<div class="mk-img ph">${esc((p.baseToken.symbol || '?').slice(0, 2))}</div>`}
        <div class="mk-main">
          <div class="mk-l1"><b>${esc(p.baseToken.symbol)}</b>${held.has(m) ? ' <span class="tag ok">en position</span>' : ''}<span class="mk-price">${usd(p.priceUsd)}</span></div>
          <div class="mk-l2 small"><span class="muted">${esc(p.dexId)} · ${age(p.pairCreatedAt)}</span>
            <span><span class="${cls(ch.m5)}">5m ${pct(ch.m5)}</span> · <span class="${cls(ch.h1)}">1h ${pct(ch.h1)}</span> · <span class="${cls(ch.h24)}">24h ${pct(ch.h24)}</span></span></div>
          <div class="mk-l3 small muted">MC $${k(p.marketCap || p.fdv || 0)} · Liq ${p.liquidity?.usd ? '$' + k(p.liquidity.usd) : 'courbe'} · Vol $${k(p.volume?.h24 || 0)} · ${tx.buys || 0}A/${tx.sells || 0}V 1h</div>
          ${view === 'bot' && radar.get(m) ? radarTags(radar.get(m)) : ''}
        </div>
      </div>`;
    }).join('');
  }

  function radarTags(r) {
    const col = r.fails.length ? 'var(--red)' : r.score >= getSettings().minScore ? 'var(--green)' : 'var(--amber)';
    return `<div class="small"><b style="color:${col}">score ${r.score}</b> <span class="muted">· ${esc(r.stage)}</span></div>
      <div class="tags">${r.reasons.map(x => `<span class="tag ok">${esc(x)}</span>`).join('')}${r.fails.map(x => `<span class="tag ko">${esc(x)}</span>`).join('')}</div>`;
  }

  async function openToken(p) {
    if (!p) return;
    const s = getSettings();
    const mc = marketCheck(p, s);
    const mint = p.baseToken.address;
    const html = `
      <div class="small muted" style="word-break:break-all">${esc(p.baseToken.name)} · ${esc(mint)}</div>
      <iframe class="chart" src="${esc(dexChartEmbed(p.pairAddress, p.chainId))}" title="Graphique" loading="lazy"></iframe>
      <div class="row between small"><span>Score bot <b>${mc.score}</b>/100</span><span class="${mc.pass ? 'pos' : 'neg'}">${mc.pass ? 'passe les filtres' : 'hors filtres'}</span></div>
      <div class="tags">${mc.reasons.map(x => `<span class="tag ok">${esc(x)}</span>`).join('')}${mc.fails.map(x => `<span class="tag ko">${esc(x)}</span>`).join('')}</div>
      <div id="tkRug" class="small muted" style="margin-top:8px">RugCheck : analyse…</div>
      <div class="row" style="margin-top:10px">
        <input id="tkAmt" type="text" inputmode="decimal" value="${esc(s.tradeSol)}" style="width:90px"> <span>SOL</span>
        <button type="button" class="btn primary" id="tkBuy" style="flex:1;margin:0">Acheter (${s.mode === 'live' ? 'RÉEL' : 'simulation'})</button>
      </div>
      <p class="small muted">Après l’achat, le bot gère la sortie automatiquement (TP, stop loss, trailing, anti-rug).</p>
      <div class="row"><a class="btn small" href="${esc(p.url)}" target="_blank" rel="noopener">DexScreener ↗</a>
        ${p.chainId && p.chainId !== 'solana' ? '' : `<a class="btn small" href="https://rugcheck.xyz/tokens/${esc(mint)}" target="_blank" rel="noopener">RugCheck ↗</a>`}</div>`;
    const done = dialog(`${p.baseToken.symbol} · ${usd(p.priceUsd).replace(/<\/?sub>/g, '')}`, html);
    document.getElementById('tkBuy').onclick = async () => {
      const amt = parseFloat(String(document.getElementById('tkAmt').value).replace(',', '.'));
      if (!(amt > 0)) return toast('Montant invalide');
      const btn = document.getElementById('tkBuy');
      btn.disabled = true; btn.textContent = 'Achat en cours…';
      try {
        await getEngine().manualBuy(p, amt);
        toast(`Acheté ${p.baseToken.symbol} ✓`);
        document.getElementById('dlg').close();
      } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Réessayer'; }
    };
    addLog({ t: Date.now(), svc: 'tv', level: 'info', msg: `Graphique ${p.baseToken.symbol} ouvert` });
    if (p.chainId && p.chainId !== 'solana') {
      const el = document.getElementById('tkRug');
      if (el) el.textContent = `Chaîne ${p.chainId} : anti-rug GoPlus appliqué par le bot au moment de l’achat (simulation seulement).`;
      return done;
    }
    try {
      const v = rugcheckVerdict(await rugcheckSummary(mint), s);
      const el = document.getElementById('tkRug');
      if (el) { el.className = 'small ' + (v.pass ? 'pos' : 'neg'); el.textContent = `${v.pass ? '✓' : '✗'} ${v.label}${v.fails.length ? ' — ' + v.fails.join(', ') : ''}`; }
      addLog({ t: Date.now(), svc: 'rug', level: v.pass ? 'ok' : 'warn', msg: `${p.baseToken.symbol} : ${v.label}` });
    } catch (e) {
      const el = document.getElementById('tkRug');
      if (el) el.textContent = `RugCheck indisponible (${e.message})`;
    }
    return done;
  }

  return {
    show() { paint(); refresh(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh(); }, 12000); },
    hide() { clearInterval(timer); timer = null; },
  };
}
