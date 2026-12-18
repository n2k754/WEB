/* RugSniper — vue « cerveau ». Chaque marché suivi par le bot est un neurone.
   Données : SSE /events (même état que la vue experte) ; actions : POST /api/<nom>. Aucune dépendance. */
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = u => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : '#');   // jamais de javascript: venu d'un flux
// Liens d'un memecoin Solana : Padre (terminal de trading) et pump.fun. Adresse vérifiée (base58) avant d'entrer dans l'URL.
const isMint = m => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(m || ''));
const padreLink = m => link(String(S?.settings?.padreUrl || 'https://trade.padre.gg/trade/solana/{mint}').replace('{mint}', m));
const pumpLink = m => link(`https://pump.fun/coin/${m}`);
const fmt = (n, d = 2) => (n == null || !Number.isFinite(+n) ? '—' : (+n).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = n => (n == null ? '—' : n >= 1e6 ? `${fmt(n / 1e6, 2)} M$` : n >= 1e3 ? `${fmt(n / 1e3, 1)} k$` : `${fmt(n, 0)} $`);
const sgn = (n, d = 2) => (n > 0 ? '+' : '') + fmt(n, d);
const cls = n => (n > 0 ? 'pos' : n < 0 ? 'neg' : 'muted');
const ago = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? `${s | 0} s` : s < 3600 ? `${(s / 60) | 0} min` : s < 86400 ? `${(s / 3600) | 0} h` : `${(s / 86400) | 0} j`; };
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
Object.defineProperty(HTMLElement.prototype, 'html', { set(h) { if (this._h !== h) { this._h = h; this.innerHTML = h; } } });
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ------------------------------------------------------------------ marchés
const MARKETS = [
  { id: 'sol', ico: '🚀', name: 'Memecoins Solana', sub: 'pump.fun en temps réel · achat et vente automatiques', what: 'memecoins Solana' },
  { id: 'multi', ico: '🌐', name: 'Memecoins multi-chaînes', sub: 'Solana, Base, BNB, Ethereum… · réel : Solana seulement', what: 'memecoins sur 8 blockchains' },
  { id: 'stocks', ico: '📈', name: 'Actions US', sub: 'Day trading Nasdaq / NYSE · simulation par défaut', what: 'actions américaines' },
  { id: 'forex', ico: '💱', name: 'Forex', sub: 'Stratégie Double Structure · analyse, aucun ordre', what: 'paires de devises' },
];
const isCrypto = m => m === 'sol' || m === 'multi';

// Familles de neurones : couleur, distance au centre (0 = noyau de décision, 1 = bord du cerveau)
const CAT = {
  pos: { c: '#2bff88', ring: [0.14, 0.28] },
  go: { c: '#22d3ee', ring: [0.28, 0.55] },
  wait: { c: '#facc15', ring: [0.5, 0.78] },
  no: { c: '#5b6385', ring: [0.6, 0.98] },
  risk: { c: '#ff4d6d', ring: [0.6, 0.98] },
};
const LEGEND = {
  crypto: { pos: 'Acheté', go: 'Prometteur', wait: 'En observation', no: 'Écarté', risk: 'Danger / arnaque' },
  stocks: { pos: 'Position ouverte', go: 'Cassure : ordre en route', wait: 'En observation', no: 'Ignoré' },
  forex: { pos: 'Trade simulé en cours', go: 'Signal VALIDÉ', wait: 'À attendre', no: 'Invalidé' },
};
// Étapes du moteur memecoins → famille + explication en français simple
const STAGES = {
  'acheté': ['go', 'Acheté par le bot.'],
  candidat: ['go', 'Prometteur : il passe tous les filtres, le bot peut l’acheter.'],
  confirmation: ['wait', 'Presque prêt : le bot attend que le prix confirme.'],
  'attend un repli': ['wait', 'Bon token, mais il est monté trop vite : le bot attend un petit repli.'],
  'analyse technique…': ['wait', 'Le bot lit le graphique avant de décider.'],
  'vérif en attente': ['wait', 'Vérification anti-arnaque en cours.'],
  'pas le meilleur': ['wait', 'Bon, mais un autre token est meilleur en ce moment.'],
  'prix non confirmé': ['wait', 'Le prix n’est pas encore confirmé : le bot attend.'],
  'simulation seulement': ['wait', 'Blockchain suivie en simulation seulement (le réel trade Solana).'],
  'anti-rug ✗': ['risk', 'Dangereux : la vérification anti-arnaque a échoué.'],
  'chute en cours': ['risk', 'Le prix est en train de s’effondrer : on n’y touche pas.'],
  'créateur vendeur': ['risk', 'Le créateur vend ses tokens : danger.'],
  'qualité ✗': ['no', 'Écarté : pas assez solide (liquidité, acheteurs, répartition).'],
  'technique ✗': ['no', 'Écarté : le graphique est mauvais.'],
  'timing ✗': ['no', 'Écarté : mauvais moment pour entrer.'],
  'cerveau ✗': ['no', 'Écarté : trop risqué d’après les trades passés du bot.'],
  'garde-fou ⛔': ['no', 'Bloqué par un garde-fou (limite de pertes ou de positions).'],
  'gain/risque insuffisant': ['no', 'Écarté : le gain possible ne vaut pas le risque.'],
  'prix déjà parti': ['no', 'Trop tard : le prix est déjà parti.'],
  filtré: ['no', 'Écarté dès le premier tri.'],
};
const STOCK_STATES = {
  triggered: ['go', 'Cassure détectée : le bot prépare un ordre (stop et objectif inclus).', 85],
  waiting: ['wait', null, 62],
  range: ['wait', 'Le bot mesure la zone des 15 premières minutes de la séance.', 48],
  stale: ['no', 'Données trop anciennes : en attente de nouveaux prix.', 20],
  'ignoré': ['no', null, 15],
  erreur: ['no', null, 10],
};
const FX = { 'VALIDÉ': 'go', 'À ATTENDRE': 'wait', 'INVALIDÉ': 'no', 'INDÉTERMINABLE': 'no' };

// ------------------------------------------------------------------ état et API
let S = null;               // dernier état du serveur
let sel = null;             // neurone sélectionné (id)
let hover = null;
let busy = false;
const legendKey = () => (isCrypto(S?.market?.id) ? 'crypto' : S?.market?.id || 'crypto');

function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
async function api(name, body = {}) {
  const r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rugsniper': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!j.ok) throw new Error(j.error || 'Erreur');
  return j;
}
async function act(name, body, ok) {
  if (busy) return;
  busy = true; render();
  try { await api(name, body); if (ok) toast(ok); } catch (e) { toast(`⚠ ${e.message}`, 6000); } finally { busy = false; render(); }
}

// ------------------------------------------------------------------ neurones à partir de l'état
function buildNodes() {
  const m = S.market.id, out = [];
  if (isCrypto(m)) {
    const held = new Set(S.positions.map(p => p.mint));
    const rad = new Map(S.radar.map(r => [r.mint, r]));
    for (const p of S.positions) out.push({ id: p.mint, label: p.sym, cat: 'pos', score: 100, act: 0.9, pnl: p.pnlPct, p, r: rad.get(p.mint), kind: p.hunt === 'launch' ? 'snipe' : p.hunt || 'new', launch: p.hunt === 'launch' });
    for (const r of S.radar) {
      if (held.has(r.mint)) continue;
      let [cat, txt] = STAGES[r.stage] || [/✗|⛔/.test(r.stage) ? 'no' : 'wait', r.stage];
      if (cat !== 'risk' && (r.fails || []).some(f => /créateur a vendu|honeypot|arnaque|rug/i.test(f))) cat = 'risk';
      out.push({ id: r.mint, label: r.sym, cat, score: r.score || 0, act: Math.min(1, Math.log10((r.vol5 || 0) + 1) / 5), txt, r, kind: r.kind === 'launch' ? 'snipe' : r.kind || 'new', launch: r.kind === 'launch' });
    }
  } else if (m === 'stocks') {
    const st = S.stocks || {};
    const held = new Set((st.positions || []).map(p => p.symbol));
    for (const p of st.positions || []) {
      const pnl = p.price && p.entry ? (p.price / p.entry - 1) * 100 : 0;
      out.push({ id: `s:${p.symbol}`, label: p.symbol, cat: 'pos', score: 100, act: 0.8, pnl, sp: p });
    }
    for (const w of st.watch || []) {
      if (held.has(w.sym)) continue;
      const [cat, txt, score] = STOCK_STATES[w.state] || ['no', null, 15];
      out.push({ id: `s:${w.sym}`, label: w.sym, cat, score, act: cat === 'go' ? 0.9 : cat === 'wait' ? 0.45 : 0.1, txt: txt || w.why || w.state, sw: w });
    }
  } else {
    const ds = S.ds || {};
    const open = new Map((ds.sim?.trades || []).filter(x => x.status === 'open').map(x => [x.pair, x]));
    for (const r of ds.rows || []) {
      const ok = (r.checks || []).filter(c => c.ok).length, n = (r.checks || []).length || 1;
      const t = open.get(r.pair);
      out.push({ id: `f:${r.pair}`, label: r.pair, cat: t ? 'pos' : FX[r.decision] || 'no', score: Math.round((ok / n) * 100), act: t ? 0.8 : r.decision === 'VALIDÉ' ? 0.9 : r.decision === 'À ATTENDRE' ? 0.45 : 0.12, txt: r.why, fx: r, ft: t });
    }
  }
  return out;
}

