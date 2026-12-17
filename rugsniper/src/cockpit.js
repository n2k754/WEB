// Tableau de bord « cockpit » néon : streak, carte de liquidité multi-chaînes (bulles), courbe d'equity,
// order flow, analytics et log d'exécution. Tout est calculé à partir de l'état du moteur.
import { solUsd } from './dex.js';
import { chainLabel, CHAINS } from './config.js';
import { chainWeight, chainPaused } from './brain.js';
import { timeMachine } from './simulate.js';
import { computeMission } from './mission.js';
import { goLiveCheck } from './golive.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hhmmss = t => new Date(t).toLocaleTimeString('fr-FR');
const PINK = '#ff3df2', GREEN = '#34d399', GOLD = '#facc15', CYAN = '#22d3ee';

export const COCKPIT_HTML = `
  <div class="ticker mono" id="ck-ticker"></div>

  <section class="panel streak">
    <div class="plabel mono"><span>AI TRADER · LIVE STREAK</span><span class="pchip" id="ck-chip">SNIPER</span></div>
    <div class="row between">
      <div><div class="mult" id="ck-mult">1.00X</div><span class="delta" id="ck-delta">+0.0%</span></div>
      <div class="nodes"><span class="mono tiny muted">NODES</span><b id="ck-nodes">0</b></div>
    </div>
    <div class="bars" id="ck-bars"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>MISSION · CAPITAL CONFIÉ AU BOT</span><span class="pchip" id="ck-mchip">—</span></div>
    <div id="ck-mission"></div>
    <div class="row between" style="margin-top:6px;gap:8px"><span class="mono tiny muted">Dépôt ou retrait en réel ? Repars de zéro pour un calcul juste.</span><button class="btn small ghost" id="ck-mreset" type="button">Nouveau départ</button></div>
  </section>

  <section class="panel" id="ck-btcpanel">
    <div class="plabel mono"><span>BITCOIN · MARCHÉS LIVE</span><span class="pchip" id="ck-btcchip">—</span></div>
    <div id="ck-btc"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>AI BRAIN · DÉCISIONS</span><span class="pchip" id="ck-regime">—</span></div>
    <div id="ck-brain"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>RISK GATE · GARDE-FOUS</span><span class="pchip" id="ck-gate">—</span></div>
    <div id="ck-gateinfo"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>TIME MACHINE · 10 000 SESSIONS</span><span class="muted" id="ck-tminfo"></span></div>
    <div id="ck-tm"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>LIQUIDITY MAP · MULTI-CHAIN</span><span class="muted" id="ck-mapinfo"></span></div>
    <canvas id="ck-canvas" height="230"></canvas>
    <div class="legend mono" id="ck-legend"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>EQUITY CURVE · LIVE</span><span class="muted" id="ck-eqinfo"></span></div>
    <div id="ck-equity"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>ORDER FLOW · LIVE</span><span class="pchip ok">STREAM</span></div>
    <div id="ck-flow"></div>
  </section>

  <section class="panel">
    <div class="plabel mono"><span>ANALYTICS · DISTRIBUTION</span></div>
    <div class="two">
      <div><div class="mono tiny" style="color:${PINK}">PNL HIST</div><div id="ck-hist"></div></div>
      <div><div class="mono tiny" style="color:${GREEN}">WIN RATE</div><div id="ck-win"></div></div>
    </div>
  </section>`;

// ------------------------------------------------------------------ données
export function closedTrades(engine) {
  return engine.state.trades.filter(x => x.mode === engine.s.mode).slice().reverse(); // plus ancien -> plus récent
}

export function flowEvents(engine) {
  const mode = engine.s.mode;
  const ev = [];
  for (const p of [...engine.state.positions.filter(x => x.mode === mode), ...engine.state.trades.filter(x => x.mode === mode)]) {
    ev.push({ t: p.openedAt, side: 'BUY', sym: p.sym, chain: p.chain || 'solana', sol: p.solIn });
    for (const s of p.sells || []) ev.push({ t: s.t, side: 'SELL', sym: p.sym, chain: p.chain || 'solana', sol: s.sol, note: s.reason });
  }
  return ev.sort((a, b) => b.t - a.t);
}

