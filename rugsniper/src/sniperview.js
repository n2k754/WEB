// Tableau de bord « Sniper » (téléphone et PC, même code) : wallet et PnL en direct, positions, lancements
// pump.fun suivis, historique des trades, réglages rapides du sniper.
// Les données viennent d'une fonction vm() (moteur dans la page sur téléphone, serveur local sur PC).
import { windowed } from './series.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 3) => (x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const sg = (x, d = 3) => (x == null || !Number.isFinite(x) ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf(Math.abs(x), d)}`);
const usd = x => (x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('fr-FR', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(x) < 100 ? 2 : 0 }));
const ago = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)}`; };
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const cls = x => (x > 0 ? 'up' : x < 0 ? 'dn' : '');
const arrow = x => (x > 0 ? '▲' : x < 0 ? '▼' : '•');
const xs = m => 'x' + String(m).replace('.', ',');

const RANGES = [['live', 'Direct', 15 * 60_000], ['1h', '1 h', 3_600_000], ['24h', '24 h', 86_400_000], ['all', 'Tout', Infinity]];
const COL = { up: '#22c55e', dn: '#ef4444', line: '#9b8cff', grid: '#1f2633', ink: '#e6edf3', mute: '#8b949e' };

const CSS = `
.sn{--bg:#0b0f17;--card:#111723;--edge:#1f2633;--ink:#e6edf3;--mute:#8b949e;--up:${COL.up};--dn:${COL.dn};--acc:#9b8cff;color:var(--ink);font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.sn *{box-sizing:border-box}.sn .num{font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.sn .up{color:var(--up)}.sn .dn{color:var(--dn)}.sn .mute{color:var(--mute)}.sn small{font-size:12px}
.sn-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.sn-brand{font-weight:800;font-size:18px;letter-spacing:.3px}.sn-brand i{font-style:normal;color:var(--acc)}
.sn-pill{border:1px solid var(--edge);border-radius:99px;padding:3px 10px;font-size:12px;font-weight:700}
.sn-pill.live{border-color:var(--dn);color:var(--dn)}.sn-pill.paper{border-color:#3b82f6;color:#93c5fd}
.sn-dot{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--mute)}.sn-dot::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--mute)}
.sn-dot.on::before{background:var(--up);box-shadow:0 0 8px var(--up)}
.sn-links{display:flex;gap:8px;margin-left:auto}.sn-links a{color:var(--mute);text-decoration:none;border:1px solid var(--edge);border-radius:8px;padding:5px 10px;font-size:13px}
.sn-links a:hover{color:var(--ink)}
.sn-power{border:0;border-radius:10px;padding:10px 18px;font-weight:800;font-size:14px;cursor:pointer;background:var(--up);color:#04110a}
.sn-power.stop{background:var(--dn);color:#fff}
.sn-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px}
.sn-kpi{background:var(--card);border:1px solid var(--edge);border-radius:12px;padding:12px}
.sn-kpi b{display:block;font-size:22px;margin:2px 0}.sn-kpi .lbl{font-size:12px;color:var(--mute);text-transform:uppercase;letter-spacing:.5px}
.sn-grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:12px}
.sn-card{background:var(--card);border:1px solid var(--edge);border-radius:12px;padding:14px;min-width:0}
.sn-card h3{margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:.6px;color:var(--mute);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sn-card h3 .r{margin-left:auto;display:flex;gap:4px}
.sn-seg button{background:transparent;border:1px solid var(--edge);color:var(--mute);border-radius:7px;padding:3px 8px;font-size:12px;cursor:pointer}
.sn-seg button.on{background:#1c2433;color:var(--ink);border-color:#2f3b52}
.sn-wide{grid-column:1/-1}
.sn-big{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:6px}.sn-big b{font-size:26px}
.sn-chartbox{position:relative}.sn-chartbox svg{display:block;width:100%;overflow:visible}
.sn-tip{position:absolute;pointer-events:none;background:#0b0f17ee;border:1px solid var(--edge);border-radius:8px;padding:6px 9px;font-size:12px;white-space:nowrap;display:none;z-index:2}
.sn-table{width:100%;border-collapse:collapse;font-size:13px}.sn-table th{text-align:left;color:var(--mute);font-weight:600;font-size:11px;text-transform:uppercase;padding:6px 6px;border-bottom:1px solid var(--edge)}
.sn-table td{padding:7px 6px;border-bottom:1px solid #161d29;vertical-align:middle}.sn-table td.n{text-align:right;white-space:nowrap}.sn-table th.n{text-align:right}
.sn-table a{color:var(--ink);text-decoration:none;font-weight:700}.sn-scroll{overflow:auto;max-height:340px}
.sn-sell{background:transparent;border:1px solid var(--dn);color:var(--dn);border-radius:7px;padding:4px 9px;cursor:pointer;font-weight:700;font-size:12px}
.sn-feed{list-style:none;margin:0;padding:0;max-height:340px;overflow:auto}.sn-feed li{display:flex;gap:8px;align-items:baseline;padding:6px 0;border-bottom:1px solid #161d29;font-size:13px}
.sn-feed .tag{font-size:11px;border-radius:6px;padding:1px 6px;border:1px solid var(--edge);white-space:nowrap}
.sn-feed .tag.ok{border-color:var(--up);color:var(--up)}.sn-feed .tag.ko{color:var(--mute)}.sn-feed .tag.buy{background:var(--up);color:#04110a;border-color:var(--up)}
.sn-feed .why{color:var(--mute);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.sn-cfg label{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #161d29;font-size:13px}
.sn-cfg input[type=number],.sn-cfg input[type=text]{width:96px;background:#0b0f17;border:1px solid var(--edge);color:var(--ink);border-radius:7px;padding:5px 7px;font:inherit;text-align:right}
.sn-cfg input[type=checkbox]{width:18px;height:18px;accent-color:var(--up)}
.sn-cfg .save{margin-top:10px;width:100%;border:0;border-radius:9px;padding:9px;font-weight:800;background:#1c2433;color:var(--ink);cursor:pointer}
.sn-log{font:12px/1.5 ui-monospace,Menlo,monospace;max-height:220px;overflow:auto}.sn-log .err{color:var(--dn)}.sn-log .warn{color:#f59e0b}.sn-log .ok{color:var(--up)}
.sn-note{font-size:12px;color:var(--mute);margin:8px 0 0}
@media (max-width:820px){.sn-grid{grid-template-columns:minmax(0,1fr)}.sn-links{margin-left:0}.sn-big b{font-size:22px}.sn-kpi b{font-size:19px}}
@media (max-width:600px){.sn{font-size:13px}.sn-brand{font-size:16px}.sn-power{padding:8px 14px;margin-left:auto}
.sn-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.sn-kpi{padding:10px;min-width:0;overflow:hidden}.sn-kpi:last-child{grid-column:1/-1}
.sn-kpi b{font-size:16px;white-space:nowrap}.sn-kpi small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sn-kpi .lbl{font-size:11px}
.sn-card{padding:12px}.sn-card h3 .r{margin-left:0;width:100%;justify-content:space-between}.sn-big b{font-size:20px}.sn-big span{font-size:12px}
.sn-table .hm{display:none}.sn-cfg{order:5}.sn-table td,.sn-table th{padding:6px 4px}}
`;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('sn-css')) return;
  const st = document.createElement('style'); st.id = 'sn-css'; st.textContent = CSS; document.head.appendChild(st);
}

/**
 * @param root     élément hôte
 * @param vm       () => état (voir README / desktop/public/sniper.js)
 * @param actions  { toggle, sell(id), sellAll, save(values) → Promise }
 * @param opts     { links: [[href, texte]], compact }
 */
export function mountSniper(root, vm, actions, opts = {}) {
  injectCss();
  let range = 'live', unit = 'sol', liveBuf = [], dirty = false, visible = true;
  root.innerHTML = `<div class="sn">
    <div class="sn-top">
      <div class="sn-brand">🎯 RugSniper <i>Sniper</i></div>
      <span class="sn-pill" id="snMode">…</span><span class="sn-dot" id="snConn">…</span>
      ${opts.links?.length ? `<div class="sn-links">${opts.links.map(([h, t]) => `<a href="${esc(h)}">${esc(t)}</a>`).join('')}</div>` : ''}
      <button class="sn-power" id="snPower" type="button">▶ Démarrer</button>
    </div>
    <div class="sn-kpis" id="snKpis"></div>
    <div class="sn-grid">
      <div class="sn-card">
        <h3>Évolution du wallet <span class="r"><span class="sn-seg" id="snRange">${RANGES.map(([k, l]) => `<button type="button" data-r="${k}">${l}</button>`).join('')}</span>
          <span class="sn-seg" id="snUnit"><button type="button" data-u="sol">SOL</button><button type="button" data-u="usd">$</button></span></span></h3>
        <div class="sn-big" id="snBig"></div>
        <div class="sn-chartbox" id="snChartBox"><svg id="snChart" role="img" aria-label="Évolution de la valeur du wallet"></svg><div class="sn-tip" id="snTip"></div></div>
      </div>
      <div class="sn-card sn-cfg">
        <h3>Réglages du sniper</h3>
        <form id="snCfg">
          <label>Sniping automatique pump.fun <input type="checkbox" name="snipeOn"></label>
          <label>100 % sniping (rien d’autre) <input type="checkbox" name="snipeOnly"></label>
          <label>Mise max par trade (% du capital) <input type="number" step="any" min="1" max="100" name="maxTradePct"></label>
          <label>Vente auto à x… <input type="text" name="sellAtX" placeholder="2,3,10"></label>
          <label>Stop loss (%) <input type="number" step="any" min="5" max="90" name="snipeStopPct"></label>
          <label>Slippage (%) <input type="number" step="any" min="1" max="50" name="slipPct"></label>
          <label>Positions en même temps (max) <input type="number" step="1" min="1" max="20" name="maxPositions"></label>
          <button class="save" type="submit">Enregistrer</button>
        </form>
        <p class="sn-note" id="snCfgNote"></p>
      </div>
      <div class="sn-card sn-wide">
        <h3>Positions ouvertes <span class="mute" id="snPosN"></span><span class="r"><button class="sn-sell" type="button" id="snSellAll">Tout vendre</button></span></h3>
        <div class="sn-scroll" id="snPos"></div>
      </div>
      <div class="sn-card">
        <h3>PnL par trade <span class="mute" id="snBarsN"></span></h3>
        <div class="sn-chartbox" id="snBarsBox"><svg id="snBars" role="img" aria-label="Gain ou perte de chaque trade"></svg><div class="sn-tip" id="snTip2"></div></div>
        <p class="sn-note" id="snPerf"></p>
      </div>
      <div class="sn-card">
        <h3>Lancements pump.fun en direct</h3>
        <ul class="sn-feed" id="snFeed"></ul>
      </div>
      <div class="sn-card sn-wide">
        <h3>Historique des trades</h3>
        <div class="sn-scroll" id="snHist"></div>
      </div>
      <div class="sn-card sn-wide">
        <h3>Journal</h3>
        <div class="sn-log" id="snLog"></div>
      </div>
    </div>
  </div>`;
  const $ = s => root.querySelector(s);
  const form = $('#snCfg');

  $('#snPower').onclick = () => actions.toggle?.();
  $('#snSellAll').onclick = () => actions.sellAll?.();
  $('#snRange').onclick = e => { const b = e.target.closest('[data-r]'); if (b) { range = b.dataset.r; render(); } };
  $('#snUnit').onclick = e => { const b = e.target.closest('[data-u]'); if (b) { unit = b.dataset.u; render(); } };
  $('#snPos').onclick = e => { const b = e.target.closest('[data-sell]'); if (b) actions.sell?.(b.dataset.sell); };
  form.oninput = () => { dirty = true; };
  form.onsubmit = async e => {
    e.preventDefault();
    const f = form.elements, num = (k, d) => { const v = parseFloat(String(f[k].value).replace(',', '.')); return Number.isFinite(v) ? v : d; };
    const values = {
      snipeOn: f.snipeOn.checked, snipeOnly: f.snipeOnly.checked,
      maxTradePct: Math.min(100, Math.max(1, num('maxTradePct', 10))),
      sellAtX: f.sellAtX.value.trim(),
      snipeStopPct: Math.min(90, Math.max(5, num('snipeStopPct', 20))),
      slippageBps: Math.round(Math.min(50, Math.max(1, num('slipPct', 15))) * 100),
      maxPositions: Math.round(Math.min(20, Math.max(1, num('maxPositions', 5)))),
    };
    try { await actions.save?.(values); dirty = false; $('#snCfgNote').textContent = '✓ Réglages enregistrés'; } catch (err) { $('#snCfgNote').textContent = `⚠ ${err.message}`; }
    render();
  };

  // ------------------------------------------------------------------ graphique du wallet (ligne + aire, survol)
  let chartPts = [], hoverEv = null;
  function drawWallet(V) {
    const box = $('#snChartBox'), svg = $('#snChart');
    const W = Math.max(280, box.clientWidth || 600), H = opts.compact ? 170 : 240, padL = 8, padR = 58, padT = 10, padB = 22;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
    const rate = unit === 'usd' ? V.solUsd || 0 : 1;
    const src = range === 'live' ? (V.live?.length ? V.live : liveBuf) : V.hist || [];
    const ms = RANGES.find(r => r[0] === range)[2];
    let pts = windowed(src, ms, Date.now()).map(([t, v]) => [t, v * rate]);
    if (V.equity != null && (!pts.length || Date.now() - pts.at(-1)[0] > 500)) pts.push([Date.now(), V.equity * rate]);
    chartPts = pts;
    if (pts.length < 2 || (unit === 'usd' && !V.solUsd)) {
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" fill="${COL.mute}" font-size="13" text-anchor="middle">${unit === 'usd' && !V.solUsd ? 'Prix du SOL indisponible' : 'La courbe se dessine dès que le bot tourne'}</text>`;
      return;
    }
    const t0 = pts[0][0], t1 = pts.at(-1)[0];
    let lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1]));
    const startV = V.pnl?.start != null ? V.pnl.start * rate : null;
    if (startV != null && range !== 'live' && startV > lo - (hi - lo) && startV < hi + (hi - lo)) { lo = Math.min(lo, startV); hi = Math.max(hi, startV); }
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.002 || 0.001; lo -= pad; hi += pad;
    const X = t => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - padR);
    const Y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const up = pts.at(-1)[1] >= pts[0][1], c = up ? COL.up : COL.dn;
    const line = pts.map(([t, v], i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const d = unit === 'usd' ? 2 : 4;
    const grid = [0, 0.5, 1].map(f => { const v = lo + (hi - lo) * (1 - f); const y = Y(v); return `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="${COL.grid}"/><text x="${W - padR + 6}" y="${y + 4}" fill="${COL.mute}" font-size="11">${unit === 'usd' ? usd(v) : nf(v, d)}</text>`; }).join('');
    const ref = startV != null && startV >= lo && startV <= hi ? `<line x1="${padL}" x2="${W - padR}" y1="${Y(startV)}" y2="${Y(startV)}" stroke="${COL.mute}" stroke-dasharray="4 4" opacity=".7"/><text x="${padL + 4}" y="${Y(startV) - 4}" fill="${COL.mute}" font-size="10">capital de départ</text>` : '';
    svg.innerHTML = `<defs><linearGradient id="snG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".28"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
      ${grid}${ref}
      <path d="${line}L${X(t1)},${H - padB}L${X(t0)},${H - padB}Z" fill="url(#snG)"/>
      <path d="${line}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="${X(t1)}" cy="${Y(pts.at(-1)[1])}" r="4" fill="${c}" stroke="#111723" stroke-width="2"/>
      <text x="${padL}" y="${H - 6}" fill="${COL.mute}" font-size="11">${hm(t0)}</text><text x="${W - padR}" y="${H - 6}" fill="${COL.mute}" font-size="11" text-anchor="end">${hm(t1)}</text>
      <g id="snHover" style="display:none"><line id="snHx" y1="${padT}" y2="${H - padB}" stroke="${COL.mute}" stroke-width="1"/><circle id="snHc" r="5" fill="${c}" stroke="#111723" stroke-width="2"/></g>
      <rect x="0" y="0" width="${W}" height="${H}" fill="transparent" id="snHit"/>`;
    const hit = svg.querySelector('#snHit'), tip = $('#snTip'), g = svg.querySelector('#snHover');
    const move = ev => {
      const r = svg.getBoundingClientRect(), px = ((ev.touches?.[0]?.clientX ?? ev.clientX) - r.left) * (W / r.width);
      let best = 0, bd = Infinity;
      pts.forEach(([t], i) => { const dd = Math.abs(X(t) - px); if (dd < bd) { bd = dd; best = i; } });
      const [t, v] = pts[best], ch = v - pts[0][1];
      g.style.display = ''; g.querySelector('#snHx').setAttribute('x1', X(t)); g.querySelector('#snHx').setAttribute('x2', X(t));
      g.querySelector('#snHc').setAttribute('cx', X(t)); g.querySelector('#snHc').setAttribute('cy', Y(v));
      tip.style.display = 'block';
      tip.innerHTML = `<span class="mute">${new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span><br><b class="num">${unit === 'usd' ? usd(v) : nf(v, 4) + ' SOL'}</b> <span class="num ${cls(ch)}">${arrow(ch)} ${unit === 'usd' ? usd(ch) : sg(ch, 4)}</span>`;
      const left = (X(t) / W) * r.width;
      tip.style.left = `${Math.min(r.width - tip.offsetWidth, Math.max(0, left - tip.offsetWidth / 2))}px`; tip.style.top = '-8px';
    };
    const leave = () => { hoverEv = null; g.style.display = 'none'; tip.style.display = 'none'; };
    const track = ev => { hoverEv = { clientX: ev.touches?.[0]?.clientX ?? ev.clientX }; move(hoverEv); };
    if (hoverEv) move(hoverEv);   // survol gardé quand la courbe se met à jour
    hit.onmousemove = track; hit.ontouchstart = track; hit.ontouchmove = track; hit.onmouseleave = leave; hit.ontouchend = leave;
  }

  // ------------------------------------------------------------------ PnL par trade (barres au-dessus / en dessous de zéro)
  function drawBars(trades) {
    const box = $('#snBarsBox'), svg = $('#snBars');
    const list = trades.slice(0, 40).reverse();
    const W = Math.max(240, box.clientWidth || 400), H = 150, padT = 8, padB = 8;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
    if (!list.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" fill="${COL.mute}" font-size="13" text-anchor="middle">Aucun trade terminé</text>`; return; }
    const vals = list.map(t => t.net ?? t.pnlSol ?? 0), m = Math.max(...vals.map(Math.abs)) || 1;
    const y0 = padT + (H - padT - padB) / 2, half = (H - padT - padB) / 2;
    const slot = W / Math.max(list.length, 12), bw = Math.max(3, slot - 2);
    svg.innerHTML = `<line x1="0" x2="${W}" y1="${y0}" y2="${y0}" stroke="${COL.mute}" opacity=".5"/>` + list.map((t, i) => {
      const v = vals[i], h = Math.max(2, (Math.abs(v) / m) * half), x = i * slot + 1, y = v >= 0 ? y0 - h : y0;
      return `<rect data-i="${i}" x="${x}" y="${y}" width="${bw}" height="${h}" rx="${Math.min(4, bw / 2)}" fill="${v >= 0 ? COL.up : COL.dn}"/>`
        + `<rect data-i="${i}" x="${i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/>`;
    }).join('');
    const tip = $('#snTip2');
    svg.onmousemove = svg.ontouchstart = ev => {
      const el = (ev.touches?.[0] ? document.elementFromPoint(ev.touches[0].clientX, ev.touches[0].clientY) : ev.target)?.closest?.('[data-i]');
      if (!el) { tip.style.display = 'none'; return; }
      const t = list[+el.dataset.i], v = vals[+el.dataset.i], r = svg.getBoundingClientRect();
      tip.style.display = 'block';
      tip.innerHTML = `<b>${esc(t.sym)}</b> <span class="num ${cls(v)}">${arrow(v)} ${sg(v, 4)} SOL</span>${t.x ? ` · ${xs((Math.round(t.x * 100) / 100))}` : ''}<br><span class="mute">${esc(String(t.reason || '').slice(0, 70))}</span>`;
      const left = ((+el.dataset.i + 0.5) * slot / W) * r.width;
      tip.style.left = `${Math.min(r.width - tip.offsetWidth, Math.max(0, left - tip.offsetWidth / 2))}px`; tip.style.top = '-8px';
    };
    svg.onmouseleave = svg.ontouchend = () => { tip.style.display = 'none'; };
  }

  // ------------------------------------------------------------------ rendu
  function render() {
    if (!visible) return;
    const V = vm();
    if (!V) return;
    const now = Date.now();
    if (V.equity != null && (!liveBuf.length || now - liveBuf.at(-1)[0] >= 900)) { liveBuf.push([now, V.equity]); if (liveBuf.length > 900) liveBuf.shift(); }
    const P = V.pnl || {}, live = V.live === true || V.mode === 'live';
    $('#snMode').textContent = V.mode === 'live' ? 'ARGENT RÉEL' : 'SIMULATION';
    $('#snMode').className = 'sn-pill ' + (V.mode === 'live' ? 'live' : 'paper');
    $('#snConn').textContent = V.running ? `sniper actif · ${V.watching ?? 0} tokens suivis` : 'en pause';
    $('#snConn').className = 'sn-dot' + (V.running ? ' on' : '');
    const pw = $('#snPower'); pw.textContent = V.running ? '■ Arrêter' : '▶ Démarrer'; pw.className = 'sn-power' + (V.running ? ' stop' : '');
    const u = V.solUsd;
    const tile = (lbl, main, sub, c = '') => `<div class="sn-kpi"><span class="lbl">${lbl}</span><b class="num ${c}">${main}</b><small class="mute num">${sub}</small></div>`;
    $('#snKpis').innerHTML = [
      tile('Wallet', `${nf(P.equity ?? V.equity, 4)} SOL`, `${u && (P.equity ?? V.equity) != null ? usd((P.equity ?? V.equity) * u) + ' · ' : ''}libre ${nf(V.cash, 3)} · en jeu ${nf(P.invested, 3)}`),
      tile('PnL total', `${arrow(P.total)} ${sg(P.total, 4)} SOL`, `${P.totalPct != null ? sg(P.totalPct, 2) + ' %' : ''}${u && P.total != null ? ' · ' + usd(P.total * u) : ''}`, cls(P.total)),
      tile('PnL aujourd’hui', `${arrow(P.today)} ${sg(P.today, 4)} SOL`, `${P.todayPct != null ? sg(P.todayPct, 2) + ' %' : ''}${u && P.today != null ? ' · ' + usd(P.today * u) : ''}`, cls(P.today)),
      tile('PnL latent', `${arrow(P.unrealized)} ${sg(P.unrealized, 4)} SOL`, `${(V.positions || []).length} position${(V.positions || []).length > 1 ? 's' : ''} ouverte${(V.positions || []).length > 1 ? 's' : ''} / ${V.slots ?? '—'}`, cls(P.unrealized)),
      tile('Trades', `${P.n ?? 0}`, P.n ? `${P.wins} gagnants · ${P.losses} perdants · ${Math.round((P.wins / P.n) * 100)} %` : 'aucun trade terminé'),
    ].join('');
    // gros chiffre au-dessus du graphique
    const rate = unit === 'usd' ? u || 0 : 1;
    const ser = range === 'live' ? (V.live?.length ? V.live : liveBuf) : V.hist || [];
    const w = windowed(ser, RANGES.find(r => r[0] === range)[2], now);
    const first = w[0]?.[1], eqv = P.equity ?? V.equity, ch = first != null && eqv != null ? eqv - first : null;
    $('#snBig').innerHTML = `<b class="num">${unit === 'usd' ? usd(eqv * rate) : nf(eqv, 4) + ' SOL'}</b>${ch != null ? `<span class="num ${cls(ch)}">${arrow(ch)} ${unit === 'usd' ? usd(ch * rate) : sg(ch, 4) + ' SOL'} (${first ? sg((ch / first) * 100, 2) : '—'} %) sur ${RANGES.find(r => r[0] === range)[1].toLowerCase()}</span>` : ''}`;
    root.querySelectorAll('#snRange button').forEach(b => b.classList.toggle('on', b.dataset.r === range));
    root.querySelectorAll('#snUnit button').forEach(b => b.classList.toggle('on', b.dataset.u === unit));
    drawWallet(V);
    // réglages (jamais réécrits pendant une saisie)
    const S = V.settings || {};
    if (!dirty && !form.contains(document.activeElement)) {
      const f = form.elements;
      f.snipeOn.checked = S.snipeOn !== false; f.snipeOnly.checked = S.snipeOnly !== false;
      f.maxTradePct.value = S.maxTradePct ?? 10; f.sellAtX.value = S.sellAtX ?? '';
      f.snipeStopPct.value = S.snipeStopPct ?? 20; f.slipPct.value = Math.round((Number(S.slippageBps) || 1500) / 10) / 10;
      f.maxPositions.value = S.maxPositions ?? 5;
    }
    if (!dirty && !/✓|⚠/.test($('#snCfgNote').textContent)) $('#snCfgNote').textContent = '';
    if (!$('#snCfgNote').textContent) $('#snCfgNote').innerHTML = `Mise max actuelle : <b class="num">${nf(V.maxStake, 3)} SOL</b>${V.ladder?.length ? ` · vend à ${V.ladder.map(xs).join(', ')} (à ${xs(V.ladder[0])} ta mise est récupérée)` : ''}.${V.running ? ' Les réglages s’appliquent au prochain démarrage.' : ''}`;
    // positions
    const pos = V.positions || [];
    $('#snPosN').textContent = `${pos.length}/${V.slots ?? '—'}`;
    $('#snSellAll').hidden = !pos.length;
    $('#snPos').innerHTML = pos.length ? `<table class="sn-table"><thead><tr><th>Token</th><th class="n hm">Mise</th><th class="n">Valeur</th><th class="n">PnL</th><th>Objectif</th><th class="n hm">Depuis</th><th></th></tr></thead><tbody>${pos.map(p => {
      const val = p.valueSol ?? p.solIn, pl = val + (p.solOut || 0) - p.solIn;
      return `<tr><td>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.sym)}</a>` : `<b>${esc(p.sym)}</b>`}${p.snipe ? ' <small class="mute">🎯 snipe</small>' : ''}</td>
        <td class="n num hm">${nf(p.solIn, 3)}</td><td class="n num">${nf(val, 4)}</td>
        <td class="n num ${cls(pl)}">${arrow(pl)} ${sg(pl, 4)}<br><small>${p.pnlPct == null ? '' : sg(p.pnlPct, 1) + ' %'}</small></td>
        <td><small>${esc(p.aim || '')}</small></td><td class="n hm"><small class="mute">${ago(now - p.openedAt)}</small></td>
        <td class="n"><button class="sn-sell" type="button" data-sell="${esc(p.id)}">Vendre</button></td></tr>`;
    }).join('')}</tbody></table>` : `<p class="mute" style="margin:0">Aucune position. ${V.running ? 'Le sniper guette les lancements pump.fun : il achète dès qu’un token passe les contrôles anti-rug.' : 'Appuie sur Démarrer.'}</p>`;
    // barres + perf
    const tr = V.trades || [];
    $('#snBarsN').textContent = tr.length ? `${Math.min(40, tr.length)} derniers` : '';
    drawBars(tr);
    const pf = V.perf;
    $('#snPerf').innerHTML = pf?.n ? `Meilleur trade <b class="num up">${sg(pf.best, 4)}</b> · pire <b class="num dn">${sg(pf.worst, 4)}</b> · gains ÷ pertes <b class="num">${pf.profitFactor ?? '∞'}</b>${pf.verdict ? `<br>${esc(pf.verdict.text)}` : ''}` : 'Frais compris. Il faut au moins 20 trades pour juger si le bot gagne.';
    // lancements
    const feed = (V.feed || []).slice(0, 40);
    $('#snFeed').innerHTML = feed.length ? feed.map(r => {
      const bought = /achet/.test(r.stage || ''), ok = !r.fails?.length;
      const tag = bought ? '<span class="tag buy">ACHETÉ</span>' : ok ? '<span class="tag ok">✓ sain</span>' : '<span class="tag ko">✗ écarté</span>';
      return `<li>${tag}<b>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">${esc(r.sym)}</a>` : esc(r.sym)}</b>
        <span class="why">${esc(ok ? (r.reasons || []).slice(0, 2).join(' · ') : r.fails[0])}</span><small class="mute num">${r.t ? ago(now - r.t) : ''}</small></li>`;
    }).join('') : `<li class="mute">${V.running ? 'En attente des lancements pump.fun…' : 'Démarre le bot pour voir les lancements en direct.'}</li>`;
    // historique
    $('#snHist').innerHTML = tr.length ? `<table class="sn-table"><thead><tr><th>Token</th><th class="n">x</th><th class="n">PnL</th><th>Raison de la vente</th><th class="n hm">Durée</th><th class="n hm">Fermé</th></tr></thead><tbody>${tr.slice(0, 60).map(t => {
      const v = t.net ?? t.pnlSol;
      return `<tr><td>${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.sym)}</a>` : `<b>${esc(t.sym)}</b>`}</td><td class="n num">${t.x ? xs(Math.round(t.x * 100) / 100) : '—'}</td>
        <td class="n num ${cls(v)}">${arrow(v)} ${sg(v, 4)}</td><td><small class="mute">${esc(String(t.reason || '').slice(0, 90))}</small></td>
        <td class="n hm"><small class="mute">${t.closedAt && t.openedAt ? ago(t.closedAt - t.openedAt) : ''}</small></td><td class="n hm"><small class="mute">${t.closedAt ? hm(t.closedAt) : ''}</small></td></tr>`;
    }).join('')}</tbody></table>` : '<p class="mute" style="margin:0">Aucun trade terminé.</p>';
    $('#snLog').innerHTML = (V.logs || []).slice(0, 40).map(l => `<div class="${esc(l.level)}"><span class="mute">${hm(l.t)}</span> ${esc(l.msg)}</div>`).join('') || '<span class="mute">—</span>';
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => render()); ro.observe($('#snChartBox')); }
  return {
    render,
    show() { visible = true; render(); },
    hide() { visible = false; },
    dispose() { ro?.disconnect(); },
  };
}