// ------------------------------------------------------------------ géométrie du cerveau (vu de dessus, deux hémisphères)
const cv = $('#brain');
const g2 = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, B = null, bg = null;
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function geometry() {
  DPR = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const RY = H * 0.43, RX = Math.min(W * 0.45, RY * 1.32), cx = W / 2, cy = H / 2 + 2, gap = Math.max(4, RX * 0.022);
  const hemi = s => {
    const p = new Path2D(), N = 160, hw = RX / 2;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2, ex = Math.cos(t), ey = Math.sin(t);
      const wob = 1 + 0.014 * Math.sin(t * 15 + s) + 0.008 * Math.sin(t * 37);
      const front = ey < 0 ? 1 - 0.13 * -ey : 1 + 0.02 * ey;               // lobe frontal plus étroit (en haut)
      const dx = (s * ex > 0 ? 1.5 : 0.5) * hw * ex * front * wob;
      const x = cx + s * (gap + hw * 0.5) + dx, y = cy + ey * RY * (ey < 0 ? 1.03 : 0.95) * wob;
      i ? p.lineTo(x, y) : p.moveTo(x, y);
    }
    p.closePath();
    return p;
  };
  B = { cx, cy, RX, RY, gap, L: hemi(-1), R: hemi(1) };
  bg = paintBrain();
  for (const n of nodes.values()) { place(n); n.x = n.tx; n.y = n.ty; }
}

// Fond fixe : hémisphères, circonvolutions, lueur (dessiné une fois par taille d'écran)
function paintBrain() {
  const off = document.createElement('canvas');
  off.width = cv.width; off.height = cv.height;
  const c = off.getContext('2d');
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const { cx, cy, RX, RY } = B;
  for (const [s, p] of [[-1, B.L], [1, B.R]]) {
    c.save();
    c.shadowColor = 'rgba(167,139,250,.55)'; c.shadowBlur = 30;
    const gr = c.createRadialGradient(cx + s * RX * 0.45, cy - RY * 0.15, 10, cx + s * RX * 0.45, cy, RX * 0.8);
    gr.addColorStop(0, 'rgba(70,52,140,.42)'); gr.addColorStop(1, 'rgba(18,16,46,.55)');
    c.fillStyle = gr; c.fill(p);
    c.restore();
    c.save(); c.clip(p);
    const r = rng(s > 0 ? 7 : 3);
    c.lineCap = 'round';
    for (let k = 0; k < 70; k++) {             // circonvolutions : chemins sinueux
      let x = cx + s * (B.gap + r() * RX), y = cy + (r() * 2 - 1) * RY, a = r() * Math.PI * 2;
      const seg = 6 + ((r() * 10) | 0), len = RX * (0.03 + r() * 0.03);
      c.beginPath(); c.moveTo(x, y);
      for (let i = 0; i < seg; i++) { a += (r() - 0.5) * 1.9; const nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len; c.quadraticCurveTo(x + Math.cos(a + 0.8) * len * 0.6, y + Math.sin(a + 0.8) * len * 0.6, nx, ny); x = nx; y = ny; }
      c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = 5; c.stroke();
      c.strokeStyle = 'rgba(190,170,255,.08)'; c.lineWidth = 2; c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(190,170,255,.35)'; c.lineWidth = 1.6; c.stroke(p);
  }
  return off;
}

// Lueur pré-dessinée par couleur (plus rapide que shadowBlur sur 200 neurones)
const glows = {};
function glow(col) {
  if (glows[col]) return glows[col];
  const o = document.createElement('canvas'); o.width = o.height = 64;
  const c = o.getContext('2d'), gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, col + 'cc'); gr.addColorStop(0.35, col + '44'); gr.addColorStop(1, col + '00');
  c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  return (glows[col] = o);
}

// ------------------------------------------------------------------ neurones vivants
const nodes = new Map();      // id → neurone (garde sa position entre deux mises à jour)
let edges = [];               // synapses [a, b]
const spikes = [];            // influx qui voyagent le long des synapses
const waves = [];             // ondes de choc (achat / vente)
const hub = { x: 0, y: 0, flash: 0 };
let energy = 0.4;             // 1 = bot en marche, ~0.35 = en pause (le cerveau « dort »)

function radius(n) { return n.cat === 'pos' ? 12 + Math.min(6, Math.abs(n.pnl || 0) / 8) : (n.cat === 'no' ? 2.6 : 3.4) + (n.score / 100) * 7.5; }
function place(n) {
  const r = rng(hash(n.id)), [lo, hi] = CAT[n.cat].ring;
  const a = r() * Math.PI * 2, k = 0.55 * (1 - n.score / 100) + 0.45 * r();
  let rn = lo + (hi - lo) * k;
  const { cx, cy, RX, RY, gap } = B;
  const sx = Math.cos(a) >= 0 ? 1 : -1;
  g2.setTransform(DPR, 0, 0, DPR, 0, 0);       // isPointInPath : chemin en px CSS, point en px écran
  for (let i = 0; i < 12; i++) {
    let x = cx + Math.cos(a) * rn * RX, y = cy + Math.sin(a) * rn * RY;
    const rad = radius(n);
    if (Math.abs(x - cx) < gap + rad + 3) x = cx + sx * (gap + rad + 3 + r() * 8);
    if (g2.isPointInPath(sx > 0 ? B.R : B.L, x * DPR, y * DPR) || i === 11) { n.tx = x; n.ty = y; break; }
    rn *= 0.9;
  }
  n.dend = n.dend || Array.from({ length: 4 + ((r() * 3) | 0) }, () => [r() * Math.PI * 2, 1.6 + r() * 1.4, (r() - 0.5) * 0.9]);
}

let first = true;
function sync() {
  const list = buildNodes();
  const seen = new Set();
  for (const d of list) {
    seen.add(d.id);
    let n = nodes.get(d.id);
    if (!n) {
      n = { ...d, born: performance.now(), flash: 0.8, a: 0 };
      nodes.set(d.id, n);
      place(n);
      n.x = first ? n.tx : B.cx; n.y = first ? n.ty : B.cy;       // un nouveau neurone naît du noyau
    } else {
      const was = n.cat;
      Object.assign(n, { p: undefined, r: undefined, sp: undefined, sw: undefined, fx: undefined, ft: undefined, pnl: undefined, txt: undefined }, d, { dying: 0 });
      if (was !== n.cat) { place(n); n.flash = 1; if (n.cat === 'pos' && !first) bang(n, `🧠 Achat : ${n.label}`); }
    }
  }
  for (const n of nodes.values()) {
    if (seen.has(n.id) || n.dying) continue;
    n.dying = performance.now();
    if (n.cat === 'pos' && !first) bang(n, `💰 Vente : ${n.label}${n.pnl != null ? ` (${sgn(n.pnl, 1)} %)` : ''}`);
  }
  // Synapses : chaque neurone se relie à ses 2 voisins les plus proches ; les meilleurs au noyau
  const alive = [...nodes.values()].filter(n => !n.dying);
  const set = new Set(); edges = [];
  for (const a of alive) {
    const near = alive.filter(b => b !== a).map(b => [b, (b.tx - a.tx) ** 2 + (b.ty - a.ty) ** 2]).sort((x, y) => x[1] - y[1]).slice(0, 2);
    for (const [b] of near) { const k = a.id < b.id ? a.id + b.id : b.id + a.id; if (!set.has(k)) { set.add(k); edges.push([a, b]); } }
    if (a.cat === 'pos' || a.cat === 'go') edges.push([a, hub]);
  }
  first = false;
}
function bang(n, msg) { waves.push({ x: n.x, y: n.y, t: performance.now(), c: n.cat === 'pos' ? CAT.pos.c : '#fff' }); toast(msg); }

