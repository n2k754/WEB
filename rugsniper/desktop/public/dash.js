/* RugSniper PC — tableau de bord (aucune dépendance). Données : SSE /events ; actions : POST /api/<nom>. */
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = u => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : '#');   // jamais de javascript: venu d'un flux
const fmt = (n, d = 2) => (n == null || !Number.isFinite(+n) ? '—' : (+n).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = n => (n == null ? '—' : n >= 1e6 ? `$${fmt(n / 1e6, 2)}M` : n >= 1e3 ? `$${fmt(n / 1e3, 1)}k` : `$${fmt(n, 0)}`);
const sgn = (n, d = 2) => (n > 0 ? '+' : '') + fmt(n, d);
const ago = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? `${s | 0}s` : s < 3600 ? `${(s / 60) | 0}min` : s < 86400 ? `${(s / 3600) | 0}h` : `${(s / 86400) | 0}j`; };
const hhmm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const COL = { pink: '#ff2bd6', green: '#2bff88', cyan: '#22d3ee', yellow: '#facc15', red: '#ff3b6b', violet: '#a78bfa', muted: '#7d86a8' };
const STAGE = {
  'acheté': COL.green, candidat: COL.cyan, confirmation: COL.cyan, 'attend un repli': COL.cyan, 'vérif en attente': COL.yellow,
  'anti-rug ✗': COL.red, 'qualité ✗': COL.pink, 'timing ✗': COL.violet, 'cerveau ✗': COL.violet, 'garde-fou ⛔': COL.yellow,
  'technique ✗': COL.red, 'analyse technique…': COL.cyan, 'pas le meilleur': '#8b93c9', 'prix non confirmé': COL.yellow, 'gain/risque insuffisant': COL.violet, 'prix déjà parti': COL.violet, 'chute en cours': COL.red, 'simulation seulement': '#4b5275', 'filtré': '#4b5275',
};
const HOT = new Set(['acheté', 'candidat', 'confirmation', 'attend un repli', 'analyse technique…']);           // tokens en passe d'être achetés
const LEGEND = [['pas le meilleur', '#8b93c9'], ['technique ✗', COL.red], ['acheté', COL.green], ['candidat / confirmation', COL.cyan], ['vérif anti-rug', COL.yellow], ['anti-rug ✗', COL.red], ['qualité ✗', COL.pink], ['timing / cerveau ✗', COL.violet], ['filtré', '#4b5275']];
// .html = … : ne réécrit le DOM que si le contenu a changé (garde le survol, le défilement et les clics).
Object.defineProperty(HTMLElement.prototype, 'html', { set(h) { if (this._h !== h) { this._h = h; this.innerHTML = h; } } });
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let S = null;          // dernier état reçu
let range = 3600e3;    // fenêtre du graphique SOL
let sel = null;        // token affiché dans le panneau d'analyse technique (adresse)

function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
async function api(name, body = {}) {
  const r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rugsniper': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!j.ok) throw new Error(j.error || 'Erreur');
  return j;
}
const act = (name, body, ok) => api(name, body).then(j => { if (ok) toast(ok); return j; }).catch(e => { toast(`⚠ ${e.message}`, 5000); throw e; });

// ------------------------------------------------------------------ canvas
function ctx2d(cv) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  return [c, w, h];
}
function lineChart(cv, pts, { color = COL.cyan, axis = true, digits = 2, base = null } = {}) {
  const [c, w, h] = ctx2d(cv);
  if (pts.length < 2) { c.fillStyle = COL.muted; c.font = '12px ui-monospace,monospace'; c.fillText('collecte des données…', 10, h / 2); return; }
  const padL = axis ? 4 : 0, padR = axis ? 58 : 0, padT = 8, padB = axis ? 18 : 4;
  const t0 = pts[0][0], t1 = pts.at(-1)[0];
  let lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1]));
  if (base != null) { lo = Math.min(lo, base); hi = Math.max(hi, base); }
  if (hi - lo < 1e-9) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1; }
  const m = (hi - lo) * 0.08; lo -= m; hi += m;
  const X = t => padL + ((t - t0) / (t1 - t0 || 1)) * (w - padL - padR);
  const Y = v => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  if (axis) {
    c.strokeStyle = 'rgba(255,255,255,.05)'; c.fillStyle = COL.muted; c.font = '10.5px ui-monospace,monospace'; c.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4, y = Y(v);
      c.beginPath(); c.moveTo(padL, y); c.lineTo(w - padR, y); c.stroke();
      c.fillText(fmt(v, digits), w - padR + 6, y + 3);
    }
    for (let i = 0; i <= 3; i++) { const t = t0 + ((t1 - t0) * i) / 3; c.fillText(new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), Math.min(X(t), w - padR - 34), h - 4); }
  }
  if (base != null) { c.setLineDash([4, 4]); c.strokeStyle = 'rgba(255,255,255,.18)'; c.beginPath(); c.moveTo(padL, Y(base)); c.lineTo(w - padR, Y(base)); c.stroke(); c.setLineDash([]); }
  const g = c.createLinearGradient(0, padT, 0, h - padB); g.addColorStop(0, color + '55'); g.addColorStop(1, color + '00');
  c.beginPath(); pts.forEach(([t, v], i) => (i ? c.lineTo(X(t), Y(v)) : c.moveTo(X(t), Y(v))));
  c.lineTo(X(t1), h - padB); c.lineTo(X(t0), h - padB); c.closePath(); c.fillStyle = g; c.fill();
  c.beginPath(); pts.forEach(([t, v], i) => (i ? c.lineTo(X(t), Y(v)) : c.moveTo(X(t), Y(v))));
  c.strokeStyle = color; c.lineWidth = 2; c.shadowColor = color; c.shadowBlur = 10; c.stroke(); c.shadowBlur = 0;
  const [lt, lv] = pts.at(-1); c.fillStyle = color; c.beginPath(); c.arc(X(lt), Y(lv), 3.5, 0, 7); c.fill();
}

function histogram(cv, radar) {
  const [c, w, h] = ctx2d(cv);
  const bins = Array.from({ length: 10 }, () => ({ ok: 0, flt: 0, rug: 0 }));
  for (const r of radar) {
    const b = bins[Math.max(0, Math.min(9, Math.floor((r.score || 0) / 10)))];
    if (/✗|⛔|chute/.test(r.stage)) b.rug++; else if (HOT.has(r.stage) || r.stage === 'vérif en attente') b.ok++; else b.flt++;
  }
  const max = Math.max(1, ...bins.map(b => b.ok + b.flt + b.rug));
  const bw = (w - 10) / 10, padB = 18;
  c.font = '10px ui-monospace,monospace';
  bins.forEach((b, i) => {
    let y = h - padB; const x = 5 + i * bw + 3;
    for (const [k, col] of [['flt', COL.yellow], ['rug', COL.red], ['ok', COL.green]]) {
      const bh = (b[k] / max) * (h - padB - 12);
      if (!bh) continue;
      c.fillStyle = col + (k === 'ok' ? 'dd' : '88'); c.shadowColor = col; c.shadowBlur = k === 'ok' ? 10 : 0;
      c.fillRect(x, y - bh, bw - 6, bh); y -= bh;
    }
    c.shadowBlur = 0; c.fillStyle = COL.muted; c.fillText(i * 10, x + 2, h - 4);
  });
  if (S) {
    const min = S.settings.minScore, x = 5 + (min / 100) * (w - 10);
    c.strokeStyle = COL.pink; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(x, 4); c.lineTo(x, h - padB); c.stroke(); c.setLineDash([]);
    c.fillStyle = COL.pink; c.fillText(`seuil ${min}`, Math.min(x + 4, w - 52), 12);
  }
}