/** Histogramme des PnL (%) en classes fixes. */
export function pnlHistogram(trades) {
  const edges = [-100, -50, -30, -20, -10, 0, 10, 20, 40, 80, Infinity];
  const bins = new Array(edges.length - 1).fill(0);
  for (const x of trades) {
    const pct = x.solIn ? (x.solOut / x.solIn - 1) * 100 : 0;
    const i = edges.findIndex((e, k) => pct >= e && pct < edges[k + 1]);
    bins[i < 0 ? 0 : i]++;
  }
  return bins;
}

/** Taux de réussite glissant (fenêtre de 5 trades), valeurs 0-1. */
export function rollingWinRate(trades, win = 5) {
  const out = [];
  for (let i = 0; i < trades.length; i++) {
    const slice = trades.slice(Math.max(0, i - win + 1), i + 1);
    out.push(slice.filter(x => x.pnlSol > 0).length / slice.length);
  }
  return out.slice(-24);
}

export function maxDrawdownPct(points) {
  let peak = -Infinity, dd = 0;
  for (const p of points) { peak = Math.max(peak, p.v); if (peak > 0) dd = Math.max(dd, (1 - p.v / peak) * 100); }
  return dd;
}

// ------------------------------------------------------------------ rendu SVG
function barsSvg(values, color, { w = 160, h = 64, max } = {}) {
  const m = max ?? Math.max(1, ...values);
  const bw = w / Math.max(values.length, 1);
  return `<svg viewBox="0 0 ${w} ${h}" class="bsvg" preserveAspectRatio="none">${values.map((v, i) => {
    const bh = Math.max(2, (v / m) * (h - 4));
    return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" fill="${color}" opacity="${(0.45 + 0.55 * (v / m)).toFixed(2)}"/>`;
  }).join('')}</svg>`;
}

function curveSvg(points, { w = 340, h = 110 } = {}) {
  if (points.length < 2) return `<div class="empty mono">EN ATTENTE DE DONNÉES — DÉMARRE LE BOT</div>`;
  const vs = points.map(p => p.v);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const span = hi - lo || Math.max(hi * 0.01, 1e-6);
  const x = i => (i / (points.length - 1)) * w;
  const y = v => h - 6 - ((v - lo) / span) * (h - 14);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="csvg" preserveAspectRatio="none">
    <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GREEN}" stop-opacity=".45"/><stop offset="1" stop-color="${GREEN}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line} L${w},${h} L0,${h} Z" fill="url(#eqg)"/>
    <path d="${line}" fill="none" stroke="${GREEN}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function sparkSvg(points) {
  if (points.length < 2) return '';
  const vs = points.map(p => p.v);
  const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1e-6;
  const w = 220, h = 46;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${((i / (points.length - 1)) * w).toFixed(1)},${(h - 3 - ((p.v - lo) / span) * (h - 8)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="csvg" preserveAspectRatio="none" style="height:46px">
    <defs><linearGradient id="spg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${PINK}" stop-opacity=".5"/><stop offset="1" stop-color="${PINK}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line} L${w},${h} L0,${h} Z" fill="url(#spg)"/><path d="${line}" fill="none" stroke="${PINK}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

// ------------------------------------------------------------------ carte de liquidité (canvas)
const map = { nodes: [], raf: 0, canvas: null, w: 0, h: 230 };

const hash = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0; return h; };
const rnd = (seed, k) => ((Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;

export function buildNodes(engine) {
  const minScore = engine.s.minScore;
  const open = new Map(engine.positions.map(p => [p.mint, p]));
  const out = [];
  for (const r of engine.radar.slice(0, 70)) {
    const pos = open.get(r.mint);
    const kind = pos ? 'gold' : (r.fails?.length || r.stage === 'filtré' || /✗|insuffisant|parti|chute/.test(r.stage)) ? 'pink' : 'green';
    out.push({ id: r.mint, sym: r.pair?.baseToken?.symbol || '?', chain: r.pair?.chainId || 'solana', kind, mcap: r.mcap || 0, score: r.score || 0, hot: r.score >= minScore, pnl: pos?.pnlPct });
    open.delete(r.mint);
  }
  for (const p of open.values()) out.push({ id: p.mint, sym: p.sym, chain: p.chain || 'solana', kind: 'gold', mcap: 0, score: 0, hot: true, pnl: p.pnlPct });
  return out;
}

function drawMap(ts) {
  const c = map.canvas;
  if (!c || !c.isConnected) { map.raf = 0; return; }
  if (document.hidden || !c.offsetParent) { map.raf = 0; return; } // onglet masqué : on économise la batterie
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = map.h;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const t = ts / 1000;
  const col = { pink: PINK, green: GREEN, gold: GOLD };
  const pts = map.nodes.map(n => {
    const s = hash(n.id);
    const x = (0.07 + rnd(s, 1) * 0.86 + Math.sin(t * 0.35 + rnd(s, 3) * 6.28) * 0.018) * W;
    const y = (0.1 + rnd(s, 2) * 0.8 + Math.cos(t * 0.3 + rnd(s, 4) * 6.28) * 0.025) * H;
    const r = 2.5 + clamp(Math.log10(Math.max(n.mcap, 1000)) - 3.5, 0, 3) * 2.2 + (n.kind === 'gold' ? 2.5 : 0);
    return { n, x, y, r };
  });
  // liens entre voisins de même chaîne (réseau « mycélium »)
  g.lineWidth = 1;
  for (let i = 0; i < pts.length; i++) {
    let links = 0;
    for (let j = i + 1; j < pts.length && links < 3; j++) {
      if (pts[i].n.chain !== pts[j].n.chain) continue;
      const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
      if (d < 85) { links++; g.strokeStyle = `rgba(160,140,255,${(0.28 * (1 - d / 85)).toFixed(3)})`; g.beginPath(); g.moveTo(pts[i].x, pts[i].y); g.lineTo(pts[j].x, pts[j].y); g.stroke(); }
    }
  }
  for (const { n, x, y, r } of pts) {
    const pulse = n.kind === 'gold' ? 1 + Math.sin(t * 3 + x) * 0.18 : 1;
    const rr = r * pulse;
    const grad = g.createRadialGradient(x, y, 0, x, y, rr * 3.2);
    grad.addColorStop(0, col[n.kind] + 'cc'); grad.addColorStop(1, col[n.kind] + '00');
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, rr * 3.2, 0, 6.283); g.fill();
    g.fillStyle = col[n.kind]; g.beginPath(); g.arc(x, y, rr, 0, 6.283); g.fill();
  }
  g.font = '9px ui-monospace, Menlo, monospace';
  g.textBaseline = 'middle';
  let shown = 0;
  for (const { n, x, y, r } of pts.filter(p => p.n.kind === 'gold').concat(pts.filter(p => p.n.kind === 'green' && p.n.hot).sort((a, b) => b.n.score - a.n.score).slice(0, 3))) {
    if (shown++ > 8) break;
    const txt = n.kind === 'gold' && n.pnl != null ? `${n.sym} ${n.pnl >= 0 ? '+' : ''}${n.pnl.toFixed(1)}%` : `${n.sym} · ${chainLabel(n.chain)}`;
    const tw = g.measureText(txt).width;
    const tx = clamp(x + r + 5, 2, W - tw - 6);
    g.fillStyle = 'rgba(8,8,22,.72)'; g.fillRect(tx - 3, y - 7, tw + 6, 14);
    g.fillStyle = n.kind === 'gold' ? GOLD : CYAN; g.fillText(txt, tx, y);
  }
  map.raf = requestAnimationFrame(drawMap);
}

// ------------------------------------------------------------------ mise à jour
let solPrice = null;
let solAt = 0;

export function updateCockpit(engine, settings, { btc = null } = {}) {
  const $ = id => document.getElementById(id);
  if (!$('ck-ticker')) return;
  const live = settings.mode === 'live';
  if (Date.now() - solAt > 60_000) { solAt = Date.now(); solUsd().then(v => { if (v) solPrice = v; }).catch(() => {}); }

  renderMission(engine, settings, btc);
  renderBtc(btc, settings);

  const eq = engine.state.equity?.[settings.mode] || [];
  const start = live ? (eq[0]?.v ?? 0) : (Number(settings.paperStartSol) || 1);
  const now = eq.length ? eq[eq.length - 1].v : start;
  const mult = start > 0 ? now / start : 1;
  const pct = (mult - 1) * 100;
  const trades = closedTrades(engine);
  const wins = trades.filter(x => x.pnlSol > 0).length;
  const winRate = trades.length ? wins / trades.length : 0;
  const radar = engine.radar;
  const top = radar.filter(r => !r.fails?.length).sort((a, b) => b.score - a.score).slice(0, 5);
  const confidence = top.length ? top.reduce((a, r) => a + r.score, 0) / top.length : 0;
  const ms = engine.lastScan?.ms;
  const chains = engine.lastScan?.chains || 0;
  const nodes = engine.lastScan?.watching ?? engine.watch.size;
  const rets = trades.map(x => (x.solIn ? x.solOut / x.solIn - 1 : 0));
  const mean = rets.reduce((a, x) => a + x, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length || 1));
  const sharpe = sd > 0 ? mean / sd * Math.sqrt(rets.length) : 0;

  $('ck-ticker').innerHTML = `<span><i class="dot ${engine.running ? 'on' : ''}"></i>RUGSNIPER ${engine.running ? 'LIVE' : 'IDLE'}</span><span>SOL ${solPrice ? '$' + solPrice.toFixed(2) : '—'}</span><span>${chains || '—'} CHAÎNES</span><span>POS ${engine.positions.length}/${settings.maxPositions}</span><span>SCAN ${ms != null ? ms + ' ms' : '—'}</span><span>MAJ ${engine.lastTick ? hhmmss(engine.lastTick) : '—'}</span>`;
  $('ck-chip').textContent = live ? 'RÉEL' : 'SIMU';
  $('ck-mult').textContent = mult.toFixed(2) + 'X';
  $('ck-delta').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
  $('ck-delta').className = 'delta ' + (pct >= 0 ? 'up' : 'down');
  $('ck-nodes').textContent = nodes;
  const bar = (label, v, color, txt) => `<div class="bar"><span class="mono tiny">${label}</span><div class="track"><i style="width:${clamp(v, 2, 100).toFixed(0)}%;background:${color}"></i></div><b class="mono tiny">${txt}</b></div>`;
  $('ck-bars').innerHTML =
    bar('CONFIDENCE', confidence, CYAN, top.length ? `${confidence.toFixed(0)}` : '—') +
    bar('WIN RATE', winRate * 100, GREEN, trades.length ? `${(winRate * 100).toFixed(0)}%` : '—') +
    bar('LATENCY', ms != null ? 100 - ms / 40 : 0, GOLD, ms != null ? `${ms} ms` : '—') +
    bar('SHARPE', clamp(sharpe * 25, 0, 100), PINK, trades.length ? sharpe.toFixed(2) : '—');

  // panneau principal (hero) : sparkline + trades
  const spark = document.getElementById('heroSpark');
  if (spark) spark.innerHTML = sparkSvg(eq.slice(-80));
  const hs = document.getElementById('heroStats');
  if (hs) hs.innerHTML = `<div><span class="mono tiny muted">TRADES</span><b>${trades.length}</b></div><div><span class="mono tiny muted">WIN</span><b>${trades.length ? Math.round(winRate * 100) + '%' : '—'}</b></div><div><span class="mono tiny muted">SHARPE</span><b>${trades.length ? sharpe.toFixed(2) : '—'}</b></div>`;
  const hl = document.getElementById('heroLabel');
  if (hl) hl.innerHTML = `BOT_001 // ${engine.running ? 'ACTIVE' : 'STANDBY'} <span class="pchip ${engine.running ? 'ok' : ''}">${live ? 'LIVE' : 'SIM'}</span>`;

  // cerveau : régime de marché, série en cours, poids de capital par blockchain
  const ctx = engine.brainCtx();
  const regEl = $('ck-regime');
  if (settings.brainOn === false) { regEl.textContent = 'DÉSACTIVÉ'; regEl.className = 'pchip'; $('ck-brain').innerHTML = '<div class="empty mono">ACTIVE « LE BOT S’ADAPTE » DANS LES RÉGLAGES</div>'; }
  else {
    const rg = ctx.regime;
    regEl.textContent = `MARCHÉ ${rg.name.toUpperCase()}${rg.breadth != null ? ' · ' + Math.round(rg.breadth * 100) + '%' : ''}`;
    regEl.className = 'pchip' + (rg.name === 'chaud' ? ' ok' : rg.name === 'froid' ? ' cold' : '');
    const counts = {};
    for (const p of engine.positions) counts[p.chain || 'solana'] = (counts[p.chain || 'solana'] || 0) + 1;
    const rows = CHAINS.filter(c => settings[`chain_${c.id}`] !== false).map(c => {
      const st = ctx.chains[c.id];
      const w = chainWeight(st);
      const paused = chainPaused(st, ctx.now);
      const color = paused ? PINK : w >= 1 ? GREEN : GOLD;
      const info = st ? `${st.n}T · ${Math.round(st.winRate * 100)}% · ${st.avg >= 0 ? '+' : ''}${st.avg.toFixed(0)}%` : 'NOUVELLE';
      return `<div class="bar br"><span class="mono tiny">${esc(c.label)}${counts[c.id] ? ` <b>${counts[c.id]}</b>` : ''}</span><div class="track"><i style="width:${clamp(w / 1.6 * 100, 8, 100).toFixed(0)}%;background:${color}"></i></div><b class="mono tiny">${paused ? 'PAUSE' : '×' + w.toFixed(2)}</b></div><div class="brsub mono tiny muted">${info}</div>`;
    }).join('');
    const f = engine.funnel || {};
    const fun = f.analysed ? `<div class="brnote mono tiny">ENTONNOIR · ${f.analysed} ANALYSÉS → −${f.filtered} FILTRES → −${f.quality} QUALITÉ → −${f.ta || 0} TECHNIQUE → −${f.timing} TIMING → −${f.brain} CERVEAU → −${f.rank || 0} PAS LE MEILLEUR → <b>${f.bought} ACHETÉS</b></div>` : '';
    $('ck-brain').innerHTML = fun + (ctx.streak.note ? `<div class="mono tiny brnote">${esc(ctx.streak.note)}</div>` : '') + rows;
  }

  // garde-fous de risque (PASS / BLOCK)
  const g = engine.gate;
  const gEl = $('ck-gate');
  gEl.textContent = g.off ? 'DÉSACTIVÉS' : g.pass ? 'PASS' : 'BLOCK'; gEl.className = 'pchip' + (g.pass ? ' ok' : ' cold');
  $('ck-gateinfo').innerHTML = (g.pass ? '' : g.blocks.map(b => `<div class="brnote mono tiny" style="color:${PINK}">⛔ ${esc(b)}</div>`).join('')) +
    (g.off ? `<div class="brsub mono tiny muted">${g.info.tradesToday} TRADES AUJOURD'HUI · AUCUNE LIMITE · SÉRIE DE PERTES ${g.info.streak} · EXPOSITION ${g.info.exposurePct.toFixed(0)}%</div>` :
    `<div class="brsub mono tiny muted">${g.info.tradesToday}/${Number(settings.maxTradesPerDay) > 0 ? settings.maxTradesPerDay : '∞'} TRADES · SÉRIE DE PERTES ${g.info.streak}/${settings.maxLossStreak} · EXPOSITION ${g.info.exposurePct.toFixed(0)}%/${settings.maxExposurePct}%</div>`);

  // time machine : recalculée seulement quand un trade se termine (10 000 séquences ≈ quelques ms)
  const closed = engine.state.trades.filter(x => x.mode === settings.mode);
  const key = closed.length + ':' + Math.round((engine.equityNow() ?? 0) * 1000);
  if (map.tmKey !== key) {
    map.tmKey = key;
    const tm = timeMachine(closed, { equity: engine.equityNow() ?? engine.balance ?? 0 });
    map.tm = tm;
    if (!tm.ok) $('ck-tm').innerHTML = `<div class="empty mono">IL FAUT ${tm.need} TRADES FERMÉS (${tm.n}/${tm.need}) POUR SIMULER</div>`;
    else {
      const f = v => v.toFixed(3);
      const pp = v => Math.round(v * 100) + '%';
      $('ck-tm').innerHTML = `<div class="bar br"><span class="mono tiny">CHANCE DE PROFIT</span><div class="track"><i style="width:${pp(tm.probProfit)};background:${tm.probProfit >= 0.5 ? GREEN : PINK}"></i></div><b class="mono tiny">${pp(tm.probProfit)}</b></div>` +
        `<div class="brsub mono tiny muted">${tm.horizon} PROCHAINS TRADES · MÉDIANE ${f(tm.median)} SOL · PIRE 5% ${f(tm.p5)} · MEILLEUR 5% ${f(tm.p95)}</div>` +
        `<div class="brsub mono tiny muted">RISQUE : −30% DE DRAWDOWN ${pp(tm.probDrawdown30)} · CAPITAL DIVISÉ PAR 2 ${pp(tm.probHalved)}</div>` +
        `<div class="brsub mono tiny muted">SIMULATION BASÉE SUR TES ${tm.n} DERNIERS TRADES — PAS UNE PRÉDICTION</div>`;
    }
    $('ck-tminfo').textContent = tm.ok ? `${tm.n} TRADES` : '';
  }

  // carte de liquidité
  map.nodes = buildNodes(engine);
  const cnt = k => map.nodes.filter(n => n.kind === k).length;
  $('ck-legend').innerHTML = `<span style="color:${PINK}">● REJETÉS ${cnt('pink')}</span><span style="color:${GREEN}">● CANDIDATS ${cnt('green')}</span><span style="color:${GOLD}">● POSITIONS ${cnt('gold')}</span>`;
  $('ck-mapinfo').textContent = `${map.nodes.length} nodes`;
  map.canvas = $('ck-canvas');
  if (!map.raf && map.canvas.offsetParent && !document.hidden) map.raf = requestAnimationFrame(drawMap);

  // equity
  const peak = eq.length ? Math.max(...eq.map(p => p.v)) : start;
  $('ck-equity').innerHTML = curveSvg(eq) + `<div class="eqfoot mono tiny"><span>START <b>${start.toFixed(3)}</b></span><span>NOW <b class="${now >= start ? 'up' : 'down'}">${now.toFixed(3)}</b></span><span>PEAK <b>${peak.toFixed(3)}</b></span></div>`;
  $('ck-eqinfo').textContent = eq.length > 1 ? `MAX DD ${maxDrawdownPct(eq).toFixed(1)}%` : '';

  // order flow
  const ev = flowEvents(engine).slice(0, 8);
  $('ck-flow').innerHTML = ev.map(e => `<div class="fl"><span class="tg ${e.side === 'BUY' ? 'buy' : 'sell'}">${e.side === 'BUY' ? 'LONG' : 'SELL'}</span><span class="who"><b>${esc(e.sym)}</b><span class="muted tiny mono">${esc(chainLabel(e.chain))}</span></span><span class="mono tiny">${e.sol.toFixed(3)} SOL</span><span class="muted tiny mono">${hhmmss(e.t)}</span></div>`).join('')
    || '<div class="empty mono">AUCUN ORDRE POUR L’INSTANT</div>';

  // analytics
  $('ck-hist').innerHTML = trades.length ? barsSvg(pnlHistogram(trades), PINK) : '<div class="empty mono">—</div>';
  $('ck-win').innerHTML = trades.length ? barsSvg(rollingWinRate(trades), GREEN, { max: 1 }) : '<div class="empty mono">—</div>';
}