// ------------------------------------------------------------------ animation
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!B) { requestAnimationFrame(frame); return; }
  const on = !!S?.market?.on;
  energy += ((on ? 1 : 0.35) - energy) * Math.min(1, dt * 1.5);
  hub.x = B.cx; hub.y = B.cy;

  const list = [...nodes.values()];
  // déplacement doux vers la place cible + écartement des neurones qui se chevauchent
  for (const n of list) {
    n.x += (n.tx - n.x) * Math.min(1, dt * 2.5); n.y += (n.ty - n.y) * Math.min(1, dt * 2.5);
    n.flash = Math.max(0, n.flash - dt * 1.4);
    n.a = n.dying ? Math.max(0, 1 - (now - n.dying) / 900) : Math.min(1, (now - n.born) / 700);
    if (n.dying && n.a <= 0) { nodes.delete(n.id); if (sel === n.id) { sel = null; renderDetail(); } }
  }
  for (let i = 0; i < list.length; i++) {
    const a = list[i], ra = radius(a);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j], dx = b.x - a.x, dy = b.y - a.y, min = ra + radius(b) + 6, d2 = dx * dx + dy * dy;
      if (d2 < min * min && d2 > 0.01) { const d = Math.sqrt(d2), push = (min - d) * 0.25 / d; a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push; }
    }
  }
  // influx électriques : plus un marché est actif, plus son neurone « tire »
  if (!reduced && edges.length) {
    for (const [a, b] of edges) {
      if (a === hub || a.dying) continue;
      const rate = (a.cat === 'no' ? 0.04 : 0.12 + a.act * 0.9) * energy ** 3 * (b === hub ? 1.6 : 1);
      if (Math.random() < rate * dt && spikes.length < 260) {
        const back = b !== hub && Math.random() < 0.5;
        spikes.push({ a: back ? b : a, b: back ? a : b, t: 0, v: 0.6 + Math.random() * 0.8, c: CAT[(back ? b : a).cat]?.c || '#fff' });
        (back ? b : a).flash = Math.max((back ? b : a).flash, 0.5);
      }
    }
  }
  for (let i = spikes.length - 1; i >= 0; i--) {
    const s = spikes[i]; s.t += dt * s.v;
    if (s.t >= 1) { s.b.flash = Math.max(s.b.flash || 0, 0.7); spikes.splice(i, 1); }
  }

  // ---- dessin
  const c = g2;
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
  c.globalAlpha = 0.55 + 0.45 * energy; c.drawImage(bg, 0, 0); c.globalAlpha = 1;
  c.setTransform(DPR, 0, 0, DPR, 0, 0);

  // synapses
  c.lineWidth = 1;
  for (const [a, b] of edges) {
    const al = Math.min(a.a ?? 1, b.a ?? 1) * (b === hub ? 0.32 : 0.14) * (0.5 + 0.5 * energy);
    if (al <= 0.01) continue;
    const col = CAT[a.cat]?.c || '#fff';
    c.strokeStyle = col + Math.round(al * 255).toString(16).padStart(2, '0');
    const mx = (a.x + b.x) / 2 + (a.y - b.y) * 0.12, my = (a.y + b.y) / 2 + (b.x - a.x) * 0.12;
    c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(mx, my, b.x, b.y); c.stroke();
  }
  // influx
  for (const s of spikes) {
    const { a, b, t } = s, mx = (a.x + b.x) / 2 + (a.y - b.y) * 0.12, my = (a.y + b.y) / 2 + (b.x - a.x) * 0.12;
    const u = 1 - t, x = u * u * a.x + 2 * u * t * mx + t * t * b.x, y = u * u * a.y + 2 * u * t * my + t * t * b.y;
    c.drawImage(glow(s.c), x - 7, y - 7, 14, 14);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, 1.3, 0, Math.PI * 2); c.fill();
  }
  // ondes de choc
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i], k = (now - w.t) / 1400;
    if (k >= 1) { waves.splice(i, 1); continue; }
    c.strokeStyle = w.c; c.globalAlpha = 1 - k; c.lineWidth = 3 * (1 - k);
    c.beginPath(); c.arc(w.x, w.y, 10 + k * 140, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1;
  }
  // noyau de décision
  const beat = reduced ? 0 : Math.sin(now / (on ? 260 : 900)) * 0.5 + 0.5;
  c.drawImage(glow('#a78bfa'), hub.x - 46, hub.y - 46, 92, 92);
  c.fillStyle = '#e9e3ff'; c.beginPath(); c.arc(hub.x, hub.y, 7 + beat * 2 * energy, 0, Math.PI * 2); c.fill();
  c.font = '700 10px ui-monospace, Menlo, Consolas, monospace'; c.textAlign = 'center';
  c.fillStyle = 'rgba(233,227,255,.85)'; c.fillText(on ? 'DÉCISION' : 'EN PAUSE', hub.x, hub.y + 24);
  if (!nodes.size) {
    c.font = '600 13px Inter, "Segoe UI", system-ui, sans-serif'; c.fillStyle = 'rgba(200,205,235,.75)';
    c.fillText(on ? 'Le cerveau attend ses premières données…' : 'Appuie sur DÉMARRER pour réveiller le cerveau', hub.x, hub.y + 56);
  }

  // neurones
  for (const n of list) {
    if (n.a <= 0) continue;
    const col = n.cat === 'pos' && n.pnl < 0 ? CAT.risk.c : CAT[n.cat].c;
    const r = radius(n) * (0.4 + 0.6 * n.a);
    const fire = reduced ? 0 : n.flash;
    c.globalAlpha = n.a * (n.cat === 'no' ? 0.55 : 1);
    if (n.cat !== 'no' || fire > 0.2) { const gsz = r * (3.2 + fire * 2.5) * (0.6 + 0.4 * energy); c.drawImage(glow(col), n.x - gsz, n.y - gsz, gsz * 2, gsz * 2); }
    // dendrites
    if (r > 3.5) {
      c.strokeStyle = col; c.lineWidth = 1; c.globalAlpha = n.a * 0.4;
      c.beginPath();
      for (const [ang, len, bend] of n.dend) {
        const x1 = n.x + Math.cos(ang) * r * len, y1 = n.y + Math.sin(ang) * r * len;
        c.moveTo(n.x + Math.cos(ang) * r, n.y + Math.sin(ang) * r);
        c.quadraticCurveTo(n.x + Math.cos(ang + bend) * r * len * 0.7, n.y + Math.sin(ang + bend) * r * len * 0.7, x1, y1);
      }
      c.stroke();
      c.globalAlpha = n.a * (n.cat === 'no' ? 0.55 : 1);
    }
    c.fillStyle = col; c.beginPath(); c.arc(n.x, n.y, r, 0, Math.PI * 2); c.fill();
    if (n.kind === 'trend' || n.kind === 'snipe') { c.strokeStyle = n.kind === 'trend' ? '#ff9f43' : '#ff4fd8'; c.lineWidth = 1.6; c.beginPath(); c.arc(n.x, n.y, r + 2.6, 0, Math.PI * 2); c.stroke(); }   // anneau orange : tendance · rose : sniping
    c.fillStyle = 'rgba(255,255,255,.75)'; c.beginPath(); c.arc(n.x - r * 0.3, n.y - r * 0.3, r * 0.35, 0, Math.PI * 2); c.fill();
    if (fire > 0.05) { c.strokeStyle = col; c.lineWidth = 1.5; c.globalAlpha = fire * n.a; c.beginPath(); c.arc(n.x, n.y, r + (1 - fire) * 14, 0, Math.PI * 2); c.stroke(); }
    if (n.id === sel || n.id === hover) {
      c.globalAlpha = 1; c.strokeStyle = '#fff'; c.lineWidth = 2; c.setLineDash([4, 3]);
      c.beginPath(); c.arc(n.x, n.y, r + 6, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
    }
    c.globalAlpha = 1;
  }
  labels(c, list);
  requestAnimationFrame(frame);
}

