// Écran « Connexion de ton bot » + tuiles d'état des services.
import { checks, phantomProvider, openInPhantomLink } from './services.js';
import { Rpc } from './trader.js';

const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;

export const SERVICES = {
  phantom: { name: 'Phantom', sub: 'Wallet & fonds', color: '#8b7cf6',
    icon: svg('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.3" fill="currentColor"/><path d="M7 6V5a2 2 0 0 1 2-2h8"/>') },
  tv: { name: 'TradingView', sub: 'Graphiques & signaux', color: '#3b82f6',
    icon: svg('<path d="M7 3v4M7 15v6M17 3v8M17 17v4"/><rect x="5" y="7" width="4" height="8" rx="1" fill="currentColor"/><rect x="15" y="11" width="4" height="6" rx="1" fill="currentColor"/>') },
  dex: { name: 'DexScreener', sub: 'Scan des nouveaux pools', color: '#a3b1c2',
    icon: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/><path d="M7 12l2.2-2.4 2 1.8L14 8"/>') },
  rug: { name: 'RugCheck', sub: 'Analyse anti-rug', color: '#34d399',
    icon: svg('<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>') },
};
export const ORDER = ['tv', 'phantom', 'dex', 'rug'];

const BOT_SVG = `
<svg class="mascot" viewBox="0 0 120 150" aria-hidden="true">
  <ellipse class="shadow" cx="60" cy="142" rx="26" ry="5"/>
  <g class="legs"><path class="leg l" d="M50 100 L46 132 L54 132"/><path class="leg r" d="M70 100 L74 132 L82 132"/></g>
  <g class="body">
    <path class="arm l" d="M28 72 L12 92"/><path class="arm r" d="M92 72 L108 92"/>
    <circle cx="60" cy="64" r="36" fill="url(#g)"/>
    <circle cx="60" cy="64" r="36" fill="none" stroke="#bbf7d0" stroke-opacity=".35" stroke-width="2"/>
    <g class="eyes"><rect x="46" y="52" width="8" height="18" rx="4"/><rect x="66" y="52" width="8" height="18" rx="4"/></g>
    <path class="smile" d="M50 80 Q60 88 70 80" fill="none" stroke="#052e16" stroke-width="3" stroke-linecap="round"/>
    <path d="M60 28 V16" stroke="#86efac" stroke-width="3" stroke-linecap="round"/><circle class="antenna" cx="60" cy="13" r="4"/>
  </g>
  <defs><radialGradient id="g" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#86efac"/><stop offset=".55" stop-color="#22c55e"/><stop offset="1" stop-color="#15803d"/></radialGradient></defs>
</svg>`;

export const status = {
  dex: { state: 'idle', detail: '' }, rug: { state: 'idle', detail: '' },
  tv: { state: 'idle', detail: '' }, phantom: { state: 'idle', detail: '' },
};

function withTimeout(p, ms = 9000) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('délai dépassé')), ms))]);
}

async function checkPhantom(settings, onAddress) {
  const p = phantomProvider();
  if (p) {
    try {
      const r = await p.connect({ onlyIfTrusted: true });
      const addr = r.publicKey.toString();
      onAddress(addr);
      return { state: 'ok', detail: `Connecté · ${short(addr)}` };
    } catch {
      return { state: 'action', detail: 'Phantom détecté : touche « Connecter »' };
    }
  }
  if (settings.phantomAddress) {
    try {
      const b = await new Rpc(settings.rpcUrl).solBalance(settings.phantomAddress);
      return { state: 'ok', detail: `Adresse liée · ${short(settings.phantomAddress)} · ${b.toFixed(3)} SOL` };
    } catch {
      return { state: 'ok', detail: `Adresse liée · ${short(settings.phantomAddress)}` };
    }
  }
  return { state: 'action', detail: 'Non lié : ouvre RugSniper dans Phantom ou colle ton adresse' };
}

export const short = a => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '');

