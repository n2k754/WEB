// Vue « cerveau » de l'app mobile : chaque memecoin analysé est un neurone, le bot les juge tous en même temps.
// Couleurs : vert = prometteur / acheté, ambre = en observation, rouge = danger, gris = écarté, rose = position ouverte.
// Toucher un neurone ouvre sa fiche (pourquoi le bot l'achète ou non, liens pump.fun / Padre / DexScreener).
import { perfStats } from './perf.js';
import { ladderOf } from './risk.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sgn = (x, d = 1) => `${x >= 0 ? '+' : ''}${(x || 0).toFixed(d)}`;
const xs = m => 'x' + String(m).replace('.', ',');
/** Prochain objectif de vente d'une position : palier x2/x3/x10 ou cible du plan. */
export function aimText(p, settings) {
  const L = ladderOf(settings);
  if (L.length) { const done = p.xDone || 0, nx = L[done]; return (done ? L.slice(0, done).map(m => xs(m) + ' ✓').join(' ') + ' · ' : '') + (nx ? `vise ${xs(nx)}` : ''); }
  return p.plan ? `vise +${p.plan.tp2Pct} %` : '';
}
const CAT = { pos: '#ff3ea5', go: '#2bf5a0', wait: '#ffb547', risk: '#ff4d5e', no: '#5b5f7a' };
const STAGES = {
  'acheté': ['go', 'Acheté par le bot.'],
  candidat: ['go', 'Prometteur : il passe tous les filtres, le bot peut l’acheter.'],
  confirmation: ['wait', 'Presque prêt : le bot attend que le prix confirme.'],
  'attend un repli': ['wait', 'Bon token, mais monté trop vite : le bot attend un petit repli.'],
  'analyse technique…': ['wait', 'Le bot lit le graphique avant de décider.'],
  'vérif en attente': ['wait', 'Vérification anti-arnaque en cours.'],
  'pas le meilleur': ['wait', 'Bon, mais un autre memecoin est meilleur en ce moment.'],
  'prix non confirmé': ['wait', 'Le prix n’est pas encore confirmé.'],
  'anti-rug ✗': ['risk', 'Dangereux : la vérification anti-arnaque a échoué.'],
  'chute en cours': ['risk', 'Le prix s’effondre : on n’y touche pas.'],
  'créateur vendeur': ['risk', 'Le créateur vend ses tokens : danger.'],
  'gain/risque insuffisant': ['no', 'Pas rentable : le gain possible ne vaut pas le risque et les frais.'],
  'prix déjà parti': ['no', 'Trop tard : le prix est déjà parti.'],
  filtré: ['no', 'Écarté dès le premier tri.'],
};
// Zones du cerveau (centre x, centre y, rayon x, rayon y, en fraction du cadre)
const ZONES = { pos: [0.5, 0.45, 0.12, 0.1], go: [0.5, 0.3, 0.3, 0.14], wait: [0.5, 0.55, 0.38, 0.16], risk: [0.82, 0.5, 0.12, 0.3], no: [0.45, 0.62, 0.45, 0.34] };
const WHY = [
  [/aucune source anti-rug|anti-rug.*injoignable|RugCheck.*(injoignable|délai)/i, 'vérification anti-rug impossible (connexion)'],
  [/pas un memecoin pump\.fun/, 'pas un memecoin pump.fun'],
  [/créateur a vendu/, 'le créateur vend ses tokens'],
  [/vide la réserve/, 'de gros vendeurs vident la réserve'],
  [/créateur en série/, 'créateur qui lance des tokens à la chaîne'],
  [/vol5m|vs l'heure/, 'pas assez de volume'],
  [/achats\/5m/, 'pas assez d’acheteurs'],
  [/ratio A\/V/, 'trop de vendeurs face aux acheteurs'],
  [/^mcap/, 'capitalisation hors de la zone visée'],
  [/^liq/, 'pas assez d’argent dans le pool (dur à revendre)'],
  [/^(5m|1h) -/, 'prix en baisse'],
  [/^(5m|1h) \d/, 'déjà trop monté (risque d’acheter le sommet)'],
  [/^âge/, 'trop jeune (moins de quelques minutes) ou trop vieux'],
  [/technique|RSI|MACD/i, 'analyse technique défavorable'],
  [/gain\/risque|R:R|< \d/, 'gain possible trop faible par rapport au risque'],
  [/qualité|faux volume|wash/i, 'volume suspect (faux volume)'],
];
const whyOf = f => (WHY.find(([re]) => re.test(f)) || [null, String(f).replace(/\s*\(.*$/, '')])[1];
const stageOf = r => {
  const [cat, txt] = STAGES[r.stage] || [/✗|⛔/.test(r.stage) ? 'no' : 'wait', r.stage];
  return [cat !== 'risk' && (r.fails || []).some(f => /créateur a vendu|réserve|honeypot|rug/i.test(f)) ? 'risk' : cat, txt];
};

export function brainHtml() {
  return `
  <div class="bv-top">
    <div class="bv-card bv-acc">
      <div class="bv-lbl">BOT_001 <span id="bvLive" class="bv-pill">PAUSE</span></div>
      <div class="bv-big" id="bvBal">—</div>
      <div class="bv-sub" id="bvBalSub"></div>
    </div>
    <div class="bv-card">
      <div class="bv-lbl">RÉSULTAT · FRAIS COMPRIS</div>
      <div class="bv-big" id="bvNet">—</div>
      <div class="bv-sub" id="bvNetSub"></div>
    </div>
  </div>
  <div class="bv-head" id="bvHead">Le cerveau dort.</div>
  <div class="bv-canvas"><canvas id="bvCanvas"></canvas><div class="bv-legend" id="bvLegend"></div></div>
  <button id="bvToggle" class="btn primary wide">▶ Démarrer le bot</button>
  <div class="bv-card"><div class="bv-lbl">COURBE DU CAPITAL</div><svg id="bvEq" viewBox="0 0 300 70" preserveAspectRatio="none"></svg></div>
  <div class="bv-card" id="bvPos"></div>
  <div class="bv-card" id="bvWhy"></div>
  <div class="bv-card" id="bvPerf"></div>
  <div class="bv-card"><div class="bv-lbl">EXECUTION LOG · LIVE</div><div id="bvLog" class="bv-log"></div></div>`;
}

/**
 * Monte la vue. ctx() → { engine, settings, logs, pumpStatus } ; actions : { toggle, sell(id), open(title, html) }.
 */
export function mountBrain(root, ctx, actions) {
  root.innerHTML = brainHtml();
  const cv = root.querySelector('#bvCanvas');
  const g = cv.getContext('2d');
  const nodes = new Map();   // mint → { x, y, vx, vy, r, cat, ... }
  let W = 0, H = 0, raf = 0, visible = false;

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  window.addEventListener('resize', resize);

  function sync() {
    const { engine } = ctx();
    if (!engine) return;
    const seen = new Set();
    const put = (id, d) => {
      seen.add(id);
      let n = nodes.get(id);
      if (!n) { n = { x: Math.random() * (W || 300), y: Math.random() * (H || 300), vx: 0, vy: 0, born: performance.now() }; nodes.set(id, n); }
      Object.assign(n, d);
    };
    for (const p of engine.positions) put(p.mint, { cat: 'pos', label: p.sym, score: 100, pnl: p.pnlPct || 0, p, r: engine.radar.find(x => x.mint === p.mint) });
    for (const r of engine.radar) {
      if (seen.has(r.mint)) continue;
      const [cat, txt] = stageOf(r);
      put(r.mint, { cat, label: r.pair.baseToken.symbol, score: r.score || 0, txt, r, p: null });
    }
    for (const id of nodes.keys()) if (!seen.has(id)) nodes.delete(id);
  }

  function draw(t) {
    raf = 0;
    if (!visible || document.hidden) return;
    if (!W) resize();
    const { engine } = ctx();
    const running = !!engine?.running;
    g.clearRect(0, 0, W, H);
    const list = [...nodes.values()];
    // synapses : liens entre neurones proches
    g.lineWidth = 0.6;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < 70) { g.strokeStyle = `rgba(255,62,165,${(1 - d / 70) * 0.18})`; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
    }
    for (const n of list) {
      // dérive douce, attirée vers une zone selon la catégorie (positions au centre)
      if (n.home !== n.cat) {   // chaque neurone a sa place dans la zone de sa catégorie (nuage, pas une ligne)
        const z = ZONES[n.cat], a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random());
        n.hx = z[0] + Math.cos(a) * d * z[2]; n.hy = z[1] + Math.sin(a) * d * z[3]; n.home = n.cat;
      }
      const tx = n.hx * W, ty = n.hy * H;
      n.vx += (tx - n.x) * 0.0006 + (Math.random() - 0.5) * (running ? 0.08 : 0.02);
      n.vy += (ty - n.y) * 0.0006 + (Math.random() - 0.5) * (running ? 0.08 : 0.02);
      n.vx *= 0.96; n.vy *= 0.96;
      n.x = Math.max(8, Math.min(W - 8, n.x + n.vx)); n.y = Math.max(8, Math.min(H - 8, n.y + n.vy));
      const rad = n.cat === 'pos' ? 9 : 2.5 + (n.score / 100) * 4.5;
      const col = CAT[n.cat];
      const pulse = running && (n.cat === 'pos' || n.cat === 'go') ? 0.5 + 0.5 * Math.sin(t / 300 + n.x) : 0;
      g.shadowColor = col; g.shadowBlur = n.cat === 'no' ? 0 : 10 + pulse * 10;
      g.fillStyle = col; g.globalAlpha = n.cat === 'no' ? 0.55 : 1;
      g.beginPath(); g.arc(n.x, n.y, rad + pulse * 1.5, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1; g.shadowBlur = 0;
      if (n.cat === 'pos' || (n.cat === 'go' && n.score >= 70)) {
        g.font = '600 10px ui-monospace, Menlo, monospace'; g.fillStyle = '#fff';
        g.fillText(`${n.label}${n.cat === 'pos' ? ` ${sgn(n.pnl, 0)}%` : ''}`, n.x + rad + 3, n.y + 3);
      }
    }
    raf = requestAnimationFrame(draw);
  }

  cv.addEventListener('click', e => {
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    let best = null, bd = 22;
    for (const n of nodes.values()) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    if (best) detail(best);
  });

  function links(mint) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint || '')) return '';
    const { settings } = ctx();
    const padre = String(settings.padreUrl || 'https://trade.padre.gg/trade/solana/{mint}').replace('{mint}', mint);
    return `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:8px">
      <a class="btn small" href="https://pump.fun/coin/${esc(mint)}" target="_blank" rel="noopener">pump.fun ↗</a>
      <a class="btn small" href="${esc(padre)}" target="_blank" rel="noopener">Padre ↗</a>
      <a class="btn small" href="https://dexscreener.com/solana/${esc(mint)}" target="_blank" rel="noopener">DexScreener ↗</a></div>`;
  }

  function detail(n) {
    const r = n.r, p = n.p, pair = r?.pair;
    const why = (r?.reasons || []).slice(0, 6).map(x => `<li class="ok">${esc(x)}</li>`).join('') + (r?.fails || []).slice(0, 6).map(x => `<li class="ko">${esc(x)}</li>`).join('');
    const html = `
      <p class="small" style="color:${CAT[n.cat]}"><b>${p ? `Position ouverte : ${sgn(n.pnl)} %` : esc(n.txt || '')}</b></p>
      ${p ? `<p class="small muted">Mise ${p.solIn.toFixed(3)} SOL · valeur ${(p.valueSol ?? p.solIn).toFixed(4)} SOL${aimText(p, settings) ? ` · ${aimText(p, settings)}` : ''}${p.plan ? ` · stop −${p.plan.stopPct} %` : ''}</p>` : ''}
      ${r ? `<p class="small muted">Note ${r.score}/100${pair?.marketCap ? ` · capitalisation $${Math.round(pair.marketCap).toLocaleString('fr-FR')}` : ''}${r.ageMin != null ? ` · ${Math.round(r.ageMin)} min` : ''}</p>` : ''}
      ${why ? `<ul class="bv-why">${why}</ul>` : ''}
      ${links(p?.mint || r?.mint)}
      ${p ? `<button type="button" class="btn danger wide" id="bvSell">Vendre maintenant</button>` : ''}`;
    actions.open(n.label, html);
    const sb = document.getElementById('bvSell');
    if (sb && p) sb.onclick = () => { document.getElementById('dlg')?.close(); actions.sell(p.id); };
  }

  root.querySelector('#bvToggle').onclick = () => actions.toggle();

  function render() {
    const { engine, settings, logs, pumpStatus } = ctx();
    if (!engine) return;
    sync();
    const live = settings.mode === 'live';
    const cash = live ? engine.balance : engine.state.paper.sol;
    const inPos = engine.positions.reduce((a, p) => a + (p.valueSol ?? p.solIn), 0);
    const tot = cash == null ? null : cash + inPos;
    const $ = s => root.querySelector(s);
    $('#bvLive').textContent = engine.running ? (live ? 'RÉEL' : 'SIMULATION') : 'PAUSE';
    $('#bvLive').className = 'bv-pill' + (engine.running ? (live ? ' real' : ' on') : '');
    $('#bvBal').textContent = tot == null ? '—' : `${tot.toFixed(3)} SOL`;
    $('#bvBalSub').textContent = cash == null ? '' : `libre ${cash.toFixed(3)} · en positions ${inPos.toFixed(3)}`;
    const trades = engine.state.trades.filter(x => x.mode === settings.mode);
    const P = perfStats(trades, settings).all;
    $('#bvNet').textContent = `${sgn(P.net, 3)} SOL`;
    $('#bvNet').className = 'bv-big ' + (P.net >= 0 ? 'pos' : 'neg');
    $('#bvNetSub').textContent = P.n ? `${P.n} trades · ${P.winRate} % gagnants` : 'aucun trade terminé';
    const all = [...nodes.values()];
    const k = c => all.filter(n => n.cat === c).length;
    $('#bvHead').innerHTML = engine.running
      ? `Le cerveau analyse <b>${engine.watch.size}</b> memecoins en même temps · <b style="color:${CAT.go}">${k('go')}</b> prometteurs · <b style="color:${CAT.pos}">${engine.positions.length}</b>/${engine.maxSlots()} positions${pumpStatus ? ` · pump.fun ${esc(pumpStatus)}` : ''}`
      : `Le cerveau est en pause.${engine.positions.length ? ' Les positions ouvertes restent surveillées.' : ''} Appuie sur Démarrer.`;
    const qp = Number(settings.quickProfitPct) || 0, XL = ladderOf(settings);
    if (engine.running) $('#bvHead').innerHTML += `<br><span class="small">🔁 Boucle : il achète jusqu’à ${engine.maxSlots()} memecoins en même temps, revend chacun ${XL.length ? `automatiquement à ${XL.map(xs).join(', ')} (à ${xs(XL[0])} il récupère ta mise, tout est vendu à ${xs(XL.at(-1))})` : qp > 0 ? `dès +${qp} % de profit` : 'à sa cible'} (ou au stop / stop suiveur), puis en rachète un autre, tant que tu ne l’arrêtes pas. ${P.n ? `Trades bouclés : <b>${P.n}</b> dont <b style="color:${CAT.go}">${P.wins}</b> en profit.` : ''}</span>`;
    $('#bvLegend').innerHTML = [['pos', 'position'], ['go', 'prometteur'], ['wait', 'observation'], ['risk', 'danger'], ['no', 'écarté']]
      .map(([c, l]) => `<span><i style="background:${CAT[c]}"></i>${l} ${c === 'pos' ? engine.positions.length : k(c)}</span>`).join('');
    const tb = $('#bvToggle');
    tb.textContent = engine.running ? '■ Arrêter le bot' : '▶ Démarrer le bot';
    tb.className = 'btn wide ' + (engine.running ? 'stop' : 'primary');
    // courbe du capital
    const eq = (engine.state.equity[settings.mode] || []).slice(-200);
    if (eq.length < 2) $('#bvEq').innerHTML = '<text x="150" y="40" fill="#8b7f99" font-size="10" text-anchor="middle">La courbe apparaît quand le bot tourne</text>';
    else {
      const v = eq.map(e => e.v), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
      const pts = eq.map((e, i) => `${(i / (eq.length - 1)) * 300},${66 - ((e.v - lo) / span) * 60}`).join(' ');
      const up = v.at(-1) >= v[0];
      $('#bvEq').innerHTML = `<polyline points="${pts}" fill="none" stroke="${up ? CAT.go : CAT.risk}" stroke-width="1.6"/>`;
    }
    // positions
    const eqNow = engine.equityNow?.() ?? tot, pctMax = Number(settings.maxTradePct) || 10;
    $('#bvPos').innerHTML = `<div class="bv-lbl">POSITIONS OUVERTES ${engine.positions.length}/${engine.maxSlots()}</div>`
      + (eqNow > 0 ? `<p class="small muted" style="margin:0 0 6px">Mise max par trade : <b style="color:#fff">${(eqNow * pctMax / 100).toFixed(3)} SOL</b> (${pctMax} % du capital). Le bot mise 40 à 100 % de ce plafond selon la qualité du token.</p>` : '') + (engine.positions.map(p => `
      <div class="bv-row" data-bvpos="${esc(p.mint)}"><b>${esc(p.sym)}</b><span class="muted small">${p.solIn.toFixed(3)} SOL${aimText(p, settings) ? ` · ${aimText(p, settings)}` : ''}</span>
      <b class="${(p.pnlPct || 0) >= 0 ? 'pos' : 'neg'}">${sgn(p.pnlPct || 0)} %</b></div>`).join('') || '<p class="small muted">Aucune position. Le bot achète seulement quand le gain possible vaut le risque et les frais.</p>');
    root.querySelectorAll('[data-bvpos]').forEach(el => el.onclick = () => { const n = nodes.get(el.dataset.bvpos); if (n) detail(n); });
    // pourquoi il n'achète pas
    const F = engine.funnel, rad = engine.radar;
    const count = new Map();
    for (const r of rad.filter(r => r.fails?.length)) for (const f of new Set(r.fails.map(whyOf))) count.set(f, (count.get(f) || 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 4);
    $('#bvWhy').innerHTML = `<div class="bv-lbl">POURQUOI IL ACHÈTE (OU PAS)</div>
      <p class="small">${F.analysed.toLocaleString('fr-FR')} analyses · ${(F.analysed - F.filtered).toLocaleString('fr-FR')} passent le 1er tri · <b>${F.bought}</b> achats.</p>
      ${engine.running && !engine.positions.length && !top.length ? '<p class="small muted">Rien d’intéressant pour l’instant : le bot attend une vraie occasion.</p>' : ''}
      ${top.length ? `<p class="small muted">Ce qui écarte les memecoins en ce moment :</p><ul class="bv-why">${top.map(([f, n]) => `<li class="ko">${esc(f)} <span class="muted">(${n})</span></li>`).join('')}</ul>` : ''}`;
    // est-ce que ça marche
    const v = P.verdict;
    $('#bvPerf').innerHTML = `<div class="bv-lbl">EST-CE QUE ÇA MARCHE ?</div>
      <p class="small" style="color:${{ good: CAT.go, meh: CAT.wait, bad: CAT.risk, wait: '#a3a7c2' }[v.level]}">${esc(v.text)}</p>
      ${P.n ? `<p class="small muted">Gain moyen ${P.avgWinPct == null ? '—' : sgn(P.avgWinPct) + ' %'} · perte moyenne ${P.avgLossPct == null ? '—' : sgn(P.avgLossPct) + ' %'} · gains ÷ pertes ${P.profitFactor == null ? '∞' : P.profitFactor}</p>` : ''}`;
    $('#bvLog').innerHTML = (logs || []).slice(0, 10).map(l => `<div class="${esc(l.level)}"><span class="muted">${new Date(l.t).toLocaleTimeString('fr-FR')}</span> ${esc(l.msg)}</div>`).join('') || '<span class="muted small">—</span>';
  }

  return {
    render,
    show() { visible = true; resize(); render(); if (!raf) raf = requestAnimationFrame(draw); },
    hide() { visible = false; if (raf) cancelAnimationFrame(raf); raf = 0; },
  };
}