// Étiquettes : les plus importantes d'abord, jamais l'une sur l'autre
const PRIO = { pos: 0, go: 1, wait: 2, risk: 3, no: 4 };
function labels(c, list) {
  const want = list.filter(n => n.a > 0.3 && (n.id === sel || n.id === hover || n.cat === 'pos' || (n.cat === 'go' && n.score >= 60) || (list.length < 40 && n.cat !== 'no')))
    .sort((a, b) => (b.id === sel || b.id === hover) - (a.id === sel || a.id === hover) || PRIO[a.cat] - PRIO[b.cat] || b.score - a.score);
  const boxes = [[hub.x - 34, hub.y + 12, hub.x + 34, hub.y + 28]];
  c.textAlign = 'center'; c.lineWidth = 3; c.strokeStyle = 'rgba(4,5,12,.92)';
  for (const n of want) {
    const big = n.cat === 'pos';
    const t = big && n.pnl != null ? `${n.label} ${sgn(n.pnl, 1)} %` : n.label;
    c.font = `${big ? 800 : 650} ${big ? 13 : 11}px ui-monospace, Menlo, Consolas, monospace`;
    const w = c.measureText(t).width, r = radius(n), y = n.y - r - 7;
    const box = [n.x - w / 2 - 3, y - (big ? 12 : 10), n.x + w / 2 + 3, y + 3];
    if (n.id !== sel && n.id !== hover && boxes.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    c.globalAlpha = n.a;
    c.strokeText(t, n.x, y);
    c.fillStyle = big ? (n.pnl < 0 ? '#ffb3c0' : '#b9ffd6') : '#fff'; c.fillText(t, n.x, y);
  }
  c.globalAlpha = 1;
}

// ------------------------------------------------------------------ souris
function pick(e) {
  const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  let best = null, bd = Infinity;
  for (const n of nodes.values()) {
    if (n.dying) continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < radius(n) + 9 && d < bd) { bd = d; best = n; }
  }
  return { n: best, x, y };
}
cv.addEventListener('mousemove', e => {
  const { n, x, y } = pick(e), tip = $('#tip');
  hover = n?.id || null;
  if (!n) { tip.classList.remove('show'); return; }
  tip.innerHTML = `<b>${esc(n.label)}</b> · ${esc(LEGEND[legendKey()][n.cat] || '')}<br><span class="muted">${esc(sentence(n))}</span>`;
  tip.style.left = `${Math.min(x + 16, W - 270)}px`; tip.style.top = `${Math.max(8, y - 12)}px`;
  tip.classList.add('show');
});
cv.addEventListener('mouseleave', () => { hover = null; $('#tip').classList.remove('show'); });
cv.addEventListener('click', e => { const { n } = pick(e); sel = n?.id || null; if (n) n.flash = 1; renderDetail(); });

// ------------------------------------------------------------------ textes en français simple
function sentence(n) {
  if (n.p) return `Le bot détient ce token depuis ${ago(n.p.openedAt)} : ${sgn(n.pnl, 1)} %.`;
  if (n.sp) return `Le bot détient ${n.sp.qty} action(s) : ${sgn(n.pnl, 2)} %.`;
  if (n.ft) return `Trade simulé ${n.ft.side === 'sell' ? 'à la vente' : 'à l’achat'} en cours.`;
  if (n.fx) return `${n.fx.decision} — ${n.txt || ''}`;
  return n.txt || '';
}
function verdict(n) {
  const col = n.cat === 'pos' && n.pnl < 0 ? CAT.risk.c : CAT[n.cat].c;
  return `<div class="verdict" style="color:${col}"><span style="color:var(--text)">${esc(sentence(n))}</span></div>`;
}
function scoreBar(n, label = 'Note du cerveau') {
  const col = CAT[n.cat === 'pos' ? 'pos' : n.cat].c;
  return `<small class="muted">${label} : <b style="color:var(--text)">${n.score}/100</b></small><div class="bar2"><i style="width:${n.score}%;background:${col}"></i></div>`;
}
function whyList(ok = [], ko = []) {
  if (!ok.length && !ko.length) return '';
  return `<ul class="why">${ok.slice(0, 5).map(x => `<li class="ok">${esc(x)}</li>`).join('')}${ko.slice(0, 5).map(x => `<li class="ko">${esc(x)}</li>`).join('')}</ul>`;
}