// ------------------------------------------------------------------ réseau neuronal / carte de liquidité
const net = { nodes: new Map(), particles: [], hover: null, w: 0, h: 0 };
const hash = s => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
function hubs() {
  const themes = S?.themes || [];
  const heat = new Map((S?.narratives?.themes || []).map(t => [t.id, t.heat]));
  const w = net.w, h = net.h, cx = w / 2, cy = h / 2;
  const list = themes.map((t, i) => {
    const a = (i / themes.length) * Math.PI * 2 - Math.PI / 2;
    return { ...t, heat: heat.get(t.id) || 0, x: cx + Math.cos(a) * w * 0.4, y: cy + Math.sin(a) * h * 0.38 };
  });
  return new Map(list.map(x => [x.id, x]));
}
function syncNodes() {
  const seen = new Set();
  for (const r of S.radar) {
    seen.add(r.mint);
    let n = net.nodes.get(r.mint);
    if (!n) { n = { mint: r.mint, born: performance.now(), a: hash(r.mint) * Math.PI * 2, d: 0.25 + hash(r.mint + 'd') * 0.75, x: net.w / 2, y: net.h / 2 }; net.nodes.set(r.mint, n); }
    n.r = r;
  }
  for (const [k] of net.nodes) if (!seen.has(k)) net.nodes.delete(k);
}
function drawNet(now) {
  const cv = $('#netCanvas');
  const [c, w, h] = ctx2d(cv); net.w = w; net.h = h;
  if (!S) return;
  const H = hubs(), cx = w / 2, cy = h / 2;
  const core = { x: cx, y: cy };
  // grille
  c.strokeStyle = 'rgba(120,140,255,.04)'; c.lineWidth = 1;
  for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
  for (let y = 0; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  // hubs ↔ cœur
  for (const hb of H.values()) {
    const a = 0.08 + (hb.heat / 100) * 0.5;
    c.strokeStyle = hb.color + Math.round(a * 255).toString(16).padStart(2, '0'); c.lineWidth = 1 + hb.heat / 40;
    c.beginPath(); c.moveTo(core.x, core.y); c.lineTo(hb.x, hb.y); c.stroke();
  }
  // nœuds
  const t = now / 1000;
  for (const n of net.nodes.values()) {
    const r = n.r, hb = r.theme && H.get(r.theme);
    const ax = hb ? hb.x : cx, ay = hb ? hb.y : cy;
    const spread = hb ? Math.min(w, h) * 0.13 : Math.min(w, h) * 0.3;
    const bonus = HOT.has(r.stage) ? 0.55 : 1;   // les meilleurs se rapprochent du cœur
    const tx = (hb ? ax + (cx - ax) * (1 - bonus) * 0.6 : ax) + Math.cos(n.a + t * 0.05) * spread * n.d * (hb ? 1 : 1.6);
    const ty = (hb ? ay + (cy - ay) * (1 - bonus) * 0.6 : ay) + Math.sin(n.a + t * 0.05) * spread * n.d;
    n.x += (tx - n.x) * 0.05; n.y += (ty - n.y) * 0.05;
    n.size = 2 + Math.min(11, Math.sqrt((r.liq || 0) / 1500));
    const to = hb || core;
    c.strokeStyle = (hb?.color || '#7d86a8') + '22'; c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(n.x, n.y); c.lineTo(to.x, to.y); c.stroke();
    if (!reduced && HOT.has(r.stage) && Math.random() < 0.06) net.particles.push({ from: n, to: core, p: 0, col: STAGE[r.stage] });
  }
  for (const n of net.nodes.values()) {
    const r = n.r, col = STAGE[r.stage] || COL.muted, hb = r.theme && H.get(r.theme);
    const fade = Math.min(1, (now - n.born) / 600);
    const dim = r.stage === 'filtré' || r.stage === 'simulation seulement';
    c.globalAlpha = fade * (dim ? 0.55 : 1);
    if (!dim) { c.shadowColor = col; c.shadowBlur = 14; }
    c.fillStyle = col; c.beginPath(); c.arc(n.x, n.y, n.size, 0, 7); c.fill(); c.shadowBlur = 0;
    if (hb) { c.strokeStyle = hb.color; c.lineWidth = 1.2; c.beginPath(); c.arc(n.x, n.y, n.size + 2.5, 0, 7); c.stroke(); }
    if (r.stage === 'acheté' || (HOT.has(r.stage) && n.size > 5) || net.hover === n) {
      c.fillStyle = '#e8ecff'; c.font = '600 10.5px ui-monospace,monospace'; c.fillText(String(r.sym).slice(0, 12), n.x + n.size + 4, n.y + 3);
    }
    c.globalAlpha = 1;
  }
  // particules
  net.particles = net.particles.filter(p => p.p < 1 && net.nodes.has(p.from.mint));
  if (net.particles.length > 260) net.particles.splice(0, net.particles.length - 260);
  for (const p of net.particles) {
    p.p += 0.012;
    const x = p.from.x + (p.to.x - p.from.x) * p.p, y = p.from.y + (p.to.y - p.from.y) * p.p;
    c.fillStyle = p.col; c.shadowColor = p.col; c.shadowBlur = 8; c.beginPath(); c.arc(x, y, 1.7, 0, 7); c.fill();
  }
  c.shadowBlur = 0;
  // hubs
  for (const hb of H.values()) {
    const rad = 5 + hb.heat / 9;
    c.fillStyle = hb.color + '30'; c.beginPath(); c.arc(hb.x, hb.y, rad + 6 + Math.sin(t * 2 + hb.x) * 2, 0, 7); c.fill();
    c.fillStyle = hb.color; c.shadowColor = hb.color; c.shadowBlur = 16; c.beginPath(); c.arc(hb.x, hb.y, rad, 0, 7); c.fill(); c.shadowBlur = 0;
    c.fillStyle = hb.heat >= 25 ? '#fff' : COL.muted; c.font = '700 10.5px ui-monospace,monospace';
    const label = `${hb.label} ${hb.heat ? Math.round(hb.heat) : ''}`.trim();
    c.fillText(label, hb.x - c.measureText(label).width / 2, hb.y + rad + 15);
  }
  // cœur
  const pr = 16 + Math.sin(t * 3) * 2;
  const g = c.createRadialGradient(cx, cy, 2, cx, cy, pr * 2.4); g.addColorStop(0, COL.pink + 'cc'); g.addColorStop(1, COL.pink + '00');
  c.fillStyle = g; c.beginPath(); c.arc(cx, cy, pr * 2.4, 0, 7); c.fill();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(cx, cy, 6, 0, 7); c.fill();
  c.fillStyle = '#ffd6f6'; c.font = '800 11px ui-monospace,monospace'; c.fillText(S.running ? 'BOT ACTIF' : 'BOT EN PAUSE', cx - 32, cy + 34);
}
function netLoop(now) { try { drawNet(now); } catch (e) { console.error(e); } requestAnimationFrame(netLoop); }
$('#netCanvas').addEventListener('mousemove', e => {
  const rect = e.target.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
  let best = null, bd = 18;
  for (const n of net.nodes.values()) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd + n.size) { bd = d; best = n; } }
  net.hover = best;
  const tip = $('#netTip');
  if (!best) { tip.hidden = true; return; }
  const r = best.r, th = S.themes.find(t => t.id === r.theme);
  tip.innerHTML = `<b>${esc(r.sym)}</b> <small class="muted">${esc(r.name)} · ${esc(r.chain || 'solana')}</small><br>
    Score <b>${r.score}</b> · <span style="color:${STAGE[r.stage] || '#fff'}">${esc(r.stage)}</span>${th ? ` · <span style="color:${th.color}">${esc(th.label)}</span>` : ''}<br>
    Liq ${usd(r.liq)} · MC ${usd(r.mcap)} · Vol 5m ${usd(r.vol5)} · ${r.ch5 == null ? '' : sgn(r.ch5, 0) + '%'}<br>
    <small class="muted">${esc([...(r.fails || []), ...(r.reasons || [])].slice(0, 4).join(' · '))}</small>`;
  tip.hidden = false;
  const pr = e.target.parentElement.getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX - pr.left + 14, pr.width - 290)}px`; tip.style.top = `${e.clientY - pr.top + 14}px`;
});
$('#netCanvas').addEventListener('mouseleave', () => { net.hover = null; $('#netTip').hidden = true; });
$('#netCanvas').addEventListener('click', () => { if (net.hover) { sel = net.hover.r.mint; render(); $('#pTA').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } });

// ------------------------------------------------------------------ rendu
function chips() {
  const f = S.feeds || {}, out = [];
  const pump = f.pump || {};
  out.push([`pump.fun ${pump.state === 'connecté' ? `${pump.perMin}/min · ${pump.tracked || 0} suivis en direct` : pump.state || 'off'}`, pump.state === 'connecté' ? 'ok' : S.settings.pumpLive ? 'ko' : '']);
  const nw = Object.values(f.news || {}); const nok = nw.filter(x => x.ok).length;
  out.push([`actu ${nok}/${nw.length || '…'}`, !nw.length ? '' : nok ? 'ok' : 'ko']);
  const rd = Object.values(f.reddit || {}); const rok = rd.filter(x => x.ok).length;
  out.push([`reddit ${rok}/${rd.length || '…'}`, !rd.length ? '' : rok ? 'ok' : 'ko']);
  out.push(['coingecko', f.coingecko?.ok ? 'ok' : f.coingecko?.ok === false ? 'ko' : '']);
  out.push([`dexscreener ${S.stats.watching || 0} suivis`, S.stats.analyzed ? 'ok' : '']);
  out.push([S.wallet.exists ? (S.wallet.unlocked ? `wallet ${S.wallet.pubkey.slice(0, 4)}…${S.wallet.pubkey.slice(-4)}` : 'wallet verrouillé') : 'pas de wallet', S.wallet.unlocked ? 'ok' : 'warn']);
  $('#chips').html = out.map(([t, c]) => `<span class="chip ${c}">${esc(t)}</span>`).join('');
}
function render() {
  if (!S) return;
  chips();
  const live = S.mode === 'live';
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  const run = $('#btnRun'); run.textContent = S.running ? '■ ARRÊTER' : '▶ DÉMARRER'; run.className = `btn ${S.running ? 'stop' : 'go'}`;
  $('#pfMode').textContent = live ? 'RÉEL' : 'SIMULATION';
  // portefeuille
  const posVal = S.positions.reduce((a, p) => a + (p.valueSol || 0), 0);
  $('#pfBal').textContent = `${fmt((S.balance || 0) + posVal, 3)} SOL`;
  const solPx = S.sol.at(-1)?.[1];
  const pnl = S.tracker.totalPnl || 0;
  $('#pfPnl').html = `<span class="${pnl >= 0 ? 'pos' : 'neg'}">${sgn(pnl, 3)} SOL</span> <span class="muted">PnL total${solPx ? ` · ≈ $${fmt(((S.balance || 0) + posVal) * solPx, 0)}` : ''} · jour ${sgn(S.dayPnl, 3)}</span>`;
  lineChart($('#pfSpark'), S.equity, { color: COL.pink, axis: false });
  $('#pfWin').textContent = S.tracker.winRate == null ? '—' : `${S.tracker.winRate}%`;
  $('#pfTrades').textContent = S.tracker.trades;
  $('#pfPos').textContent = `${S.positions.length}/${S.capital?.slots ?? S.settings.maxPositions}`;
  // SOL
  const sol = S.sol.filter(p => p[0] >= Date.now() - range);
  $('#chPrice').textContent = solPx ? `$${fmt(solPx, 2)}` : '—';
  if (sol.length > 1) { const ch = (sol.at(-1)[1] / sol[0][1] - 1) * 100; $('#chChange').html = `<span class="${ch >= 0 ? 'pos' : 'neg'}">${sgn(ch)}%</span>`; }
  lineChart($('#chCanvas'), sol, { color: COL.cyan, digits: 2 });
  // tracker
  const tr = S.tracker;
  $('#trX').textContent = `${fmt(tr.bestX || 0, 2)}X`;
  $('#trConf').textContent = tr.confidence == null ? '—' : `${tr.confidence}%`;
  $('#trConfBar').style.width = `${tr.confidence || 0}%`;
  $('#trStreak').textContent = tr.streak;
  $('#trLat').textContent = tr.latencyMs ? `${Math.round(tr.latencyMs)} ms` : '—';
  $('#trRate').textContent = `${tr.perMin} / min`;
  $('#trAnalyzed').textContent = S.stats.analyzed;
  $('#trRejected').textContent = S.stats.rejected;
  $('#trBought').textContent = S.stats.bought;
  // réseau
  syncNodes();
  const cnt = st => S.radar.filter(r => r.stage === st).length;
  $('#netStats').html = `<span>NŒUDS <b>${S.radar.length}</b></span><span>SUIVIS <b>${S.stats.watching}</b></span><span>CANDIDATS <b>${S.radar.filter(r => HOT.has(r.stage)).length}</b></span><span>REJETÉS <b>${S.radar.filter(r => /✗|⛔/.test(r.stage)).length}</b></span><span>SCAN <b>${S.stats.scanMs ? Math.round(S.stats.scanMs) + ' ms' : '—'}</b></span>`;
  // équité
  const eq = S.equity, e0 = eq[0]?.[1], e1 = eq.at(-1)?.[1];
  $('#eqVal').textContent = e1 == null ? '—' : `${fmt(e1, 3)} SOL`;
  $('#eqChange').html = e0 ? `<span class="${e1 >= e0 ? 'pos' : 'neg'}">${sgn((e1 / e0 - 1) * 100)}%</span> <span class="muted">depuis le lancement</span>` : '';
  lineChart($('#eqCanvas'), eq, { color: COL.green, digits: 3, base: e0 });
  // flux d'ordres
  $('#flow').html = S.flow.length ? S.flow.map(f => `<div class="it"><span class="tag ${f.side}">${f.side === 'buy' ? 'ACHAT' : 'VENTE'}</span>
    <div><a class="t" href="${link(f.url)}" target="_blank" rel="noopener" style="color:inherit">${esc(f.sym)}</a> <small>${esc(f.reason)}</small></div>
    <div style="text-align:right"><b class="t">${fmt(f.sol, 3)}</b><br><small>${f.pnl != null && f.side === 'sell' ? `<span class="${f.pnl >= 0 ? 'pos' : 'neg'}">${sgn(f.pnl, 3)}</span> · ` : ''}${ago(f.t)}</small></div></div>`).join('')
    : '<small class="muted">Aucun ordre pour l’instant : le bot attend un token qui passe tous les filtres.</small>';
  histogram($('#histCanvas'), S.radar);
  // narratives
  const nth = (S.narratives?.themes || []).slice().sort((a, b) => b.heat - a.heat).slice(0, 9);
  $('#narr').html = nth.length ? nth.map(t => `<div><div style="display:flex;justify-content:space-between;font-size:12.5px"><span><i class="th" style="background:${t.color}"></i> ${esc(t.label)}</span>
    <span class="muted" style="font-family:var(--mono)">${t.mentions ? `${Math.round(t.mentions)} mentions · ` : ''}${(t.tokens || []).length} tokens${t.tokens?.length ? ` (${esc(t.tokens.slice(0, 3).join(', '))})` : ''}${t.perf ? ` · ${sgn(t.perf, 0)}%` : ''} · <b style="color:${t.color}">${Math.round(t.heat)}</b></span></div>
    <div class="heat"><i style="width:${t.heat}%;background:linear-gradient(90deg,${t.color}66,${t.color})"></i></div></div>`).join('')
    : '<small class="muted">Calcul des narratives…</small>';
  $('#kw').html = (S.narratives?.keywords || []).slice(0, 18).map(k => `<span>#${esc(k.word)}</span>`).join('');
  // actualité
  const themeOf = id => S.themes.find(t => t.id === id);
  $('#news').classList.add('news');
  $('#news').html = S.news.length ? S.news.map(n => `<div class="it" style="grid-template-columns:1fr auto"><div><a href="${link(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><br>
    <small>${esc(n.source)}</small> ${(n.themes || []).map(id => themeOf(id)).filter(Boolean).map(t => `<span class="tag" style="background:${t.color}22;color:${t.color}">${esc(t.label)}</span>`).join(' ')}</div><small>${n.t ? ago(n.t) : ''}</small></div>`).join('')
    : '<small class="muted">Aucune actualité reçue (connexion aux flux RSS en cours ou bloquée).</small>';
  // positions
  $('#positions').html = S.positions.length ? S.positions.map(p => `<div class="it"><a class="t" href="${link(p.url)}" target="_blank" rel="noopener" style="color:inherit">${esc(p.sym)}</a>
    <div><b class="${p.pnlPct >= 0 ? 'pos' : 'neg'}">${p.pnlPct == null ? '…' : sgn(p.pnlPct, 1) + '%'}</b> <small>${fmt(p.solIn, 3)} SOL · ${ago(p.openedAt)}${p.xDone ? ' · ' + (S.capital?.ladder || []).slice(0, p.xDone).map(m => 'x' + m + ' ✓').join(' ') : p.tp1Done ? ' · TP1 ✓' : ''}${(S.capital?.ladder || [])[p.xDone || 0] ? ' · vise x' + S.capital.ladder[p.xDone || 0] : ''}${p.priceSrc === 'tape' ? ' · ⚡ direct' : ''}</small></div>
    <button class="btn danger" data-sell="${esc(p.id)}">Vendre</button></div>`).join('')
    : `<small class="muted">Aucune position. ${S.running ? 'Le bot achète seul dès qu’un token passe le score et l’anti-rug.' : 'Démarre le bot pour qu’il trade seul.'}</small>`;
  renderTA();
  renderDecisions();
  renderMission();
  renderBtc();
  renderStocks();
  renderDs();
  // journal
  const lv = l => (l.level === 'ok' ? 'ok' : l.level === 'err' || l.level === 'error' ? 'err' : l.level === 'warn' ? 'warn' : '');
  $('#log').html = S.logs.map(l => `<div class="${lv(l)}"><span class="muted">${hhmm(l.t)}</span><span class="svc">${esc(l.svc)}</span><span>${esc(l.msg)}${l.n > 1 ? ` <span class="rep">×${l.n}</span>` : ''}</span></div>`).join('');
  // légende réseau
  if (!$('#netLegend').dataset.done) {
    $('#netLegend').dataset.done = 1;
    $('#netLegend').innerHTML = LEGEND.map(([k, c]) => `<span><i style="background:${c}"></i>${esc(k)}</span>`).join('') + '<span class="muted">· anneau = narrative · taille = liquidité · clic = analyse technique</span>';
  }
}