/** Lance l'animation de connexion et les vrais tests. Résout quand l'utilisateur entre dans l'app. */
export function runConnectScreen({ settings, onAddress, onLog, onConnectPhantom }) {
  const root = document.getElementById('connect');
  root.hidden = false;
  root.innerHTML = `
    <div class="cx-top">
      <div class="cx-kicker">CLÉ CHIFFRÉE · AES-256</div>
      <h1>Connexion de ton bot</h1>
      <div class="cx-sub" id="cxSub">Initialisation…</div>
    </div>
    <div class="cx-tiles">${ORDER.map(id => `
      <div class="cx-tile" id="cx-${id}" style="--c:${SERVICES[id].color}">
        <div class="cx-ico">${SERVICES[id].icon}</div>
        <div class="cx-name">${SERVICES[id].name}</div>
        <div class="cx-desc">${SERVICES[id].sub}</div>
      </div>`).join('')}
    </div>
    <div class="cx-stage">${BOT_SVG}<div class="cx-bar"><i id="cxBar"></i></div></div>
    <div class="cx-results" id="cxResults"></div>
    <div class="cx-actions" id="cxActions"><button class="btn ghost" id="cxSkip">Passer</button></div>`;

  const sub = root.querySelector('#cxSub');
  const bar = root.querySelector('#cxBar');
  let done = 0;
  let skipped = false;

  return new Promise(resolve => {
    const enter = () => { root.classList.add('leaving'); setTimeout(() => { root.hidden = true; root.classList.remove('leaving'); }, 350); resolve(); };
    root.querySelector('#cxSkip').onclick = () => { skipped = true; enter(); };

    const set = (id, st) => {
      status[id] = st;
      const tile = root.querySelector('#cx-' + id);
      tile.dataset.state = st.state;
      tile.querySelector('.cx-desc').textContent = st.state === 'connecting' ? 'Connexion…' : st.state === 'ok' ? '✓ Connecté' : st.state === 'action' ? 'À lier' : st.state === 'ko' ? '✗ Échec' : SERVICES[id].sub;
    };

    const steps = [
      ['dex', () => checks.dex()],
      ['rug', () => checks.rug()],
      ['tv', () => checks.tv()],
      ['phantom', null],
    ];

    (async () => {
      for (const [id, fn] of steps) {
        if (skipped) break;
        set(id, { state: 'connecting', detail: '' });
        sub.textContent = `Connexion à ${SERVICES[id].name}…`;
        let st;
        try {
          st = fn ? { state: 'ok', detail: await withTimeout(fn()) } : await checkPhantom(settings, onAddress);
        } catch (e) {
          st = { state: 'ko', detail: e.message };
        }
        await new Promise(r => setTimeout(r, 450)); // laisse voir l'animation
        set(id, st);
        onLog?.({ t: Date.now(), svc: id, level: st.state === 'ok' ? 'ok' : st.state === 'ko' ? 'err' : 'warn', msg: `Connexion : ${st.detail}` });
        done++;
        bar.style.width = `${(done / steps.length) * 100}%`;
      }
      if (skipped) return;
      const okCount = Object.values(status).filter(s => s.state === 'ok').length;
      sub.textContent = okCount === 4 ? 'Tout est connecté ✓' : `${okCount}/4 services connectés`;
      root.classList.add('ready');
      const results = () => { root.querySelector('#cxResults').innerHTML = ORDER.map(id => `
        <div class="cx-row" data-state="${status[id].state}">
          <span class="dot"></span><b>${SERVICES[id].name}</b><span class="muted small">${escapeHtml(status[id].detail)}</span>
        </div>`).join(''); };
      results();
      const acts = root.querySelector('#cxActions');
      const pState = status.phantom.state;
      acts.innerHTML = `
        ${pState === 'action' && phantomProvider() ? '<button class="btn" id="cxPh">Connecter Phantom</button>' : ''}
        ${pState === 'action' && !phantomProvider() ? `<a class="btn" href="${openInPhantomLink()}">Ouvrir dans Phantom</a>` : ''}
        <button class="btn primary" id="cxGo">Lancer RugSniper →</button>`;
      acts.querySelector('#cxGo').onclick = enter;
      const ph = acts.querySelector('#cxPh');
      if (ph) ph.onclick = async () => {
        try {
          const addr = await onConnectPhantom();
          set('phantom', { state: 'ok', detail: `Connecté · ${short(addr)}` });
          results();
          ph.remove();
        } catch (e) { sub.textContent = e.message; }
      };
    })();
  });
}

/** Tuiles compactes sur l'onglet Bot : état + nombre d'actions + dernière action. */
export function renderStrip(el, logs, filter) {
  el.innerHTML = ORDER.map(id => {
    const mine = logs.filter(l => l.svc === id);
    const st = status[id].state;
    return `<button class="svc ${filter === id ? 'sel' : ''}" data-svc="${id}" data-state="${st}" style="--c:${SERVICES[id].color}">
      <span class="svc-ico">${SERVICES[id].icon}</span>
      <span class="svc-name">${SERVICES[id].name}</span>
      <span class="svc-n">${mine.length} action${mine.length > 1 ? 's' : ''}</span>
    </button>`;
  }).join('');
}

export const svcChip = id => {
  const s = SERVICES[id];
  return s ? `<span class="chip" style="--c:${s.color}" title="${s.name}">${s.icon}</span>` : '<span class="chip bot">🎯</span>';
};

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