/** Infos X et pump.fun d'un memecoin (compte X, Telegram, site, posts X, créateur, commentaires). */
function socialBox(so) {
  if (!so) return '';
  const m = so.meta, X = so.x, c = so.creator, rows = [];
  const link = (u, t) => (u && /^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t} ↗</a>` : '');
  if (m?.state === 'ok') rows.push([link(m.twitter, 'X'), link(m.telegram, 'Telegram'), link(m.website, 'Site')].filter(Boolean).join(' · ') || '<span class="neg">aucun réseau renseigné</span>');
  else if (m) rows.push(m.state === 'pending' ? 'infos pump.fun en lecture…' : 'infos pump.fun illisibles');
  if (X?.n5 != null) rows.push(`X : <b>${X.n5}</b> posts en 5 min <small class="muted">(${X.prev5} les 5 min d’avant, ${X.n15} sur 15 min)</small>`);
  else if (S.social && !S.social.hasXKey) rows.push('<small class="muted">X : ajoute ta clé API X pour compter les posts qui citent le token</small>');
  if (c?.state === 'ok') rows.push(`Créateur : ${c.coins24h} autre(s) token(s) en 24 h${c.graduated ? ` · ${c.graduated} réussi(s)` : ''}`);
  if (so.replies != null) rows.push(`${so.replies} commentaire(s) sur pump.fun`);
  return rows.length ? `<div class="social"><small class="muted">X et pump.fun</small>${rows.map(x => `<div>${x}</div>`).join('')}</div>` : '';
}

function renderDetail() {
  const box = $('#detail');
  const n = sel && nodes.get(sel);
  if (!S || !n) { box.html = help(); return; }
  if (n.r || n.p) {                                      // memecoin
    const r = n.r || {}, p = n.p;
    box.html = `<h3>Neurone sélectionné</h3>
      <h2>${esc(n.label)}</h2><div class="muted">${esc(r.name || p?.name || '')} · ${esc(r.chain || p?.chain || 'solana')}${r.theme || p?.theme ? ` · ${esc(r.theme || p.theme)}` : ''}</div>
      <div style="margin-top:6px;font-size:13px">${n.kind === 'trend' ? '🔥 <b>Tendance</b> : memecoin déjà établi qui repart (volume qui accélère)' : n.kind === 'snipe' ? (n.launch ? '🚀 <b>Sniping au lancement</b> : jugé dès ses premières secondes sur ses infos pump.fun (X, Telegram, site, créateur)' : '🎯 <b>Sniping</b> : jugé sur le flux pump.fun en direct, dès ses premières secondes') : '🍼 <b>Tout juste sorti</b> : premières minutes'}${r.age != null && r.age < 3 && n.kind === 'snipe' ? ` · ${Math.round(r.age * 60)} s` : r.age != null ? ` · ${r.age >= 2880 ? `${Math.round(r.age / 1440)} j` : r.age >= 120 ? `${Math.round(r.age / 60)} h` : `${Math.round(r.age)} min`}` : ''}</div>
      ${verdict(n)}
      ${p ? '' : scoreBar(n)}
      <div class="facts">${p ? `
        <div><small>Mise</small><b>${fmt(p.solIn, 3)} SOL</b></div>
        <div><small>Valeur actuelle</small><b>${fmt(p.valueSol ?? p.solIn, 3)} SOL</b></div>
        <div><small>Gain / perte</small><b class="${cls(n.pnl)}">${sgn(n.pnl, 1)} %</b></div>
        <div><small>Prix suivi</small><b>${p.priceSrc === 'tape' ? '⚡ en direct' : 'DexScreener'}</b></div>` : `
        <div><small>Argent dans le pool</small><b>${usd(r.liq)}</b></div>
        <div><small>Capitalisation</small><b>${usd(r.mcap)}</b></div>
        <div><small>Échangé (5 min)</small><b>${usd(r.vol5)}</b></div>
        <div><small>Prix (5 min)</small><b class="${cls(r.ch5)}">${r.ch5 == null ? '—' : `${sgn(r.ch5, 1)} %`}</b></div>`}
      </div>
      ${socialBox(r.social || p?.social)}
      ${whyList(r.reasons, r.fails)}
      <div class="btns">
        ${p ? `<button class="btn sell" data-sell="${esc(p.id)}">Vendre maintenant</button>` : ''}
        ${isMint(r.mint || p?.mint) && (r.chain || p?.chain || 'solana') === 'solana' ? `
        <a class="btn" href="${padreLink(r.mint || p.mint)}" target="_blank" rel="noopener">Ouvrir sur Padre ↗</a>
        <a class="btn" href="${pumpLink(r.mint || p.mint)}" target="_blank" rel="noopener">pump.fun ↗</a>` : ''}
        <a class="btn" href="${link(r.url || p?.url)}" target="_blank" rel="noopener">Graphique ↗</a>
      </div>
      <p class="muted" style="font-size:12px;margin-top:8px">Le bot achète et vend lui-même sur pump.fun, avec son propre wallet. Padre sert à suivre le token ou à trader à la main.</p>`;
  } else if (n.sw || n.sp) {                              // action US
    const w = n.sw || {}, p = n.sp;
    box.html = `<h3>Neurone sélectionné</h3>
      <h2>${esc(n.label)}</h2><div class="muted">Action US</div>
      ${verdict(n)}
      <div class="facts">${p ? `
        <div><small>Quantité</small><b>${p.qty}</b></div>
        <div><small>Prix d’entrée</small><b>${fmt(p.entry)} $</b></div>
        <div><small>Stop (perte max)</small><b>${fmt(p.stop)} $</b></div>
        <div><small>Objectif</small><b>${fmt(p.target)} $</b></div>` : `
        <div><small>Prix</small><b>${w.price ? `${fmt(w.price)} $` : '—'}</b></div>
        <div><small>État</small><b>${esc(w.state || '—')}</b></div>`}
      </div>
      <div class="btns"><a class="btn" href="https://finance.yahoo.com/quote/${encodeURIComponent(n.label)}" target="_blank" rel="noopener">Voir le graphique ↗</a></div>`;
  } else {                                                // paire Forex
    const r = n.fx, t = n.ft;
    box.html = `<h3>Neurone sélectionné</h3>
      <h2>${esc(n.label)}</h2><div class="muted">Forex · ${esc(S.ds?.tfLabel || '')} · ${r.side === 'sell' ? 'vente' : r.side === 'buy' ? 'achat' : '—'}</div>
      ${verdict(n)}
      ${scoreBar(n, 'Points de la checklist validés')}
      ${r.entry ? `<div class="facts">
        <div><small>Entrée</small><b>${r.entry}</b></div><div><small>Stop</small><b>${r.sl}</b></div>
        <div><small>Objectif</small><b>${r.tp}</b></div><div><small>Gain / risque</small><b>${r.rr ?? '—'}</b></div></div>` : ''}
      ${whyList((r.checks || []).filter(c => c.ok).map(c => c.txt), (r.checks || []).filter(c => !c.ok).map(c => c.txt))}
      <p class="muted" style="font-size:12.5px">${t ? 'Trade enregistré dans le journal simulé. ' : ''}Analyse seulement : le bot ne passe aucun ordre Forex.</p>
      <div class="btns"><a class="btn" href="${link(r.tv)}" target="_blank" rel="noopener">Ouvrir TradingView ↗</a></div>`;
  }
}
function help() {
  const L = LEGEND[legendKey()];
  const what = isCrypto(S?.market?.id) ? 'une crypto' : S?.market?.id === 'stocks' ? 'une action' : 'une paire de devises';
  return `<h3>Comment lire le cerveau</h3><div class="help">
    <p>Chaque <b>neurone</b> est ${what} que le bot surveille.</p>
    <ul>
      <li><b>Au centre</b> : le noyau de décision. Plus un neurone en est proche, plus le bot est près d’agir.</li>
      <li><b>Gros neurone</b> : bonne note. <b>Petit et gris</b> : écarté.</li>
      <li><b>Les éclairs</b> qui circulent montrent l’activité : plus ça s’échange, plus le neurone s’allume.</li>
      ${Object.entries(L).map(([k, v]) => `<li><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${CAT[k].c};margin-right:6px"></i><b>${esc(v)}</b></li>`).join('')}
    </ul>
    <p style="margin-top:10px">👉 Clique sur un neurone pour savoir ce que le bot en pense.</p></div>`;
}

// ------------------------------------------------------------------ bandeau, marchés, positions, journal
function render() {
  if (!S) return;
  const m = S.market.id, on = S.market.on, mk = MARKETS.find(x => x.id === m);
  $('#markets').html = MARKETS.map(x => `<button class="mk${x.id === m ? ' sel' : ''}${x.id === m && on ? ' on' : ''}" data-market="${x.id}" ${busy ? 'disabled' : ''}>
    <div class="ico">${x.ico}</div><b>${x.name}</b><span>${x.sub}</span>${x.id === m ? `<em>${on ? '● EN MARCHE' : 'CHOISI · EN PAUSE'}</em>` : ''}</button>`).join('');
  const pw = $('#power');
  pw.textContent = on ? '■ ARRÊTER' : '▶ DÉMARRER'; pw.classList.toggle('on', on); pw.disabled = busy;

  const all = [...nodes.values()].filter(n => !n.dying);
  const k = c => all.filter(n => n.cat === c).length;
  let head, sub, kpis, mode, live = false;
  if (isCrypto(m)) {
    live = S.mode === 'live';
    mode = live ? 'ARGENT RÉEL' : 'SIMULATION · argent fictif';
    const nT = all.filter(n => n.kind === 'trend').length, nS = all.filter(n => n.kind === 'snipe').length;
    head = on ? `Le cerveau analyse ${all.length} ${mk.what} en direct : ${nS} en sniping (premières secondes), ${all.length - nT - nS} tout juste sortis, ${nT} en tendance.` : 'Le cerveau est en pause : il n’achète rien.';
    sub = on ? `<b>${k('go')}</b> prometteurs · <b>${k('wait')}</b> en observation · <b>${S.positions.length}</b> position${S.positions.length > 1 ? 's' : ''} ouverte${S.positions.length > 1 ? 's' : ''}. ${S.settings.snipeOn !== false && S.settings.snipeOnly !== false ? `🎯 100 % sniping pump.fun : il achète dès le lancement si le token est sain (créateur, achats groupés, compte X, infos pump.fun), et vend avant le rug dès que l’élan se retourne.` : S.settings.selective !== false ? 'Mode très sélectif : il n’achète que les meilleurs, dès les premières secondes sur pump.fun.' : 'Il achète et revend seul selon tes règles.'} 🔁 Boucle : jusqu’à ${S.capital?.slots || 5} memecoins en même temps, chacun revendu ${S.capital?.ladder?.length ? `automatiquement à ${S.capital.ladder.map(m => 'x' + m).join(', ')} (à x${S.capital.ladder[0]} ta mise est récupérée, tout est vendu à x${S.capital.ladder.at(-1)})` : Number(S.settings.quickProfitPct) > 0 ? `dès +${S.settings.quickProfitPct} % de profit` : 'à sa cible'} (ou au stop / stop suiveur), puis remplacé par un autre, tant que tu ne l’arrêtes pas.`
      : `Appuie sur Démarrer pour qu’il cherche des ${mk.what} à acheter.${S.positions.length ? ' Les positions ouvertes restent surveillées et seront vendues selon les règles.' : ''}`;
    const solPx = S.sol?.at(-1)?.[1];
    kpis = [['Argent disponible', `${fmt(S.balance, 3)} SOL`, solPx ? `≈ ${usd(S.balance * solPx)}` : ''],
      ['Gain aujourd’hui', `<span class="${cls(S.dayPnl)}">${sgn(S.dayPnl, 3)} SOL</span>`, ''],
      ['Positions', `${S.positions.length}/${S.capital?.slots ?? '—'}`, S.capital?.slots ? 'max en même temps' : ''],
      ['Tokens suivis', S.stats?.watching ?? all.length, S.tracker?.perMin ? `${S.tracker.perMin}/min analysés` : '']];
  } else if (m === 'stocks') {
    const st = S.stocks || {};
    live = !!st.live;
    mode = st.modeLabel || 'simulation';
    head = !on ? 'Le cerveau est en pause sur les actions US.' : st.status?.open ? `Le cerveau surveille ${all.length} actions américaines.` : 'La Bourse de New York est fermée.';
    sub = !on ? 'Appuie sur Démarrer : il cherchera des cassures à l’ouverture (15 premières minutes), avec un stop sur chaque ordre.'
      : st.status?.open ? `<b>${k('go')}</b> cassures · <b>${k('wait')}</b> en observation · tout est clôturé avant ${esc(st.status.flatBy || 'la fin de séance')}.`
        : `${esc(String(st.status?.reason || '').replace(/^./, x => x.toUpperCase()).replace(/([^.!?])$/, '$1.'))} Il se réveille tout seul à l’ouverture (15 h 30 heure de Paris).`;
    kpis = [['Capital', st.capital?.equity != null ? `${fmt(st.capital.equity)} $` : '—', ''],
      ['Gain aujourd’hui', `<span class="${cls(st.day?.pnl)}">${sgn(st.day?.pnl || 0)} $</span>`, ''],
      ['Positions', (st.positions || []).length, ''],
      ['Trades', st.n || 0, st.n ? `${st.wins} gagnants` : '']];
  } else {
    const ds = S.ds || {};
    mode = 'ANALYSE · journal simulé';
    head = on ? `Le cerveau analyse ${ds.pairsN || all.length} paires Forex en ${esc(ds.tfLabel || 'H1')}.` : 'Le cerveau est en pause sur le Forex.';
    sub = on ? `<b>${k('go')}</b> ${k('go') > 1 ? 'signaux validés' : 'signal validé'} · <b>${k('wait')}</b> à attendre. Stratégie Double Structure : il signale les setups et les note dans un journal simulé, sans passer d’ordre.`
      : 'Appuie sur Démarrer pour lancer l’analyse Double Structure (aucun ordre n’est jamais passé).';
    const sim = ds.sim || {};
    kpis = [['Capital simulé', `${fmt(sim.equity)} $`, `départ ${fmt(sim.capital, 0)} $`],
      ['Résultat', `<span class="${cls(sim.sumR)}">${sgn(sim.sumR || 0)} R</span>`, sim.n ? `${sim.wins}/${sim.n} gagnants` : ''],
      ['Trades en cours', sim.open || 0, ''],
      ['Signaux', (ds.signals || []).length, '']];
  }
  const md = $('#mode'); md.textContent = mode; md.classList.toggle('live', live);
  $('#headline').html = head; $('#sub').html = sub;
  $('#kpis').html = kpis.map(([l, v, s]) => `<div class="kpi"><small>${l}</small><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`).join('');
  $('#legend').html = Object.entries(LEGEND[legendKey()]).map(([c, l]) => `<span><i style="background:${CAT[c].c};box-shadow:0 0 8px ${CAT[c].c}"></i>${esc(l)} (${k(c)})</span>`).join('')
    + (isCrypto(m) ? `<span><i style="background:transparent;border:2px solid #ff4fd8;width:12px;height:12px"></i>Sniping (${all.filter(n => n.kind === 'snipe').length})</span><span><i style="background:transparent;border:2px solid #ff9f43;width:12px;height:12px"></i>Tendance (${all.filter(n => n.kind === 'trend').length})</span>` : '');
  $('#count').html = `${all.length} neurone${all.length > 1 ? 's' : ''}<br>${S.feeds?.pump?.status && isCrypto(m) ? `pump.fun : ${esc(S.feeds.pump.status)}` : ''}`;
  renderPositions(m);
  renderWhy(m);
  renderPerf(m);
  renderJournal(m);
  renderDetail();
}

// « Est-ce que ça marche ? » : chiffres réels des trades terminés, frais compris
// ------------------------------------------------------------------ « Pourquoi il n'achète pas ? »
// Diagnostic en clair : d'abord ce qui peut BLOQUER le bot (arrêt, wallet, solde, places, connexions),
// sinon les filtres qui écartent les memecoins en ce moment, et ceux qui sont passés tout près.
const WHY = [
  [/aucune source anti-rug|anti-rug.*injoignable|RugCheck.*(injoignable|délai)/i, 'vérification anti-rug impossible (connexion)'],
  [/pas un memecoin pump\.fun/, 'pas un memecoin pump.fun'],
  [/créateur a vendu/, 'le créateur vend ses tokens'],
  [/vide la réserve/, 'de gros vendeurs vident la réserve'],
  [/achats groupés/, 'achats groupés au lancement (bundle)'],
  [/créateur détient/, 'le créateur garde trop de tokens'],
  [/plus gros acheteur/, 'un seul gros acheteur (il peut tout revendre)'],
  [/acheteurs\/60 s|aucun acheteur|dernier achat/, 'pas assez d’acheteurs'],
  [/SOL achetés/, 'pas assez de volume'],
  [/ventes \d+% des achats/, 'trop de vendeurs face aux acheteurs'],
  [/^courbe \d+%/, 'trop tard : déjà bien monté'],
  [/note sniping|note lancement/, 'pas assez prometteur'],
  [/aucun compte X/, 'lancement sans compte X'],
  [/infos pump\.fun du token (illisibles|.*en cours)/, 'infos pump.fun pas encore lues'],
  [/réseau\(x\) renseigné/, 'lancement sans réseaux sociaux'],
  [/créateur en série/, 'créateur qui lance des tokens à la chaîne'],
  [/acheteur\(s\) au lancement|SOL achetés au lancement/, 'pas assez d’acheteurs au lancement'],
  [/^lancé il y a/, 'trop jeune pour juger (quelques secondes)'],
  [/vol5m|vs l'heure/, 'pas assez de volume'],
  [/achats\/5m/, 'pas assez d’acheteurs'],
  [/ratio A\/V/, 'trop de vendeurs face aux acheteurs'],
  [/^mcap/, 'capitalisation hors de la zone visée'],
  [/^liq/, 'pas assez d’argent dans le pool (dur à revendre)'],
  [/^(5m|1h) -/, 'prix en baisse'],
  [/^(5m|1h) \d/, 'déjà trop monté (risque d’acheter le sommet)'],
  [/^âge \d+ s/, 'trop jeune pour juger (quelques secondes)'],
  [/^âge/, 'âge hors de la zone visée'],
  [/technique|RSI|MACD/i, 'analyse technique défavorable'],
  [/gain\/risque|R:R|< \d/, 'gain possible trop faible par rapport au risque'],
  [/qualité|faux volume|wash/i, 'volume suspect (faux volume)'],
];
const whyOf = f => (WHY.find(([re]) => re.test(f)) || [null, String(f).replace(/\s*\(.*$/, '')])[1];
let onSince = 0;
function renderWhy(m) {
  const box = $('#why');
  const show = isCrypto(m) && !!S.funnel;
  box.style.display = show ? '' : 'none';
  if (!show) return;
  const on = !!S.market?.on;
  if (!on) onSince = 0; else if (!onSince) onSince = Date.now();
  const live = S.mode === 'live';
  const slots = S.capital?.slots || S.settings.maxPositions || 5;
  const F = S.funnel, analysed = F.analysed || 0, passed = analysed - (F.filtered || 0);
  const stages = {}; for (const r of S.radar || []) stages[r.stage] = (stages[r.stage] || 0) + 1;
  const noRug = (S.radar || []).filter(r => r.stage === 'vérif en attente' && r.fails.some(f => /aucune source anti-rug|injoignable|délai/i.test(f))).length;
  const pump = S.feeds?.pump?.state;
  // 1) blocages (réponse « c'est un problème »)
  const problems = [];
  if (!on) problems.push('Le bot est <b>arrêté</b> : appuie sur DÉMARRER.');
  if (live && !S.wallet?.unlocked) problems.push('Mode réel, mais le <b>wallet est verrouillé</b> : déverrouille-le (vue experte → Wallet).');
  if (live && S.balance != null && S.balance < (S.capital?.minStake || 0.05) + (Number(S.settings.reserveSol) || 0)) problems.push(`Mode réel, mais le <b>solde est trop faible</b> (${fmt(S.balance, 3)} SOL) : il faut au moins ${fmt((S.capital?.minStake || 0.05) + (Number(S.settings.reserveSol) || 0), 3)} SOL.`);
  if (on && S.positions.length >= slots) problems.push(`<b>Toutes les places sont prises</b> (${S.positions.length}/${slots} positions) : il attend une vente pour racheter.`);
  if (on && S.settings.pumpLive !== false && pump && pump !== 'connecté') problems.push(`Flux pump.fun en direct : <b>${esc(pump)}</b>. Sans lui, il ne voit pas les nouveaux tokens à la seconde (vérifie la connexion internet).`);
  if (noRug) problems.push(`<b>${noRug} memecoin${noRug > 1 ? 's' : ''} prêt${noRug > 1 ? 's' : ''} à acheter</b> mais la vérification anti-rug n’a pas pu se faire (RugCheck ou Jupiter injoignable). Le bot n’achète jamais sans elle.`);
  const snipeOnly = S.settings.snipeOn !== false && S.settings.snipeOnly !== false;
  if (on && onSince && Date.now() - onSince > 60_000 && !analysed) problems.push(snipeOnly
    ? '<b>Aucun nouveau token reçu de pump.fun</b> depuis 1 min : en 100 % sniping, le bot ne travaille qu’avec le flux pump.fun en direct (vérifie la connexion, le VPN ou le pare-feu).'
    : '<b>Aucune donnée reçue</b> depuis 1 min : DexScreener est peut-être injoignable (connexion, VPN, pare-feu).');
  // 2) filtres : raisons les plus fréquentes et tokens passés tout près
  const count = new Map();
  for (const r of (S.radar || []).filter(r => r.stage === 'filtré' || /✗|insuffisant/.test(r.stage))) for (const f of new Set(r.fails.map(whyOf))) count.set(f, (count.get(f) || 0) + 1);
  const total = (S.radar || []).filter(r => r.stage === 'filtré' || /✗|insuffisant/.test(r.stage)).length || 1;
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const near = (S.radar || []).filter(r => r.fails.length && !r.fails.some(f => /pump\.fun|créateur|réserve/.test(f)))
    .sort((a, b) => a.fails.length - b.fails.length || b.score - a.score).slice(0, 3);
  const sel = S.settings.selective !== false;
  const verdict = problems.length
    ? `<div class="verdict" style="color:var(--red)"><span style="color:var(--text)">${problems.length === 1 && !on ? 'Le bot ne tourne pas.' : 'Il y a quelque chose qui l’empêche d’acheter :'}</span></div><ul class="whylist">${problems.map(p => `<li>⚠️ ${p}</li>`).join('')}</ul>`
    : `<div class="verdict" style="color:var(--green)"><span style="color:var(--text)">Pas un bug : tout fonctionne. <b>Rien ne passe tes filtres pour l’instant</b>${sel ? ' (mode très sélectif)' : ''}. Le bot attend une vraie occasion plutôt que d’acheter n’importe quoi.</span></div>`;
  box.html = `<h3>Pourquoi il n’achète pas ?</h3>${S.positions.length && !problems.length ? '' : verdict}
    <div class="facts">
      <div><small>Memecoins analysés</small><b>${analysed.toLocaleString('fr-FR')}</b></div>
      <div><small>Passent les 1ers filtres</small><b>${passed.toLocaleString('fr-FR')}</b> <small>${analysed ? `${fmt(passed / analysed * 100, 1)} %` : ''}</small></div>
      <div><small>Achetés</small><b>${(F.bought || 0).toLocaleString('fr-FR')}</b></div>
      <div><small>En attente / bloqués</small><b>${(stages['vérif en attente'] || 0) + (stages['confirmation'] || 0) + (stages['attend un repli'] || 0)}</b></div>
    </div>
    ${S.usdScale?.f && Math.abs(S.usdScale.f - 1) > 0.05 ? `<p class="muted" style="font-size:12px;margin:8px 0 0">SOL à ${fmt(S.usdScale.sol, 0)} $ : seuils en dollars ajustés ×${fmt(S.usdScale.f, 2)}.</p>` : ''}
    ${top.length ? `<p style="font-size:13px;margin:10px 0 4px"><b>Ce qui écarte les memecoins en ce moment :</b></p><ul class="whylist">${top.map(([f, n]) => `<li>${esc(f)} <small class="muted">${Math.round(n / total * 100)} %</small></li>`).join('')}</ul>` : ''}
    ${near.length ? `<p style="font-size:13px;margin:10px 0 4px"><b>Presque achetés :</b></p><ul class="whylist">${near.map(r => `<li><b>${esc(r.sym)}</b> (note ${r.score}) — il manque : ${esc([...new Set(r.fails.map(whyOf))].join(', '))}</li>`).join('')}</ul>` : ''}
    ${S.social && S.settings.snipeOn !== false ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Infos X : <b>${esc(S.social.hasXKey ? S.social.x || '—' : 'pas de clé (vue experte → Clé X)')}</b> · API pump.fun : ${esc(S.social.pumpApi || '—')}${S.settings.snipeLaunch !== false ? ' · 🚀 sniping au lancement activé' : ''}</p>` : ''}
    ${sel && !problems.length ? `<button class="btn" data-selective="0" style="width:100%;margin-top:10px">Assouplir : désactiver le mode très sélectif</button><p class="muted" style="font-size:12px;margin:6px 0 0">Plus d’achats, mais des achats moins sûrs. Teste d’abord en simulation.</p>` : ''}`;
}

function renderPerf(m) {
  const box = $('#perf');
  box.style.display = isCrypto(m) && S.perf ? '' : 'none';
  if (!isCrypto(m) || !S.perf) return;
  const sel = S.settings.selective !== false;
  const P = sel && S.perf.selective.n ? S.perf.selective : S.perf.all;
  const v = P.verdict, col = { good: 'var(--green)', meh: 'var(--yellow)', bad: 'var(--red)', wait: 'var(--muted)' }[v.level];
  const unit = S.mode === 'live' ? 'SOL réels' : 'SOL (simulation)';
  const cmp = S.perf.selective.n && S.perf.other.n
    ? `<p class="muted" style="font-size:12.5px;margin:8px 0 0">Avant le mode sélectif : ${S.perf.other.winRate} % gagnants, ${sgn(S.perf.other.net, 3)} SOL sur ${S.perf.other.n} trades.</p>` : '';
  box.html = `<h3>Est-ce que ça marche ?</h3>
    <button class="btn" data-selective="${sel ? 0 : 1}" style="width:100%;margin-bottom:10px;${sel ? 'border-color:var(--violet);color:var(--violet)' : ''}">${sel ? '🎯 Mode très sélectif : ACTIVÉ' : 'Mode très sélectif : désactivé (clique pour l’activer)'}</button>
    ${P.n ? `<div class="facts">
      <div><small>Résultat net (frais compris)</small><b class="${cls(P.net)}">${sgn(P.net, 3)} ${unit}</b></div>
      <div><small>Trades gagnants</small><b>${P.winRate} %</b> <small>${P.wins}/${P.n}</small></div>
      <div><small>Gain moyen</small><b class="pos">${P.avgWinPct == null ? '—' : `${sgn(P.avgWinPct, 1)} %`}</b></div>
      <div><small>Perte moyenne</small><b class="neg">${P.avgLossPct == null ? '—' : `${sgn(P.avgLossPct, 1)} %`}</b></div>
      <div><small>Gains ÷ pertes</small><b class="${P.profitFactor == null || P.profitFactor >= 1 ? 'pos' : 'neg'}">${P.profitFactor == null ? '∞' : fmt(P.profitFactor, 2)}</b> <small>&gt; 1 = gagnant</small></div>
      <div><small>20 derniers trades</small><b>${P.last20 ? `${P.last20.winRate} % · ${sgn(P.last20.net, 3)}` : '—'}</b></div>
    </div>` : ''}
    <div class="verdict" style="color:${col}"><span style="color:var(--text)">${esc(v.text)}</span></div>
    ${S.capital?.maxStake > 0 ? `<p style="font-size:13px;margin:0 0 6px">Mise max par trade : <b>${fmt(S.capital.maxStake, 3)} SOL</b> (${S.settings.maxTradePct ?? 10} % du capital). Le bot mise 40 à 100 % de ce plafond selon la qualité du token.</p>` : ''}
    ${S.capital?.roundTrip ? `<p class="muted" style="font-size:12.5px;margin:0 0 6px">Frais fixes d’un aller-retour : <b>${fmt(S.capital.roundTrip, 4)} SOL</b> ${S.capital.maxStake > 0 ? `(${fmt(S.capital.roundTrip / (S.capital.maxStake * 0.6) * 100, 1)} % d’une mise typique de ${fmt(S.capital.maxStake * 0.6, 3)} SOL)` : ''}${S.settings.closeAccounts !== false ? ', dépôt du compte récupéré après chaque vente' : ''}. S’y ajoutent les commissions de pump.fun et le slippage.</p>` : ''}
    <p class="muted" style="font-size:12.5px;margin:0">Ce qui compte, c’est le <b>résultat net</b>, pas le % de trades gagnants. Aucune stratégie ne gagne à tous les coups.</p>${cmp}`;
}

function renderPositions(m) {
  let rows = [], extra = '';
  if (isCrypto(m)) {
    rows = S.positions.map(p => ({ id: p.mint, sym: p.sym, sub: `${fmt(p.valueSol ?? p.solIn, 3)} SOL · depuis ${ago(p.openedAt)}${p.priceSrc === 'tape' ? ' · ⚡' : ''}`, pnl: p.pnlPct }));
    if (S.positions.length > 1) extra = '<button class="btn sell" id="sellAll" style="margin-top:10px">Tout vendre</button>';
  } else if (m === 'stocks') {
    rows = (S.stocks?.positions || []).map(p => ({ id: `s:${p.symbol}`, sym: p.symbol, sub: `${p.qty} × ${fmt(p.entry)} $ · stop ${fmt(p.stop)} $`, pnl: p.price && p.entry ? (p.price / p.entry - 1) * 100 : null }));
  } else {
    $('#posTitle').textContent = 'Trades simulés en cours';
    rows = (S.ds?.sim?.trades || []).filter(t => t.status === 'open').map(t => ({ id: `f:${t.pair}`, sym: t.pair, sub: `${t.side === 'sell' ? 'Vente' : 'Achat'} à ${t.entry} · stop ${t.sl} · objectif ${t.tp}`, pnl: null }));
  }
  if (m !== 'forex') $('#posTitle').textContent = 'Positions ouvertes';
  $('#positions').html = rows.length
    ? `<div class="plist">${rows.map(r => `<div class="prow" data-pick="${esc(r.id)}"><div><b>${esc(r.sym)}</b><small>${r.sub}</small></div><span></span><span class="pct ${cls(r.pnl)}">${r.pnl == null ? '' : `${sgn(r.pnl, 1)} %`}</span></div>`).join('')}</div>${extra}`
    : '<div class="empty">Aucune pour l’instant. Le bot attend une bonne occasion.</div>';
}

function renderJournal(m) {
  let items = [];
  if (isCrypto(m)) {
    items = (S.flow || []).map(f => ({ t: f.t, ico: f.side === 'buy' ? '🟢' : f.pnl > 0 ? '💰' : '🔴',
      txt: f.side === 'buy' ? `Achat de <b>${esc(f.sym)}</b> pour ${fmt(f.sol, 3)} SOL${f.reason ? ` — ${esc(f.reason)}` : ''}`
        : `Vente de <b>${esc(f.sym)}</b>${f.pnl != null ? ` : <span class="${cls(f.pnl)}">${sgn(f.pnl, 4)} SOL</span>` : ''}${f.reason ? ` — ${esc(f.reason)}` : ''}` }));
    items.push(...(S.decisions || []).filter(d => d.verdict !== 'achat').slice(0, 10).map(d => ({ t: d.t, ico: '🧠', txt: `<b>${esc(d.sym)}</b> : ${esc(d.verdict)} — <span class="muted">${esc(d.why)}</span>` })));
  } else {
    const svc = m === 'stocks' ? 'stock' : 'forex';
    items = (S.logs || []).filter(l => l.svc === svc).map(l => ({ t: l.t, ico: { ok: '✅', warn: '⚠️', err: '❌' }[l.level] || 'ℹ️', txt: esc(l.msg) }));
  }
  items.sort((a, b) => b.t - a.t);
  $('#journal').html = items.length ? items.slice(0, 12).map(i => `<li><time>${hm(i.t)}</time><span>${i.ico}</span><span>${i.txt}</span></li>`).join('')
    : '<li><time></time><span>💤</span><span class="muted">Rien pour l’instant. Démarre le bot : ses achats, ventes et décisions s’afficheront ici en clair.</span></li>';
}

// ------------------------------------------------------------------ clics
document.addEventListener('click', e => {
  const t = e.target.closest('[data-market],[data-sell],[data-pick],[data-selective],#power,#sellAll');
  if (!t) return;
  if (t.id === 'power') {
    const on = S?.market?.on;
    if (!on && isCrypto(S.market.id) && S.mode === 'live' && !confirm('Le bot va trader avec de l’ARGENT RÉEL. Continuer ?')) return;
    act('power', { on: !on }, on ? 'Bot arrêté' : 'Bot démarré : le cerveau se réveille');
  } else if (t.dataset.market) {
    if (t.dataset.market === S.market.id) return;
    sel = null;
    act('market', { id: t.dataset.market }, `Marché : ${MARKETS.find(x => x.id === t.dataset.market).name}`);
  } else if (t.dataset.sell) {
    if (confirm('Vendre cette position maintenant ?')) act('sell', { id: t.dataset.sell }, 'Ordre de vente envoyé');
  } else if (t.dataset.selective) {
    const on = t.dataset.selective === '1';
    act('settings', { values: { selective: on } }, on ? 'Mode très sélectif activé : seulement les meilleurs memecoins' : 'Mode très sélectif désactivé');
  } else if (t.id === 'sellAll') {
    if (confirm('Vendre TOUTES les positions maintenant ?')) act('sellAll', {}, 'Ventes envoyées');
  } else if (t.dataset.pick) { sel = t.dataset.pick; const n = nodes.get(sel); if (n) n.flash = 1; renderDetail(); }
});

// ------------------------------------------------------------------ connexion au bot
let lastMarket = null;
function connect() {
  const es = new EventSource('/events');
  const ok = () => { clearTimeout(connect.lost); const c = $('#conn'); c.textContent = '● connecté au bot'; c.classList.remove('ko'); };
  es.onopen = ok;
  es.onmessage = ev => {
    ok();
    S = JSON.parse(ev.data);
    if (S.market.id !== lastMarket) {               // nouveau marché : nouveau cerveau
      lastMarket = S.market.id; nodes.clear(); spikes.length = 0; first = true; sel = null;
    }
    if (B) sync();
    render();
  };
  // le navigateur se reconnecte seul : on ne prévient que si le bot reste muet plusieurs secondes
  es.onerror = () => { clearTimeout(connect.lost); connect.lost = setTimeout(() => { const c = $('#conn'); c.textContent = '● bot injoignable (fenêtre du bot fermée ?)'; c.classList.add('ko'); }, 5000); };
}
new ResizeObserver(() => { geometry(); }).observe($('#brainbox'));
geometry();
connect();
requestAnimationFrame(frame);