// ------------------------------------------------------------------ analyse technique & décisions
function selected() {
  if (!sel) sel = S.positions[0]?.mint || S.decisions?.[0]?.mint || S.radar.find(r => HOT.has(r.stage))?.mint || null;
  if (!sel) return null;
  const r = S.radar.find(x => x.mint === sel);
  const p = S.positions.find(x => x.mint === sel);
  const d = S.decisions?.find(x => x.mint === sel);
  if (!r && !p && !d) return null;
  const url = r?.url || p?.url || d?.url || '';
  const m = url.match(/dexscreener\.com\/([^/]+)\/([^/?#]+)/);
  return { mint: sel, sym: r?.sym || p?.sym || d?.sym, chain: m?.[1] || r?.chain || p?.chain || 'solana', pairAddress: m?.[2] || r?.pairAddress || p?.pairAddress, url, ta: r?.ta, r };
}
function gauge(cv, rating) {
  const [c, w, h] = ctx2d(cv);
  const cx = w / 2, cy = h - 12, R = Math.min(w / 2 - 12, h - 22);
  const segs = [[COL.red, 'VENTE FORTE'], ['#ff7a59', 'VENTE'], [COL.muted, 'NEUTRE'], ['#7dffb5', 'ACHAT'], [COL.green, 'ACHAT FORT']];
  segs.forEach(([col], i) => {
    c.beginPath(); c.arc(cx, cy, R, Math.PI + (i / 5) * Math.PI + 0.02, Math.PI + ((i + 1) / 5) * Math.PI - 0.02);
    c.strokeStyle = col + (rating == null ? '44' : 'cc'); c.lineWidth = 10; c.stroke();
  });
  if (rating == null) return;
  const a = Math.PI + ((rating + 1) / 2) * Math.PI;
  c.strokeStyle = '#fff'; c.lineWidth = 3; c.shadowColor = '#fff'; c.shadowBlur = 10;
  c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * (R - 14), cy + Math.sin(a) * (R - 14)); c.stroke();
  c.shadowBlur = 0; c.fillStyle = '#fff'; c.beginPath(); c.arc(cx, cy, 5, 0, 7); c.fill();
}
function renderTA() {
  const t = selected();
  $('#taSym').textContent = t ? `${t.sym} · ${t.chain}` : '—';
  $('#taOpen').href = t && /^https?:/.test(t.url) ? t.url : '#';
  // Liens Padre et pump.fun (memecoins Solana) : adresse base58 vérifiée avant d'entrer dans l'URL
  const sol = t && (t.chain || 'solana') === 'solana' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(t.mint || ''));
  const padre = String(S?.settings?.padreUrl || 'https://trade.padre.gg/trade/solana/{mint}').replace('{mint}', sol ? t.mint : '');
  $('#taPadre').href = sol && /^https:\/\//.test(padre) ? padre : '#';
  $('#taPump').href = sol ? `https://pump.fun/coin/${t.mint}` : '#';
  $('#taPadre').style.display = $('#taPump').style.display = sol ? '' : 'none';
  const key = t?.pairAddress ? `${t.chain}/${t.pairAddress}` : '';
  const box = $('#taChart');
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = key && /^[\w.-]+\/[\w]+$/.test(key)
      ? `<iframe src="https://dexscreener.com/${key}?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartTheme=dark&theme=dark&chartStyle=1&chartType=usd&interval=1" title="Graphique (DexScreener)" loading="lazy"></iframe>`
      : '<small class="muted">Clique un token sur la carte ou une décision pour afficher son graphique.</small>';
  }
  const ta = t?.ta;
  gauge($('#taGauge'), ta ? ta.rating : null);
  const col = !ta ? COL.muted : ta.rating >= 0.1 ? COL.green : ta.rating <= -0.1 ? COL.red : COL.yellow;
  $('#taLabel').style.color = col;
  $('#taLabel').textContent = ta ? `${ta.label.toUpperCase()} ${ta.rating >= 0 ? '+' : ''}${ta.rating.toFixed(2)}` : 'PAS DE NOTE';
  $('#taVeto').hidden = !ta?.veto;
  $('#taVeto').textContent = ta?.veto ? `⛔ Veto : ${ta.veto}` : '';
  $('#taVotes').html = ta ? (ta.votes || []).map(v => `<div><b>${esc(v.name)}</b><span>${esc(v.text)}</span><span class="v${v.vote}">${v.vote > 0 ? '▲' : v.vote < 0 ? '▼' : '•'}</span></div>`).join('')
    : `<small class="muted">${t ? 'Pas encore de note pour ce token : seuls ceux qui passent les filtres de marché et de qualité sont analysés (limite de GeckoTerminal).' : ''}</small>`;
}
function renderDecisions() {
  const f = S.funnel || {};
  const cap = S.capital;
  $('#funnel').html = (cap ? `<span>capital → <b>${cap.slots}</b> place${cap.slots > 1 ? 's' : ''} · mise min. rentable <b>${fmt(cap.minStake, 3)} SOL</b> (frais ≤ ${cap.maxFeePct}%)</span>` : '') + [['analysés', f.analysed], ['filtrés', f.filtered], ['qualité ✗', f.quality], ['technique ✗', f.ta], ['timing ✗', f.timing], ['cerveau ✗', f.brain], ['pas le meilleur', f.rank], ['achetés', f.bought]]
    .map(([k, v]) => `<span>${k} <b>${v ?? 0}</b></span>`).join('<span style="border:0">→</span>');
  const icon = ok => (ok === true ? '<span class="v1">✓</span>' : ok === false ? '<span class="v-1">✗</span>' : '<span class="v0">–</span>');
  $('#decisions').html = (S.decisions || []).length ? S.decisions.map(d => `<div class="dec${d.mint === sel ? ' sel' : ''}" data-mint="${esc(d.mint)}">
      <div class="hd"><span><span class="tag ${d.verdict}">${d.verdict.toUpperCase()}</span> <b class="t">${esc(d.sym)}</b> <small class="muted">${esc(d.chain)} · score ${d.score}</small></span><small class="muted">${ago(d.t)}</small></div>
      ${d.checks.map(c => `<div class="ck">${icon(c.ok)}<span>${esc(c.k)}</span><span title="${esc(c.txt)}">${esc(c.txt)}</span></div>`).join('')}
      ${d.verdict !== 'achat' ? `<div class="ck"><span></span><span class="v-1">Raison</span><span title="${esc(d.why)}">${esc(d.why)}</span></div>` : ''}</div>`).join('')
    : '<small class="muted">Aucune décision finale pour l’instant. Un token n’arrive ici qu’après les filtres marché, qualité, technique, timing et cerveau. Le bot y vérifie ensuite gain/risque, anti-rug, prix frais et mise.</small>';
}
$('#decisions').onclick = e => { const d = e.target.closest('.dec'); if (d) { sel = d.dataset.mint; render(); } };