// ------------------------------------------------------------------ mission & Bitcoin
const usdFmt = n => (n == null ? '—' : `$${Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('fr-FR') : n.toFixed(2)}`);
const setHTML = (el, h) => { if (el._h !== h) { el._h = h; el.innerHTML = h; } }; // pas de réécriture inutile : le bouton reste cliquable
const sg = (n, d = 1) => (n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`);

function renderMission(engine, settings, btc) {
  const el = document.getElementById('ck-mission');
  if (!el) return;
  const chip = document.getElementById('ck-mchip');
  const ref = engine.missionRef({ solUsd: solPrice, btcUsd: btc?.price });
  const m = ref && computeMission({ ref, equitySol: engine.equityNow(), solUsd: solPrice, btcUsd: btc?.price, feesSol: engine.state.fees?.[settings.mode] || 0, botCostUsd: Number(settings.botCostUsd) || 0, goal: Number(settings.missionGoal) || 10 });
  if (!m) { el.innerHTML = '<div class="mono tiny muted">En attente du capital et du prix du SOL…</div>'; chip.textContent = '—'; return; }
  const ok = m.fees.covered && m.costs.covered && m.passive.beats;
  chip.textContent = ok ? 'MISSION OK' : m.fees.paidSol ? 'EN COURS' : 'DÉMARRAGE';
  chip.className = 'pchip' + (ok ? ' ok' : '');
  const row = (state, title, detail) => `<div class="mrow"><span class="mic ${state === true ? 'ok' : state === false ? 'ko' : ''}">${state === true ? '✓' : state === false ? '✗' : '…'}</span><div><b>${title}</b><div class="mono tiny muted">${detail}</div></div></div>`;
  const usd = solPrice || ref.solUsd;
  const nowSol = ref.startSol * m.multiple;
  setHTML(el, `
    <div class="mono tiny muted">DÉPART ${ref.startSol.toFixed(3)} SOL (${usdFmt(ref.startSol * ref.solUsd)}) le ${new Date(ref.t).toLocaleDateString('fr-FR')} → MAINTENANT ${nowSol.toFixed(3)} SOL (${usdFmt(nowSol * usd)})</div>
    ${row(m.fees.paidSol ? m.fees.covered : null, 'Rembourser ses frais de trading', m.fees.paidSol ? `frais payés ${m.fees.paidSol.toFixed(4)} SOL · gains bruts ${m.fees.grossSol >= 0 ? '+' : ''}${m.fees.grossSol.toFixed(4)} SOL` : 'aucun trade pour l’instant')}
    ${row(m.costs.covered, 'Rembourser ses coûts', m.costs.usd > 0 ? `${usdFmt(m.costs.usd)} à couvrir · gain net ${usdFmt(m.netUsd)}` : '0 $ : le bot n’utilise ni IA payante ni API payante')}
    ${row(m.fees.paidSol ? m.passive.beats : null, 'Faire mieux que l’investissement passif', `vs garder ses SOL ${sg(m.passive.vsSolPct)} · vs acheter du Bitcoin ${m.passive.vsBtcPct == null ? '(prix BTC en attente)' : sg(m.passive.vsBtcPct)}`)}
    <div class="bar br"><span class="mono tiny">OBJECTIF ×${m.goal}</span><div class="track"><i style="width:${Math.max(1, m.progressPct).toFixed(1)}%;background:${m.multiple >= 1 ? GREEN : PINK}"></i></div><b class="mono tiny">${m.multiple.toFixed(2)}×</b></div>${settings.mode === 'paper' ? goLiveBlock(engine, settings) : ''}`);
}

function renderBtc(btc, settings) {
  const panel = document.getElementById('ck-btcpanel');
  if (!panel) return;
  panel.hidden = settings.btcMarkets === false;
  if (panel.hidden) return;
  const el = document.getElementById('ck-btc');
  const chip = document.getElementById('ck-btcchip');
  const d = btc?.data;
  if (!d) {
    const st = btc?.status;
    el.innerHTML = `<div class="mono tiny muted">${st?.t ? `Sources indisponibles (${esc(st.cex.error || st.dex.error || 'réseau')}) — nouvel essai dans 1 min` : 'Chargement des marchés…'}</div>`;
    chip.textContent = '—'; chip.className = 'pchip'; return;
  }
  chip.textContent = `${d.n} MARCHÉS`;
  chip.className = 'pchip ok';
  const gap = g => `<div class="mrow"><span class="mic ${g.covers ? 'ok' : ''}">${g.covers ? '⚡' : '·'}</span><div><b class="mono tiny">${esc(g.buy.name)} ${usdFmt(g.buy.price)} → ${esc(g.sell.name)} ${usdFmt(g.sell.price)}</b>
    <div class="mono tiny ${g.covers ? '' : 'muted'}">écart ${sg(g.grossPct, 3)} · après frais ${sg(g.netPct, 3)}${g.bridge ? ' · bridge entre chaînes' : ''}${g.covers ? ' · couvre les frais' : ''}</div></div></div>`;
  el.innerHTML = `
    <div class="row between"><div><div class="mult" style="font-size:26px">${usdFmt(d.median)}</div><span class="mono tiny muted">prix médian · ${btc.status.cex.n || 0} plateformes + ${btc.status.dex.n || 0} pools DEX</span></div>
      <div style="text-align:right"><span class="mono tiny muted">ÉCART MAX</span><div class="mono" style="color:${d.spreadPct > 0.3 ? GOLD : CYAN}">${sg(d.spreadPct, 3)}</div></div></div>
    <div class="mono tiny" style="margin:8px 0 4px;color:${CYAN}">ÉCARTS DE COURTE DURÉE</div>
    ${d.gaps.slice(0, 3).map(gap).join('') || '<div class="mono tiny muted">Aucun écart notable</div>'}
    <div class="mono tiny muted" style="margin-top:6px">Détection seulement : profiter d’un écart demande des comptes sur les deux plateformes, et il se referme en quelques secondes. Le bot ne trade pas ces écarts.</div>
    <div class="btcm">${d.markets.slice(0, 10).map(m => `<div class="mono tiny"><span>${esc(m.name)}</span><span>${usdFmt(m.price)}</span><span style="color:${Math.abs(m.devPct) > 0.1 ? GOLD : 'inherit'}">${sg(m.devPct, 2)}</span></div>`).join('')}</div>`;
}

function goLiveBlock(engine, settings) {
  const g = goLiveCheck({ trades: engine.state.trades.filter(x => x.mode === 'paper'), s: settings });
  return `<div class="mono tiny" style="margin:10px 0 2px;color:${g.ready ? GREEN : GOLD}">CONTRÔLE AVANT LE RÉEL ${g.passed}/${g.total}</div>`
    + g.checks.map(c => `<div class="mono tiny"><span style="color:${c.ok ? GREEN : PINK}">${c.ok ? '✓' : '✗'}</span> ${esc(c.k)} <span class="muted">${esc(c.txt)}</span></div>`).join('');
}