// ------------------------------------------------------------------ mission & Bitcoin
const pct = (n, d = 1) => (n == null ? '—' : `${sgn(n, d)}%`);
const usd2 = n => (n == null ? '—' : `$${fmt(n, n >= 1000 ? 0 : 2)}`);
function renderMission() {
  const m = S.mission;
  const chip = $('#msChip');
  if (!m) { $('#mission').html = '<small class="muted">En attente du capital et du prix du SOL…</small>'; chip.textContent = '—'; return; }
  const ok = m.fees.covered && m.costs.covered && m.passive.beats;
  chip.textContent = ok ? '● MISSION OK' : m.fees.paidSol ? '● EN COURS' : '● DÉMARRAGE';
  const px = S.sol.at(-1)?.[1] || m.ref.solUsd;
  const nowSol = m.ref.startSol * m.multiple;
  const row = (st, t, d) => `<div class="ms-row"><span class="ms-ic ${st === true ? 'ok' : st === false ? 'ko' : ''}">${st === true ? '✓' : st === false ? '✗' : '…'}</span><div><b>${t}</b><small>${d}</small></div></div>`;
  $('#mission').html = `<small class="muted">Départ ${fmt(m.ref.startSol, 3)} SOL (${usd2(m.ref.startSol * m.ref.solUsd)}) le ${new Date(m.ref.t).toLocaleDateString('fr-FR')} → maintenant ${fmt(nowSol, 3)} SOL (${usd2(nowSol * px)})</small>
    ${row(m.fees.paidSol ? m.fees.covered : null, 'Rembourser ses frais de trading', m.fees.paidSol ? `frais payés ${fmt(m.fees.paidSol, 4)} SOL · gains bruts ${sgn(m.fees.grossSol, 4)} SOL` : 'aucun trade pour l’instant')}
    ${row(m.costs.covered, 'Rembourser ses coûts', m.costs.usd > 0 ? `${usd2(m.costs.usd)} à couvrir · gain net ${m.netUsd == null ? '—' : usd2(m.netUsd)}` : '0 $ : le bot n’utilise ni IA payante ni API payante')}
    ${row(m.fees.paidSol ? m.passive.beats : null, 'Faire mieux que l’investissement passif', `vs garder ses SOL ${pct(m.passive.vsSolPct)} · vs acheter du Bitcoin ${m.passive.vsBtcPct == null ? '(prix BTC en attente)' : pct(m.passive.vsBtcPct)}`)}
    <div class="ms-goal"><span>OBJECTIF ×${m.goal}</span><div class="bar"><i style="width:${Math.max(1, m.progressPct).toFixed(1)}%"></i></div><b>${fmt(m.multiple, 2)}×</b></div>
    ${S.mode === 'paper' && S.golive ? `<div class="ms-live"><b>CONTRÔLE AVANT LE RÉEL ${S.golive.passed}/${S.golive.total}</b>${S.golive.checks.map(c => `<span class="${c.ok ? 'pos' : 'neg'}">${c.ok ? '✓' : '✗'} ${esc(c.k)} <small class="muted">${esc(c.txt)}</small></span>`).join('')}</div>` : ''}`;
}
function renderBtc() {
  const b = S.btc;
  $('#pBtc').hidden = !b;
  if (!b) return;
  const d = b.data;
  if (!d) {
    $('#btcChip').textContent = '—';
    $('#btcInfo').textContent = b.status?.t ? `sources indisponibles (${b.status.cex.error || b.status.dex.error || 'réseau'}) · nouvel essai dans 1 min` : 'chargement des marchés…';
    return;
  }
  $('#btcChip').textContent = `● ${d.n} MARCHÉS`;
  $('#btcPx').textContent = usd2(d.median);
  $('#btcInfo').textContent = `prix médian · ${b.status.cex.n || 0} plateformes + ${b.status.dex.n || 0} pools DEX · écart max ${pct(d.spreadPct, 3)}`;
  lineChart($('#btcCanvas'), (b.history || []).map(h => [h.t, h.spreadPct]), { color: COL.yellow, digits: 3 });
  $('#btcGaps').html = '<small class="muted">Écart max entre marchés au fil du temps (%) · meilleurs écarts « acheter ici → vendre là » :</small>' + (d.gaps.length ? d.gaps.map(g => `<div class="gap${g.covers ? ' hot' : ''}">${g.covers ? '⚡' : '·'} ${esc(g.buy.name)} ${usd2(g.buy.price)} → ${esc(g.sell.name)} ${usd2(g.sell.price)} · écart ${pct(g.grossPct, 3)} · après frais <b>${pct(g.netPct, 3)}</b>${g.bridge ? ' · bridge entre chaînes' : ''}${g.fresh ? '' : ' · donnée ancienne'}</div>`).join('') : '<small class="muted">Aucun écart notable.</small>');
  $('#btcMarkets').html = d.markets.map(m => `<div><span><a href="${link(m.url)}" target="_blank" rel="noopener">${esc(m.name)}</a> <span class="muted">${esc(m.pair)}</span></span><span>${usd2(m.price)}</span><span class="${Math.abs(m.devPct) > 0.1 ? 'neg' : 'muted'}">${pct(m.devPct, 2)}</span></div>`).join('');
}
// ------------------------------------------------------------------ Forex · Double Structure
const dsOpen = new Set();
const dsTag = d => ({ 'VALIDÉ': 'achat', 'À ATTENDRE': 'attente', 'INVALIDÉ': 'refus' }[d] || '');
const px = x => (x == null ? '—' : String(+(+x).toPrecision(6)));
function renderDs() {
  const X = S.ds;
  $('#pDs').hidden = !X || !X.on;
  if (!X || !X.on) return;
  const sim = X.sim;
  $('#dsChip').textContent = X.running ? '● LECTURE…' : X.err ? '○ DONNÉES INDISPONIBLES' : `● ${X.tfLabel} · ${X.pairsN} PAIRES`;
  $('#dsHead').html = [
    `<span>UNITÉ DE TEMPS <b>${esc(X.tfLabel)}</b></span>`,
    `<span>DERNIÈRE LECTURE <b>${X.lastRun ? hhmm(X.lastRun) : '—'}</b> · relue à chaque clôture</span>`,
    `<span>JOURNAL SIMULÉ <b class="${sim.sumR >= 0 ? 'pos' : 'neg'}">${sim.sumR >= 0 ? '+' : ''}${fmt(sim.sumR, 2)} R</b> · ${sim.wins}/${sim.n} gagnants · ${sim.open} en cours · capital ${fmt(sim.equity, 2)} / ${fmt(sim.capital, 0)}</span>`,
    sim.caps.ok ? '' : `<span class="warn">${esc(sim.caps.why)}</span>`,
    X.err ? `<span class="warn">⚠ ${esc(X.err)}</span>` : '',
  ].join('');
  const icon = ok => (ok === true ? '<span class="v1">✓</span>' : ok === false ? '<span class="v-1">✗</span>' : '<span class="muted">?</span>');
  $('#dsRows').html = X.rows.length ? X.rows.map(r => `<div class="dec" data-ds="${esc(r.pair)}">
      <div class="hd"><span><span class="tag ${dsTag(r.decision)}">${esc(r.decision)}</span> <b class="t">${esc(r.pair)}</b> ${r.side ? `<small class="muted">${esc(r.side)}</small>` : ''}</span><small class="muted">${px(r.price)} · <a href="${esc(r.tv)}" target="_blank" rel="noopener">TradingView ↗</a></small></div>
      <div class="ck"><span></span><span class="muted">${r.shape ? esc(r.shape) : 'Verdict'}</span><span title="${esc(r.why)}">${esc(r.why || '')}${r.zoneHi != null ? ` · zone ${px(r.zoneLo)}–${px(r.zoneHi)}` : ''}${r.entry != null ? ` · entrée ${px(r.entry)} SL ${px(r.sl)} TP ${px(r.tp)} · ratio ${r.rr}` : r.rr != null && r.decision === 'À ATTENDRE' ? ` · SL ${px(r.sl)} TP ${px(r.tp)} · ratio estimé ${r.rr}` : ''}</span></div>
      ${dsOpen.has(r.pair) ? r.checks.map(c => `<div class="ck">${icon(c.ok)}<span>${esc(c.k)}</span><span title="${esc(c.txt)}">${esc(c.txt)}</span></div>`).join('') : ''}</div>`).join('')
    : '<small class="muted">Première lecture en cours (une paire toutes les ~1 s). Le Forex est fermé le week-end : les verdicts restent ceux de la dernière bougie.</small>';
  const sigs = X.signals.map(x => `<div class="st-w"><b>${esc(x.pair)}</b><span title="${esc(x.note)}">${esc(x.side)} ${esc(x.tf >= 60 ? 'H' + x.tf / 60 : 'M' + x.tf)} · ${new Date(x.t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · entrée ${px(x.entry)} SL ${px(x.sl)} TP ${px(x.tp)} · ${x.riskPips} pips${x.taken ? '' : ` · ${esc(x.note)}`}</span><span>${x.rr} R</span></div>`);
  const tr = sim.trades.map(t => `<div class="st-w"><b>${esc(t.pair)}</b><span>${esc(t.side)} · ${t.status === 'open' ? 'en cours' : t.status === 'tp' ? 'objectif atteint' : 'stop touché'} · risque ${fmt(t.riskUsd, 2)}</span><span class="${t.R == null ? '' : t.R >= 0 ? 'pos' : 'neg'}">${t.R == null ? '…' : `${t.R >= 0 ? '+' : ''}${t.R} R`}</span></div>`);
  $('#dsSim').html = [...sigs, ...(tr.length ? ['<div class="st-sub">TRADES SIMULÉS</div>', ...tr] : [])].join('') || '<small class="muted">Aucun setup validé pour l’instant. La méthode est sélective : la plupart des graphiques finissent en « À ATTENDRE » ou « INVALIDÉ ».</small>';
}
$('#dsRows').addEventListener('click', e => { if (e.target.closest('a')) return; const p = e.target.closest('[data-ds]')?.dataset.ds; if (!p) return; dsOpen.has(p) ? dsOpen.delete(p) : dsOpen.add(p); renderDs(); });
$('#dsScan').onclick = () => act('dsScan', {}, 'Paires relues');
$('#dsReset').onclick = () => { if (confirm('Remettre le journal simulé Double Structure à zéro ?')) act('dsResetSim', {}, 'Journal remis à zéro'); };

// ------------------------------------------------------------------ actions US
const usdS = n => (n == null ? '—' : `${n < 0 ? '−' : ''}$${fmt(Math.abs(n), 2)}`);
function renderStocks() {
  const X = S.stocks;
  $('#pStocks').hidden = !X;
  if (!X) return;
  const st = X.status;
  $('#stChip').textContent = !X.on ? '○ ARRÊTÉ' : st.open ? `● MARCHÉ OUVERT · ${st.time} NY` : '○ MARCHÉ FERMÉ';
  const cap = X.capital;
  const next = st.nextOpenMs ? new Date(st.nextOpenMs).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : '—';
  const d = X.day || {};
  $('#stHead').html = [
    `<span class="${X.live ? 'warn' : ''}">MODE <b>${esc(X.modeLabel)}</b></span>`,
    `<span>NEW YORK <b>${esc(st.time)}</b> · ${esc(st.reason)}${st.open ? ` · tout clôturé à ${esc(st.flatBy)}` : ` · ouverture ${esc(next)} (heure de ton PC)`}</span>`,
    cap ? `<span>CAPITAL <b>${usdS(cap.equity)}</b>${cap.cash != null ? ` · liquidités ${usdS(cap.cash)}` : ''}${cap.daytrades != null ? ` · day trades 5 j : ${cap.daytrades}` : ''}</span>` : '',
    `<span>AUJOURD’HUI <b class="${(d.pnl || 0) >= 0 ? 'pos' : 'neg'}">${usdS(d.pnl || 0)}</b> · risque ${usdS(d.riskUsed || 0)} / ${usdS(d.limit)} · trades ${d.entries || 0}/${Number(d.maxTrades) > 0 ? d.maxTrades : '∞'}</span>`,
    `<span>TOTAL <b class="${X.pnlTotal >= 0 ? 'pos' : 'neg'}">${usdS(X.pnlTotal)}</b> · ${X.wins}/${X.n} gagnants</span>`,
    X.err ? `<span class="warn">⚠ ${esc(X.err)}</span>` : '',
    st.calendarKnown ? '' : '<span class="warn">calendrier NYSE inconnu pour cette année</span>',
  ].join('');
  const icon = ok => (ok ? '<span class="v1">✓</span>' : '<span class="v-1">✗</span>');
  $('#stDecisions').html = X.decisions.length ? X.decisions.map(x => `<div class="dec">
      <div class="hd"><span><span class="tag ${x.verdict}">${x.verdict.toUpperCase()}</span> <b class="t">${esc(x.sym)}</b></span><small class="muted">${hhmm(x.t)}</small></div>
      ${x.checks.map(c => `<div class="ck">${icon(c.ok)}<span>${esc(c.k)}</span><span title="${esc(c.txt)}">${esc(c.txt)}</span></div>`).join('')}
      ${x.verdict !== 'achat' ? `<div class="ck"><span></span><span class="v-1">Raison</span><span title="${esc(x.why)}">${esc(x.why)}</span></div>` : ''}</div>`).join('')
    : `<small class="muted">Aucune cassure analysée pour l’instant. ${st.open ? 'Le bot surveille les actions de ta liste et attend qu’une bougie de 5 min clôture au-dessus du range des 15 premières minutes.' : 'Le day trader démarre seul à l’ouverture de Wall Street (15 h 30, heure de Paris).'} Chaque cassure passe ensuite le Time Machine (10 000 rejeux), la taille et le contrôle de risque avant tout ordre.</small>`;
  const pos = X.positions.map(p => `<div class="st-w"><b>${esc(p.symbol)}</b><span>${p.qty} × ${fmt(p.entry, 2)} · stop ${fmt(p.stop, 2)} · objectif ${fmt(p.target, 2)}${p.price ? ` · maintenant ${fmt(p.price, 2)}` : ''}</span><span class="${p.price >= p.entry ? 'pos' : 'neg'}">${p.price ? usdS((p.price - p.entry) * p.qty) : 'ouverte'}</span></div>`);
  const tr = X.trades.slice(0, 12).map(t => `<div class="st-w"><b>${esc(t.symbol)}</b><span>${esc(t.date)} · ${t.qty} × ${fmt(t.entry, 2)} → ${fmt(t.exit, 2)} · ${esc(t.reason)}</span><span class="${t.pnl >= 0 ? 'pos' : 'neg'}">${usdS(t.pnl)}</span></div>`);
  $('#stPositions').html = [...pos, ...tr].join('') || '<small class="muted">Aucun trade d’actions pour l’instant.</small>';
  $('#stWatch').html = X.watch.map(w => `<div class="st-w"><b>${esc(w.sym)}</b><span title="${esc(w.why)}">${esc(w.why || w.state)}</span><span>${w.price ? fmt(w.price, 2) : ''}</span></div>`).join('') || '<small class="muted">La liste se remplit pendant la séance de New York.</small>';
  document.querySelectorAll('#stMode button').forEach(b => b.classList.toggle('on', b.dataset.m === X.mode));
}
$('#stMode').onclick = e => {
  const m = e.target.dataset.m; if (!m || !S?.stocks || m === S.stocks.mode) return;
  if (m !== 'sim' && !S.stocks.hasKeys) { toast('Ajoute d’abord tes clés Alpaca (bouton « Clés Alpaca »)', 5000); return; }
  if (m === 'alpaca-live') {
    const typed = prompt('ARGENT RÉEL : le bot achètera et vendra des actions seul sur ton compte Alpaca, sans te demander à chaque ordre. Tu peux perdre la somme engagée.\n\nVérifie d’abord en « Alpaca papier » pendant plusieurs semaines.\n\nTape REEL pour confirmer :');
    if (typed !== 'REEL') return;
    act('stocksMode', { mode: m, confirm: 'REEL' }, 'Actions US : argent réel activé');
    return;
  }
  act('stocksMode', { mode: m }, m === 'sim' ? 'Actions US : simulation' : 'Actions US : compte papier Alpaca');
};
$('#btnX').onclick = () => S && dialog(`<h3>CLÉ DE L’API X (TWITTER)</h3>
  <p class="muted" style="font-size:12px">Avec cette clé, le bot compte minute par minute les posts X qui citent l’adresse de chaque memecoin : bonus à l’achat quand le buzz monte, revente du bénéfice quand il retombe. Sans clé, il utilise seulement les infos pump.fun (compte X, Telegram, site, créateur).</p>
  <p class="muted" style="font-size:12px"><b>L’API X est payante à l’usage</b> (crédits achetés sur console.x.com, ≈ 0,005 $ par appel). Le bot fait au plus <b>${esc(S.settings.xMaxPerHour ?? 60)} appels par heure</b> (réglage « API X : appels max par heure »). Crée une app sur console.x.com → Keys and tokens → <b>Bearer Token</b>. La clé reste sur ce PC (dossier data) et n’est envoyée qu’à X ; valider fait 1 appel de vérification.</p>
  <p style="font-size:12px">État : <b>${esc(S.social?.x || '—')}</b>${S.social?.hasXKey ? ` · ${esc(S.social.xCallsHour ?? 0)} appel(s) la dernière heure` : ''} · API pump.fun : ${esc(S.social?.pumpApi || '—')}</p>
  <label class="f"><span>Bearer Token</span><input type="password" name="token" autocomplete="off" required></label>
  ${S.social?.hasXKey ? '<p class="muted" style="font-size:12px">Une clé est déjà enregistrée : en valider une nouvelle la remplace. <a href="#" id="xForget">Effacer la clé</a></p>' : ''}`,
fd => act('xKey', { token: fd.get('token') }, 'Clé X enregistrée et vérifiée'));
document.addEventListener('click', e => { if (e.target.id === 'xForget') { e.preventDefault(); if (confirm('Effacer la clé X de ce PC ?')) act('xForget', {}, 'Clé X effacée').then(() => $('#dlg').close()); } });
$('#stKeys').onclick = () => S && dialog(`<h3>CLÉS ALPACA</h3>
  <p class="muted" style="font-size:12px">Crée un compte gratuit sur alpaca.markets, puis dans le tableau de bord <b>Paper Trading</b> → API Keys → Generate. Les clés restent sur ce PC (dossier data) et ne sont jamais affichées ni envoyées ailleurs qu’à Alpaca. Pour le réel, il faut les clés du compte réel.</p>
  <label class="f"><span>API Key ID</span><input type="text" name="keyId" autocomplete="off" required></label>
  <label class="f"><span>Secret Key</span><input type="password" name="secret" autocomplete="off" required></label>
  ${S.stocks?.hasKeys ? '<p class="muted" style="font-size:12px">Des clés sont déjà enregistrées : en valider de nouvelles les remplace. <a href="#" id="stForget">Effacer les clés</a></p>' : ''}`,
fd => act('alpacaKeys', { keyId: fd.get('keyId'), secret: fd.get('secret') }, 'Clés Alpaca enregistrées et vérifiées'));
document.addEventListener('click', e => { if (e.target.id === 'stForget') { e.preventDefault(); if (confirm('Effacer les clés Alpaca de ce PC ?')) act('alpacaForget', {}, 'Clés effacées').then(() => $('#dlg').close()); } });
$('#stFlat').onclick = () => { if (confirm('Clôturer toutes les positions actions maintenant ?')) act('stocksFlatten', {}, 'Positions actions clôturées'); };
$('#stReset').onclick = () => { if (confirm('Remettre la simulation actions à zéro (capital de départ, historique effacé) ?')) act('stocksResetSim', {}, 'Simulation actions remise à zéro'); };

$('#btnMission').onclick = () => { if (confirm('Nouveau départ de la mission ? Le capital actuel devient la référence et les frais repartent de zéro.')) act('missionReset', {}, 'Mission : nouveau départ'); };

// ------------------------------------------------------------------ dialogues
function dialog(html, onSubmit) {
  const d = $('#dlg'), f = $('#dlgForm');
  f.innerHTML = html + '<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" value="cancel" formnovalidate>Fermer</button><button class="btn go" value="ok" id="dlgOk">Valider</button></div>';
  if (!onSubmit) f.querySelector('#dlgOk').remove();
  f.onsubmit = async e => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    try { const keep = await onSubmit(new FormData(f)); if (keep !== true) d.close(); } catch { /* toast déjà affiché */ }
  };
  d.showModal();
}
function walletDialog() {
  const w = S.wallet;
  const keep = `<label class="f"><span>Garder déverrouillé sur ce PC (le bot redémarre seul)</span><input type="checkbox" name="keep"${w.remembered ? ' checked' : ''}></label>`;
  const warn = '<p class="muted" style="font-size:12px">Le bot trade avec SON propre wallet, chiffré par ton mot de passe sur ce PC. Envoie-lui des SOL depuis Phantom. Phantom ne peut pas être piloté automatiquement.</p>';
  if (!w.exists) {
    return dialog(`<h3>WALLET DU BOT</h3>${warn}
      <label class="f"><span>Mot de passe (6 caractères min.)</span><input type="password" name="password" minlength="6" required autocomplete="new-password"></label>
      <label class="f"><span>Importer une clé privée (vide = créer un nouveau wallet)</span><input type="text" name="secret" autocomplete="off"></label>${keep}`,
    async fd => {
      const body = { password: fd.get('password'), keep: !!fd.get('keep') };
      if (fd.get('secret')) { await act('walletImport', { ...body, secret: fd.get('secret').trim() }, 'Wallet importé'); return; }
      const { secret } = await act('walletCreate', body, 'Wallet créé');
      setTimeout(() => dialog(`<h3>SAUVEGARDE TA CLÉ PRIVÉE</h3><p>Note-la hors ligne. Sans elle et sans le mot de passe, les fonds sont perdus.</p><div class="addr">${esc(secret)}</div>`), 50);
    });
  }
  if (!w.unlocked) {
    return dialog(`<h3>DÉVERROUILLER LE WALLET</h3><div class="addr">${esc(w.pubkey)}</div>
      <label class="f"><span>Mot de passe</span><input type="password" name="password" required></label>${keep}`,
    fd => act('walletUnlock', { password: fd.get('password'), keep: !!fd.get('keep') }, 'Wallet déverrouillé'));
  }
  dialog(`<h3>WALLET DU BOT</h3><p class="muted">Adresse à alimenter depuis Phantom (réseau Solana) :</p><div class="addr">${esc(w.pubkey)}</div>
    <p><a href="solana:${esc(w.pubkey)}" class="btn">Ouvrir dans Phantom</a> <button type="button" class="btn" id="cpy">Copier l’adresse</button></p>
    <fieldset><legend>Retirer vers Phantom</legend>
      <label class="f"><span>Adresse de destination</span><input type="text" name="to" value="${esc(S.settings.phantomAddress || '')}"></label>
      <label class="f"><span>Montant SOL (ou « max »)</span><input type="text" name="sol" value="max"></label>
      <button type="button" class="btn" id="wd">Retirer</button></fieldset>
    <fieldset><legend>Sécurité</legend><label class="f"><span>Mot de passe (pour exporter)</span><input type="password" name="pw"></label>
      <button type="button" class="btn" id="exp">Exporter la clé</button> <button type="button" class="btn danger" id="lock">Verrouiller</button></fieldset>`);
  const f = $('#dlgForm');
  f.querySelector('#cpy').onclick = () => navigator.clipboard.writeText(w.pubkey).then(() => toast('Adresse copiée'));
  f.querySelector('#wd').onclick = () => { const fd = new FormData(f); if (confirm(`Retirer ${fd.get('sol')} SOL vers ${fd.get('to')} ?`)) act('withdraw', { to: fd.get('to').trim(), sol: fd.get('sol').trim() }, 'Retrait envoyé'); };
  f.querySelector('#exp').onclick = () => act('walletExport', { password: new FormData(f).get('pw') }).then(({ secret }) => { f.querySelector('#exp').insertAdjacentHTML('afterend', `<div class="addr" style="margin-top:8px">${esc(secret)}</div>`); });
  f.querySelector('#lock').onclick = () => act('walletLock', {}, 'Wallet verrouillé').then(() => $('#dlg').close());
}
function settingsDialog() {
  const s = S.settings;
  const html = S.fields.map(([title, list]) => `<fieldset><legend>${esc(title)}</legend>${list.map(([k, label, type]) => {
    if (type === 'bool') return `<label class="f"><span>${esc(label)}</span><input type="checkbox" name="${k}"${s[k] ? ' checked' : ''}></label>`;
    if (type === 'num') return `<label class="f"><span>${esc(label)}</span><input type="number" step="any" name="${k}" value="${esc(s[k])}"></label>`;
    return `<label class="f"><span>${esc(label)}</span><input type="text" name="${k}" value="${esc(s[k] ?? '')}" autocomplete="off"></label>`;
  }).join('')}</fieldset>`).join('');
  dialog(`<h3>RÉGLAGES</h3>${html}<button type="button" class="btn danger" id="rst">Remettre la simulation à zéro</button>`, fd => {
    const values = {};
    for (const [, list] of S.fields) for (const [k, , type] of list) values[k] = type === 'bool' ? fd.has(k) : fd.get(k);
    return act('settings', { values }, 'Réglages enregistrés');
  });
  $('#rst').onclick = () => confirm('Remettre la simulation à zéro ?') && act('resetPaper', {}, 'Simulation remise à zéro');
}

// ------------------------------------------------------------------ événements
$('#btnRun').onclick = () => (S.running ? act('stop', {}, 'Scan arrêté (les positions restent surveillées)') : act('start', {}, 'Bot démarré'));
$('#modeSeg').onclick = e => {
  const m = e.target.dataset.mode; if (!m || m === S.mode) return;
  const g = S.golive;
  const report = g ? `\n\nContrôle avant le réel : ${g.passed}/${g.total}\n` + g.checks.map(c => `${c.ok ? '✓' : '✗'} ${c.k} : ${c.txt}`).join('\n') : '';
  if (m === 'live' && !confirm(`Mode RÉEL : le bot achète et vend seul avec les SOL de son wallet. Les memecoins sont extrêmement risqués.${report}${g && !g.ready ? '\n\n⚠ La simulation ne prouve pas encore que la stratégie gagne. Passer en réel quand même ?' : '\n\nContinuer ?'}`)) return;
  act('mode', { mode: m, force: m === 'live' }, m === 'live' ? 'Mode réel activé' : 'Mode simulation');
};
$('#btnWallet').onclick = () => S && walletDialog();
$('#btnSettings').onclick = () => S && settingsDialog();
$('#btnNews').onclick = () => act('refreshNews', {}, 'Actualité rechargée');
$('#btnSellAll').onclick = () => confirm('Vendre toutes les positions maintenant ?') && act('sellAll', {}, 'Ventes envoyées');
$('#btnBuy').onclick = () => { const m = $('#buyMint').value.trim(); if (m) act('buy', { mint: m }, 'Achat envoyé').then(() => { $('#buyMint').value = ''; }); };
$('#positions').onclick = e => { const id = e.target.dataset.sell; if (id) act('sell', { id }, 'Vente envoyée'); };
$('#chTabs').innerHTML = [['15 min', 900e3], ['1 h', 3600e3], ['tout', Infinity]].map(([l, v]) => `<button data-r="${v}"${v === range ? ' class="on"' : ''}>${l}</button>`).join('');
$('#chTabs').onclick = e => { if (!e.target.dataset.r) return; range = Number(e.target.dataset.r); $('#chTabs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); render(); };
setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString('fr-FR'); }, 1000);
addEventListener('resize', () => render());

function connect() {
  const es = new EventSource('/events');
  es.onmessage = e => { S = JSON.parse(e.data); render(); };
  es.onerror = () => { $('#chips').html = '<span class="chip ko">serveur du bot arrêté — relance RugSniper-PC</span>'; };
}
fetch('/api/state').then(r => r.json()).then(s => { S = s; render(); }).catch(() => {});
connect();
requestAnimationFrame(netLoop);
