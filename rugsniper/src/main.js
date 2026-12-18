// Interface de RugSniper (PWA mobile).
import { loadSettings, saveSettings, DEFAULTS, FIELDS } from './config.js';
import { Engine } from './engine.js';
import { k } from './risk.js';
import { Rpc, LiveTrader, keypairSigner, phantomSigner, fundFromPhantom } from './trader.js';
import { phantomProvider, connectPhantom, openInPhantomLink, tradingViewWidget, dexChartEmbed } from './services.js';
import { runConnectScreen, renderStrip, svcChip, status as svcStatus, SERVICES, short } from './connect.js';
import * as W from './wallet.js';
import { initMarket } from './market.js';
import { isNewer } from './version.js';
import { COCKPIT_HTML, updateCockpit } from './cockpit.js';
import { chainLabel } from './config.js';
import { PumpFeed } from './pumpfeed.js';
import { BtcWatch } from './btcmarkets.js';
import { minStakeSol } from './costs.js';
import { goLiveCheck, netPnl } from './golive.js';
import { mountSniper } from './sniperview.js';
import { walletPnl } from './pnl.js';
import { perfStats } from './perf.js';
import { ladderOf } from './risk.js';
import { mountBrain, aimText } from './brainview.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sol = (x, d = 4) => (x == null || !Number.isFinite(x) ? '—' : `${x.toFixed(d)} SOL`);
const signed = (x, d = 4) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
const time = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

let settings = loadSettings();
let keypair = null;
let phantomAddr = null;   // adresse connectée via le fournisseur Phantom (navigateur Phantom)
let engine;
let logs = [];
let logFilter = null;
let wakeLock = null;

const LOGS_KEY = 'rs.logs.v1';
try { logs = JSON.parse(localStorage.getItem(LOGS_KEY) || '[]'); } catch { logs = []; }
const persistLogs = () => { try { localStorage.setItem(LOGS_KEY, JSON.stringify(logs.slice(0, 300))); } catch { /* plein */ } };

// Messages répétés (même texte aux chiffres près, même service) : on met à jour la ligne au lieu d'en empiler.
const logKey = e => `${e.svc}|${e.level}|${String(e.msg).replace(/[\d.,]+/g, '#')}`;
function addLog(e) {
  const key = logKey(e);
  const i = logs.findIndex(l => e.t - l.t < 180000 && logKey(l) === key);
  if (i !== -1) e.n = (logs[i].n || 1) + 1;
  logs = [e, ...logs.filter((_, j) => j !== i)].slice(0, 300);
  persistLogs();
  renderLog();
}

// ------------------------------------------------------------------ moteur
function currentSigner() {
  if (settings.signer === 'phantom') {
    const p = phantomProvider();
    return p && phantomAddr ? phantomSigner(p, phantomAddr) : null;
  }
  return keypair ? keypairSigner(keypair) : null;
}

// Flux pump.fun en direct : beaucoup plus de nouveaux tokens analysés (chaque lancement capté à la seconde).
const pump = new PumpFeed({ log: (msg, level, svc) => addLog({ t: Date.now(), msg, level, svc }) });
const syncPump = () => (settings.pumpLive !== false ? pump.start() : pump.stop());
// Bitcoin en direct sur 50+ marchés : comparaison des prix et écarts de courte durée (affichage seulement).
const btc = new BtcWatch({ onUpdate: () => engine && updateCockpit(engine, settings, { btc }) });
const syncBtc = () => (settings.btcMarkets !== false ? btc.start() : btc.stop());

function buildEngine() {
  syncPump();
  syncBtc();
  // Un seul moteur à la fois : l'ancien est arrêté proprement et l'état « actif » est conservé.
  const wasRunning = engine?.running;
  engine?.dispose();
  engine = new Engine({
    settings, signer: currentSigner(),
    hooks: { extraTokens: () => (settings.pumpLive !== false ? pump.extraTokens() : new Map()), pump }, // pump : prix trade par trade, sorties instantanées
    onUpdate: render,
    onLog: addLog,
    onAlert: (kind, title, body) => {
      toast((kind === 'resume' ? '✅ ' : '⛔ ') + title + (body ? ' — ' + body : ''));
      navigator.vibrate?.([120, 60, 120]);
      if (document.hidden && window.Notification?.permission === 'granted') {
        navigator.serviceWorker?.ready.then(r => r.showNotification('RugSniper', { body: title + (body ? ' — ' + body : ''), icon: 'icons/icon-192.png', tag: 'rs-' + kind }));
      }
    },
    onTrade: ({ side, pos, reason }) => {
      const msg = side === 'buy' ? `Achat ${pos.sym} (${(+pos.solIn).toFixed(3)} SOL)` : `Vente ${pos.sym} : ${reason}`;
      toast((side === 'buy' ? '🟢 ' : '🔴 ') + msg);
      navigator.vibrate?.(side === 'buy' ? 80 : [60, 60, 60]);
      if (document.hidden && window.Notification?.permission === 'granted') {
        navigator.serviceWorker?.ready.then(r => r.showNotification('RugSniper', { body: msg, icon: 'icons/icon-192.png', tag: pos.id }));
      }
    },
  });
  if (wasRunning) engine.start().catch(e => toast(e.message));
  render();
}

async function toggleBot() {
  if (engine.running) {
    engine.stop();
    releaseWake();
  } else {
    if (settings.mode === 'live' && !engine.trader) {
      toast(settings.signer === 'phantom' ? 'Connecte Phantom (onglet Wallet)' : 'Déverrouille le wallet du bot (onglet Wallet)');
      switchTab('wallet'); return;
    }
    try {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      await engine.start();
      requestWake();
    } catch (e) { toast(e.message); }
  }
  render();
}

// Garde l'écran allumé pendant que le bot tourne (sinon le téléphone met l'app en pause).
async function requestWake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* non supporté */ }
}
function releaseWake() { wakeLock?.release?.(); wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (engine?.running || engine?.monitoring)) requestWake();
});

// ------------------------------------------------------------------ rendu
function render() {
  if (!engine) return;
  const live = settings.mode === 'live';
  $('#modeBadge').textContent = live ? (settings.signer === 'phantom' ? 'RÉEL · PHANTOM' : 'RÉEL') : 'SIMULATION';
  $('#modeBadge').classList.toggle('live', live);
  const btn = $('#toggleBot');
  btn.textContent = engine.running ? '■ Arrêter le bot' : '▶ Démarrer le bot';
  btn.className = 'btn wide ' + (engine.running ? 'stop' : 'primary');
  $('.hero').classList.toggle('running', engine.running);
  const ls = engine.lastScan;
  $('#status').textContent = engine.running
    ? `Actif · ${ls ? `dernier scan ${time(ls.t)} · ${ls.watching} tokens surveillés` : 'premier scan…'}`
    : engine.monitoring ? 'Arrêté (pas de nouveaux achats) · positions toujours surveillées' : 'Arrêté';
  // Ce que le capital permet : nombre de positions et mise minimale pour que les frais restent raisonnables.
  const slots = engine.maxSlots();
  $('#status').textContent += ` · ${slots} place${slots > 1 ? 's' : ''} pour ce capital (mise min. rentable ${minStakeSol(settings).toFixed(3)} SOL)`;
  if (settings.pumpLive !== false && pump.status.state !== 'off') $('#status').textContent += ` · pump.fun ${pump.status.state === 'connecté' ? `${pump.status.perMin}/min · ${pump.status.tracked} en direct` : pump.status.state}`;
  $('#status').textContent += ` · v${__APP_VERSION__}`;

  renderStrip($('#strip'), logs, logFilter);
  if (brainOn()) brain.render();
  if (sniperOn()) sniper.render();
  renderRadar();
  renderJournal();
  renderLive();
}

// ------------------------------------------------------------------ temps réel (rafraîchi chaque seconde)
const prevNum = new Map();
function flash(el, val) {
  const prev = prevNum.get(el.id);
  prevNum.set(el.id, val);
  if (prev == null || Math.abs(val - prev) < 1e-9) return;
  el.classList.remove('fup', 'fdn');
  void el.offsetWidth; // relance l'animation
  el.classList.add(val > prev ? 'fup' : 'fdn');
}
const ago = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };

function renderLive() {
  if (!engine) return;
  const live = settings.mode === 'live';
  $('#balLabel').textContent = live ? (settings.signer === 'phantom' ? 'Phantom · total' : 'wallet bot · total') : 'simulé · total';
  const cash = live ? engine.balance : engine.state.paper.sol;
  const open = engine.positions;
  const invested = open.reduce((a, p) => a + (p.valueSol ?? p.solIn), 0);
  const total = cash == null ? null : cash + invested; // valeur totale : solde libre + positions au prix du moment
  $('#balance').textContent = total == null ? '—' : sol(total, 4);
  if (total != null) flash($('#balance'), total);
  $('#balSub').textContent = cash == null ? '' : `LIBRE ${cash.toFixed(3)} · EN POSITIONS ${invested.toFixed(3)}`;
  const latent = engine.unrealizedSol;
  const pnl = engine.dayPnlLive; // réalisé + latent
  $('#dayPnl').textContent = signed(pnl, 4);
  $('#dayPnl').className = 'big ' + (pnl >= 0 ? 'pos' : 'neg');
  flash($('#dayPnl'), pnl);
  $('#pnlSub').textContent = `RÉALISÉ ${signed(engine.state.dayPnl || 0, 4)} · LATENT ${signed(latent, 4)}`;

  $('#posCount').textContent = open.length ? `(${open.length}/${settings.maxPositions})` : '';
  $('#panic').hidden = !open.length;
  $('#positions').innerHTML = open.length ? open.map(p => `
    <div class="item tap" data-pos="${esc(p.id)}">
      <div class="row between"><span class="t">${esc(p.sym)} <span class="muted small mono">${esc(p.dexId)} · ${esc(chainLabel(p.chain || 'solana'))}</span></span>
        <span class="${(p.pnlPct || 0) >= 0 ? 'pos' : 'neg'}"><b>${signed(p.pnlPct || 0, 1)}%</b>${p.priceSrc === 'tape' ? ' ⚡' : ''} <span class="small mono">${signed((p.valueSol ?? p.solIn) - p.solIn, 4)}</span></span></div>
      <div class="small muted">Mise ${sol(p.solIn, 3)} · Valeur ${sol(p.valueSol ?? p.solIn, 4)} · depuis ${ago(Date.now() - p.openedAt)}${p.xDone ? '' : p.tp1Done ? ' · TP1 ✓' : ''}</div>
      <div class="small muted">${aimText(p, settings) ? `Le bot ${aimText(p, settings)} · ` : ''}${p.plan ? `stop −${p.plan.stopPct}% · ` : ''}Touche pour le graphique</div>
    </div>`).join('') : '<p class="muted small">Aucune position.</p>';
  document.querySelectorAll('[data-pos]').forEach(el => el.onclick = () => showPosition(el.dataset.pos));
  updateCockpit(engine, settings, { btc });
  const mr = document.getElementById('ck-mreset');
  if (mr) mr.onclick = () => {
    if (!confirm('Nouveau départ de la mission ? Le capital actuel devient la référence et les frais repartent de zéro.')) return;
    engine.missionReset(); render(); toast('Mission : nouveau départ');
  };
}

function renderLog() {
  renderStrip($('#strip'), logs, logFilter);
  const list = logFilter ? logs.filter(l => l.svc === logFilter) : logs;
  $('#logTitle').textContent = logFilter ? `EXECUTION LOG · ${SERVICES[logFilter].name.toUpperCase()}` : 'EXECUTION LOG · LIVE';
  $('#log').innerHTML = list.slice(0, 100).map(l => `<div class="lg ${l.level}">${svcChip(l.svc)}<span class="lt">${time(l.t)}</span><span>${esc(l.msg)}${l.n > 1 ? ` <span class="rep">×${l.n}</span>` : ''}</span></div>`).join('')
    || `<p class="muted small">Aucune action ${logFilter ? SERVICES[logFilter].name : ''} pour l’instant.</p>`;
}

function renderRadar() {
  if (!$('#radar')) return;
  const r = engine.radar;
  $('#radarInfo').textContent = r.length
    ? `${r.length} tokens analysés récemment (DexScreener${settings.useGecko ? ' + GeckoTerminal' : ''}). Seuil d’achat : score ≥ ${settings.minScore} + contrôles anti-rug${settings.useRugcheck ? ' + RugCheck' : ''}.`
    : 'Le radar s’alimente quand le bot tourne.';
  $('#radar').innerHTML = [...r].sort((a, b) => (a.fails.length - b.fails.length) || (b.score - a.score)).map(c => {
    const p = c.pair;
    const col = c.fails.length ? 'var(--red)' : c.score >= settings.minScore ? 'var(--green)' : 'var(--amber)';
    return `<div class="item">
      <div class="row between"><span class="t">${esc(p.baseToken.symbol)} <span class="muted small mono">${esc(p.dexId)} · ${esc(chainLabel(p.chainId || 'solana'))} · ${esc(c.src || '')}</span></span>
        <span class="score" style="color:${col}">${c.score}</span></div>
      <div class="small muted">${esc(c.stage)}${c.ta ? ` · technique <b style="color:${c.ta.rating >= 0.1 ? 'var(--green)' : c.ta.rating <= -0.1 ? 'var(--red)' : 'var(--amber)'}">${esc(c.ta.label)}</b>${c.ta.rsi != null ? ` (RSI ${c.ta.rsi})` : ''}` : ''} · mcap $${k(c.mcap)} · ${c.liq ? 'liq $' + k(c.liq) : 'courbe pump'} · ${time(c.t)}</div>
      <div class="tags">${c.reasons.map(x => `<span class="tag ok">${esc(x)}</span>`).join('')}${c.fails.map(x => `<span class="tag ko">${esc(x)}</span>`).join('')}</div>
      <div class="small" style="margin-top:6px"><a href="${esc(p.url)}" target="_blank" rel="noopener">DexScreener ↗</a>${(p.chainId || 'solana') === 'solana' ? ` · <a href="https://rugcheck.xyz/tokens/${esc(c.mint)}" target="_blank" rel="noopener">RugCheck ↗</a>` : ''}</div>
    </div>`;
  }).join('');
}

function renderJournal() {
  const t = engine.state.trades.filter(x => x.mode === settings.mode);
  const wins = t.filter(x => x.pnlSol > 0).length;
  const total = t.reduce((a, x) => a + x.pnlSol, 0);
  $('#stats').innerHTML = `
    <div class="stat"><b>${t.length}</b><span class="small muted">trades</span></div>
    <div class="stat"><b>${t.length ? Math.round(wins / t.length * 100) : 0}%</b><span class="small muted">gagnants</span></div>
    <div class="stat"><b class="${total >= 0 ? 'pos' : 'neg'}">${signed(total, 3)}</b><span class="small muted">SOL total</span></div>`;
  $('#trades').innerHTML = t.map(x => `<div class="item">
      <div class="row between"><span class="t">${esc(x.sym)}</span><span class="${x.pnlSol >= 0 ? 'pos' : 'neg'}"><b>${signed(x.pnlSol)} SOL</b> (${signed((x.solOut / x.solIn - 1) * 100, 0)}%)</span></div>
      <div class="small muted">${new Date(x.openedAt).toLocaleString('fr-FR')} · ${Math.round((x.closedAt - x.openedAt) / 60000)} min · ${esc(x.closeReason)}</div>
      <div class="small"><a href="${esc(x.url)}" target="_blank" rel="noopener">DexScreener ↗</a>${x.mode === 'live' && x.buySig ? ` · <a href="https://solscan.io/tx/${esc(x.buySig)}" target="_blank" rel="noopener">tx achat ↗</a>` : ''}</div>
    </div>`).join('') || '<p class="muted small">Pas encore de trade fermé.</p>';
}

function showPosition(id) {
  const p = engine.positions.find(x => x.id === id);
  if (!p) return;
  addLog({ t: Date.now(), svc: 'tv', level: 'info', msg: `Graphique ${p.sym} ouvert` });
  alertDlg(`${p.sym} · ${signed(p.pnlPct || 0, 1)}%`, `
    <iframe class="chart" src="${esc(dexChartEmbed(p.pairAddress, p.chain || 'solana'))}" title="Graphique ${esc(p.sym)}" loading="lazy"></iframe>
    <p class="small muted">Graphique TradingView fourni par DexScreener · entrée ${p.entryPrice.toExponential(3)} SOL · plus haut ${signed((p.peakPrice / p.entryPrice - 1) * 100, 1)}%</p>
    ${p.sells.map(s => `<div class="small">${time(s.t)} vendu ${s.pct}% → ${sol(s.sol)} (${esc(s.reason)})</div>`).join('')}
    <div class="row"><a class="btn small" href="${esc(p.url)}" target="_blank" rel="noopener">DexScreener ↗</a>
    ${(p.chain || 'solana') === 'solana' ? `<a class="btn small" href="https://rugcheck.xyz/tokens/${esc(p.mint)}" target="_blank" rel="noopener">RugCheck ↗</a>` : ''}</div>`);
}

let tvMounted = false;
function mountTradingView() {
  if (tvMounted) return;
  tvMounted = true;
  tradingViewWidget($('#tvWidget'), 'technical-analysis', {
    interval: '15m', width: '100%', isTransparent: true, height: 400, symbol: 'BINANCE:SOLUSDT',
    showIntervalTabs: true, displayMode: 'single', locale: 'fr', colorTheme: 'dark',
  }).then(() => addLog({ t: Date.now(), svc: 'tv', level: 'ok', msg: 'Signaux techniques SOL/USDT chargés (15 min)' }))
    .catch(e => { tvMounted = false; addLog({ t: Date.now(), svc: 'tv', level: 'err', msg: e.message }); });
}

// ------------------------------------------------------------------ wallet / Phantom
async function doConnectPhantom() {
  const addr = await connectPhantom();
  phantomAddr = addr;
  if (settings.phantomAddress !== addr) { settings.phantomAddress = addr; saveSettings(settings); }
  svcStatus.phantom = { state: 'ok', detail: `Connecté · ${short(addr)}` };
  addLog({ t: Date.now(), svc: 'phantom', level: 'ok', msg: `Phantom connecté : ${addr}` });
  if (!engine?.running) buildEngine();
  return addr;
}

async function renderWallet() {
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === settings.mode));
  document.querySelectorAll('#signerSeg button').forEach(b => b.classList.toggle('on', b.dataset.signer === settings.signer));
  $('#modeHelp').innerHTML = settings.mode === 'live'
    ? `⚠ <b>Mode réel</b> : le bot trade avec ${settings.signer === 'phantom' ? 'ton compte Phantom' : 'le wallet du bot'}.`
    : (() => {
      const g = goLiveCheck({ trades: engine.state.trades.filter(x => x.mode === 'paper'), s: settings });
      return 'Simulation : mêmes données live et mêmes règles, avec un solde fictif. Teste ta stratégie ici avant de passer en réel.'
        + `<br><br><b>Contrôle avant le réel : ${g.passed}/${g.total}</b>${goLiveHtml(g)}`;
    })();
  $('#signerHelp').innerHTML = settings.signer === 'phantom'
    ? 'Le bot trade directement depuis ton Phantom. <b>Phantom te demande de valider chaque achat et chaque vente</b> : garde l’app ouverte et réponds vite (les rugs vont vite). Fonctionne uniquement dans le navigateur de l’app Phantom.'
    : 'Le bot signe tout seul avec son propre wallet (100 % automatique, le plus rapide). Tu l’alimentes depuis Phantom en 1 validation.';

  const prov = phantomProvider();
  const pa = phantomAddr || settings.phantomAddress;
  $('#phantomBox').innerHTML = `<div class="card ph" style="--c:${SERVICES.phantom.color}">
    <div class="row between"><b class="row">${svcChip('phantom')} Ton compte Phantom</b>
      <span class="badge ${phantomAddr ? 'okb' : ''}">${phantomAddr ? 'connecté' : pa ? 'adresse liée' : 'non lié'}</span></div>
    ${pa ? `<div class="addr" style="margin-top:8px">${esc(pa)}</div><p class="big" id="phBal" style="margin:10px 0 0;font-size:20px;font-weight:800">…</p>` : ''}
    ${prov && !phantomAddr ? '<button class="btn primary wide" id="phConnect">Connecter Phantom</button>' : ''}
    ${!prov ? `<p class="small muted">Pour connecter ton Phantom au bot, ouvre RugSniper dans le navigateur intégré de Phantom (onglet 🧭 de l’app Phantom). Tu peux aussi seulement coller ton adresse pour les retraits.</p>
      <a class="btn primary wide center" href="${esc(openInPhantomLink())}">Ouvrir RugSniper dans Phantom</a>
      <div class="row" style="margin-top:6px"><input id="phAddr" class="full" placeholder="Ou colle ton adresse Phantom" value="${esc(settings.phantomAddress)}" autocomplete="off" autocapitalize="off"><button class="btn small" id="phSave">OK</button></div>` : ''}
  </div>`;
  $('#phConnect') && ($('#phConnect').onclick = async () => { try { await doConnectPhantom(); renderWallet(); toast('Phantom connecté'); } catch (e) { toast(e.message); } });
  $('#phSave') && ($('#phSave').onclick = () => {
    const v = $('#phAddr').value.trim();
    if (v && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return toast('Adresse Solana invalide');
    settings.phantomAddress = v; saveSettings(settings);
    addLog({ t: Date.now(), svc: 'phantom', level: 'ok', msg: v ? `Adresse Phantom liée : ${v}` : 'Adresse Phantom retirée' });
    renderWallet();
  });
  if (pa) new Rpc(settings.rpcUrl).solBalance(pa).then(b => { const el = $('#phBal'); if (el) el.textContent = `${b.toFixed(4)} SOL`; })
    .catch(e => { const el = $('#phBal'); if (el) el.innerHTML = `<span class="small neg">${esc(e.message)}</span>`; });

  renderBotWallet(prov, pa);
}

async function renderBotWallet(prov, pa) {
  const w = W.storedWallet();
  const box = $('#walletBox');
  if (!w) {
    box.innerHTML = `<div class="card">
      <b>Wallet du bot</b>
      <p class="small muted">Pour le trading 100 % automatique, RugSniper utilise son propre wallet Solana, chiffré par ton PIN sur ce téléphone. Tu l’alimentes depuis Phantom et tu peux l’importer dans Phantom pour voir les trades.</p>
      <button class="btn primary wide" id="wNew">Créer un wallet bot (recommandé)</button>
      <button class="btn wide" id="wImport">Importer une clé privée</button>
    </div>`;
    $('#wNew').onclick = createWallet;
    $('#wImport').onclick = importWallet;
    return;
  }
  const addr = w.pubkey;
  box.innerHTML = `<div class="card">
      <div class="row between"><b>Wallet du bot</b><span class="badge">${keypair ? '🔓 déverrouillé' : '🔒 verrouillé'}</span></div>
      <div class="addr" style="margin-top:8px">${esc(addr)}</div>
      <div class="row" style="margin-top:8px"><button class="btn small" id="wCopy">Copier l’adresse</button>
        <a class="btn small" href="https://solscan.io/account/${esc(addr)}" target="_blank" rel="noopener">Solscan ↗</a></div>
      <p class="big" id="wBal" style="margin:12px 0 0;font-size:22px;font-weight:800">…</p>
      ${keypair ? `<label class="f" style="margin-top:8px"><span>Garder déverrouillé sur ce téléphone (démarrage 100 % automatique)</span><input type="checkbox" id="wKeep" ${W.isRemembered() ? 'checked' : ''}></label>` : '<button class="btn primary wide" id="wUnlock">Déverrouiller avec le PIN</button>'}
    </div>
    <div class="card">
      <b class="row">${svcChip('phantom')} Alimenter depuis Phantom</b>
      <div class="row" style="margin-top:8px"><input id="fundAmt" type="number" step="0.01" min="0" value="0.3" style="width:100px"> <span>SOL</span></div>
      ${prov && phantomAddr
        ? '<button class="btn primary wide" id="fundPh">Envoyer depuis Phantom (1 validation)</button>'
        : '<a class="btn primary wide center" id="fundLink" href="#">Envoyer depuis Phantom</a><p class="small muted">Ouvre Phantom avec le transfert prérempli (Solana Pay). Sinon : Phantom → Envoyer → SOL → colle l’adresse du bot.</p>'}
    </div>
    ${keypair ? `<div class="card">
      <b class="row">${svcChip('phantom')} Retirer vers Phantom</b>
      <input id="wdTo" class="full" placeholder="Ton adresse Phantom" value="${esc(pa || '')}" style="margin-top:8px">
      <div class="row" style="margin-top:8px"><input id="wdAmt" type="text" inputmode="decimal" placeholder="SOL" style="width:110px">
        <button class="btn small" id="wdMax">Max</button></div>
      <button class="btn wide" id="wdGo">Retirer</button>
    </div>
    <div class="card">
      <b>Voir le wallet bot dans Phantom</b>
      <p class="small muted">Phantom → Ajouter un compte → Importer une clé privée → colle cette clé. Tu verras les tokens achetés par le bot. Ne la partage jamais.</p>
      <button class="btn wide" id="wExport">Afficher la clé privée</button>
    </div>` : ''}
    <div class="card warnbox small">Ne mets sur le wallet que ce que tu acceptes de perdre. Les memecoins peuvent tomber à zéro en quelques secondes.</div>
    <button class="btn danger wide" id="wForget">Supprimer le wallet bot de ce téléphone</button>`;

  $('#wCopy').onclick = () => { navigator.clipboard?.writeText(addr); toast('Adresse copiée'); };
  const amt = () => parseFloat($('#fundAmt').value || '0');
  if ($('#fundLink')) {
    const setFund = () => { $('#fundLink').href = `solana:${addr}?amount=${encodeURIComponent(amt() || 0)}&label=RugSniper&message=${encodeURIComponent('Alimentation bot')}`; };
    $('#fundAmt').oninput = setFund; setFund();
    $('#fundLink').addEventListener('click', () => addLog({ t: Date.now(), svc: 'phantom', level: 'info', msg: `Ouverture de Phantom : envoi de ${amt()} SOL vers le bot` }));
  }
  if ($('#fundPh')) $('#fundPh').onclick = async () => {
    try {
      addLog({ t: Date.now(), svc: 'phantom', level: 'warn', msg: `Valide l’envoi de ${amt()} SOL vers le bot dans Phantom…` });
      const sig = await fundFromPhantom(phantomProvider(), settings.rpcUrl, phantomAddr, addr, amt());
      addLog({ t: Date.now(), svc: 'phantom', level: 'ok', msg: `${amt()} SOL envoyés au bot (${sig.slice(0, 10)}…)` });
      toast('Wallet bot alimenté ✓'); renderWallet(); engine.refreshBalance();
    } catch (e) { addLog({ t: Date.now(), svc: 'phantom', level: 'err', msg: `Envoi refusé/échoué : ${e.message}` }); toast(e.message); }
  };
  if (!keypair) $('#wUnlock').onclick = unlock;
  if ($('#wKeep')) $('#wKeep').onchange = async e => {
    if (e.target.checked) { await W.rememberOnDevice(keypair); toast('Le wallet se déverrouillera tout seul'); }
    else { await W.forgetDevice(); toast('PIN demandé à chaque ouverture'); }
  };
  else {
    $('#wdMax').onclick = () => { $('#wdAmt').value = 'max'; };
    $('#wdGo').onclick = withdraw;
    $('#wExport').onclick = () => alertDlg('Clé privée du wallet bot', `<div class="addr">${esc(W.exportSecret(keypair))}</div>
      <button type="button" class="btn wide" onclick="navigator.clipboard.writeText(this.previousElementSibling.textContent)">Copier</button>`);
  }
  $('#wForget').onclick = async () => {
    const ok = await confirmDlg('Supprimer le wallet ?', 'Sans sauvegarde de la clé privée, les fonds restants seront PERDUS. Retire d’abord vers Phantom.');
    if (!ok) return;
    W.forgetWallet(); keypair = null; if (settings.signer === 'bot') await setMode('paper'); buildEngine(); renderWallet();
  };
  try {
    const b = await new Rpc(settings.rpcUrl).solBalance(addr);
    $('#wBal').textContent = `${b.toFixed(4)} SOL`;
  } catch (e) { $('#wBal').innerHTML = `<span class="small neg">${esc(e.message)}</span>`; }
}

async function createWallet() {
  const kp = W.newKeypair();
  const f = await formDlg('Nouveau wallet bot', `
    <p class="small">Sauvegarde cette clé privée (gestionnaire de mots de passe ou import dans Phantom). Elle ne sera plus affichée sans ton PIN.</p>
    <div class="addr">${esc(W.exportSecret(kp))}</div>
    <p class="small muted">Choisis un PIN pour chiffrer la clé sur ce téléphone :</p>
    <input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN (4+ caractères)" required minlength="4">
    <label class="f"><span>Garder déverrouillé sur ce téléphone (bot 100 % automatique, plus de PIN à chaque ouverture)</span><input type="checkbox" name="keep" checked></label>`, 'Créer');
  if (!f) return;
  await W.saveWallet(kp, f.get('pin'));
  if (f.get('keep')) await W.rememberOnDevice(kp).catch(() => {});
  keypair = kp; buildEngine(); renderWallet(); toast('Wallet bot créé');
}

async function importWallet() {
  const f = await formDlg('Importer une clé privée', `
    <p class="small muted">Conseil : crée un compte Phantom dédié au bot plutôt que d’importer ton compte principal.</p>
    <textarea name="sk" rows="3" required placeholder="Clé privée base58"></textarea>
    <input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN (4+ caractères)" required minlength="4" style="margin-top:8px">
    <label class="f"><span>Garder déverrouillé sur ce téléphone (bot 100 % automatique, plus de PIN à chaque ouverture)</span><input type="checkbox" name="keep" checked></label>`, 'Importer');
  if (!f) return;
  try {
    const kp = W.importSecret(f.get('sk'));
    await W.saveWallet(kp, f.get('pin'));
    if (f.get('keep')) await W.rememberOnDevice(kp).catch(() => {});
    keypair = kp; buildEngine(); renderWallet(); toast('Wallet importé');
  } catch (e) { toast(e.message); }
}

async function unlock() {
  const f = await formDlg('Déverrouiller', '<input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN" required>    <label class="f"><span>Garder déverrouillé sur ce téléphone (bot 100 % automatique, plus de PIN à chaque ouverture)</span><input type="checkbox" name="keep" checked></label>', 'OK');
  if (!f) return;
  try {
    keypair = await W.unlockWallet(f.get('pin'));
    if (f.get('keep')) await W.rememberOnDevice(keypair).catch(() => {});
    buildEngine(); renderWallet(); toast('Wallet déverrouillé');
  }
  catch (e) { toast(e.message); }
}

async function withdraw() {
  const to = $('#wdTo').value.trim();
  const v = $('#wdAmt').value.trim().replace(',', '.');
  const amt = v === 'max' ? 'max' : parseFloat(v);
  if (!to || !(amt === 'max' || amt > 0)) return toast('Adresse et montant requis');
  if (engine.running) return toast('Arrête le bot avant de retirer');
  if (!await confirmDlg('Confirmer le retrait', `Envoyer ${amt === 'max' ? 'tout le solde' : amt + ' SOL'} vers ${esc(to)} ?`)) return;
  try {
    const sig = await new LiveTrader(settings, keypair).withdraw(to, amt);
    toast('Retrait envoyé ✓');
    addLog({ t: Date.now(), svc: 'phantom', level: 'ok', msg: `Retrait ${amt} SOL → Phantom ${short(to)} (${sig.slice(0, 10)}…)` });
    renderWallet();
  } catch (e) { toast(e.message); }
}

async function setSigner(signer) {
  if (signer === settings.signer) return;
  if (engine.running) return toast('Arrête le bot avant de changer');
  if (signer === 'phantom' && !phantomProvider()) {
    toast('Ouvre RugSniper dans le navigateur de Phantom pour trader depuis Phantom');
    return;
  }
  if (signer === 'phantom' && !phantomAddr) { try { await doConnectPhantom(); } catch (e) { return toast(e.message); } }
  settings.signer = signer; saveSettings(settings);
  buildEngine(); renderWallet();
}

const goLiveHtml = g => `<span class="golive">${g.checks.map(c => `<span class="${c.ok ? 'pos' : 'neg'}">${c.ok ? '✓' : '✗'} <b>${esc(c.k)}</b> : ${esc(c.txt)}</span>`).join('')}</span>`;

async function setMode(mode) {
  if (mode === settings.mode) return;
  if (engine.running) { toast('Arrête le bot avant de changer de mode'); return; }
  if (mode === 'live') {
    if (settings.signer === 'bot') {
      if (!W.storedWallet()) { toast('Crée ou importe d’abord le wallet bot'); return; }
      if (!keypair) await unlock();
      if (!keypair) return;
    } else if (!phantomAddr) {
      try { await doConnectPhantom(); } catch (e) { toast(e.message); return; }
    }
    const addr = settings.signer === 'phantom' ? phantomAddr : W.storedWallet()?.pubkey;
    const liveSol = addr ? await new Rpc(settings.rpcUrl).solBalance(addr).catch(() => null) : null;
    const g = goLiveCheck({ trades: engine.state.trades.filter(x => x.mode === 'paper'), s: settings, liveSol });
    const ok = await confirmDlg(g.ready ? 'Passer en trading RÉEL ?' : `⚠ Contrôle avant le réel : ${g.passed}/${g.total}`,
      `${goLiveHtml(g)}${g.ready ? '' : '<b>La simulation ne prouve pas encore que la stratégie gagne.</b> Continue en simulation, ou confirme seulement si tu acceptes de perdre cette somme.<br><br>'}Le bot misera jusqu’à ${settings.maxTradePct ?? 10} % du capital par trade (40 à 100 % de ce plafond selon la qualité du token) depuis ${settings.signer === 'phantom' ? 'ton Phantom' : 'le wallet du bot'} (${settings.riskLimits === false ? 'garde-fous désactivés : trades illimités, aucune limite de pertes' : `max ${settings.maxPositions} positions, coupe-circuit à -${settings.dailyLossLimitSol} SOL/jour`}). Les memecoins sont extrêmement risqués.`);
    if (!ok) return;
  }
  settings.mode = mode; saveSettings(settings);
  buildEngine(); renderWallet();
}

// ------------------------------------------------------------------ réglages
function renderSettings() {
  $('#appVersion').textContent = `RugSniper version ${__APP_VERSION__}`;
  $('#settingsForm').innerHTML = FIELDS.map(([title, fields]) => `<fieldset><legend>${esc(title)}</legend>${fields.map(([key, label, type]) => {
    const v = settings[key];
    const input = type === 'bool' ? `<input type="checkbox" name="${key}" ${v ? 'checked' : ''}>`
      : type === 'num' ? `<input type="number" step="any" name="${key}" value="${esc(v)}">`
      : `<input type="text" name="${key}" value="${esc(v)}" autocomplete="off" autocapitalize="off">`;
    return `<label class="f"><span>${esc(label)}</span>${input}</label>`;
  }).join('')}</fieldset>`).join('');
}

function saveSettingsFromForm() {
  if (engine.running) return toast('Arrête le bot avant de modifier les réglages');
  const form = $('#settingsForm');
  for (const [, fields] of FIELDS) for (const [key, , type] of fields) {
    const el = form.elements[key];
    settings[key] = type === 'bool' ? el.checked : type === 'num' ? (Number.isFinite(parseFloat(el.value)) ? parseFloat(el.value) : DEFAULTS[key]) : el.value.trim();
  }
  saveSettings(settings); buildEngine(); toast('Réglages enregistrés');
}

// ------------------------------------------------------------------ dialogues
function formDlg(title, html, okLabel = 'OK') {
  return new Promise(resolve => {
    const d = $('#dlg'), f = $('#dlgForm');
    f.innerHTML = `<h3 style="margin-top:0">${esc(title)}</h3>${html}
      <div class="row"><button class="btn wide" value="cancel" formnovalidate>Annuler</button><button class="btn primary wide" value="ok">${esc(okLabel)}</button></div>`;
    d.onclose = () => resolve(d.returnValue === 'ok' ? new FormData(f) : null);
    d.returnValue = ''; d.showModal();
  });
}
const confirmDlg = (title, text) => formDlg(title, `<p>${text}</p>`, 'Confirmer').then(Boolean);
const alertDlg = (title, html) => formDlg(title, html, 'Fermer');

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3200);
}

// Vue cerveau (onglet par défaut) : tous les memecoins analysés en même temps, sous forme de neurones.
const brain = mountBrain($('#tab-brain'), () => ({
  engine, settings, logs,
  pumpStatus: settings.pumpLive !== false && pump.status.state !== 'off' ? (pump.status.state === 'connecté' ? `${pump.status.perMin} nouveaux/min` : pump.status.state) : '',
}), {
  toggle: () => toggleBot(),
  open: (title, html) => alertDlg(title, html),
  sell: async id => {
    const p = engine.positions.find(x => x.id === id);
    if (!p || !(await confirmDlg(`Vendre ${p.sym} ?`, 'Vendre toute la position maintenant, au prix du marché.'))) return;
    engine.exit(p, { pct: 100, reason: 'vente manuelle', urgent: true }, p.lastPrice).catch(e => toast(e.message)).finally(render);
  },
});
const brainOn = () => $('#tab-brain').classList.contains('active');

// Tableau de bord Sniper (onglet par défaut) : wallet et PnL en direct, positions, lancements pump.fun, historique.
const sniper = mountSniper($('#tab-sniper'), () => {
  if (!engine) return null;
  const mode = settings.mode, eq = engine.equityNow();
  const trades = engine.state.trades.filter(t => t.mode === mode);
  return {
    running: engine.running, mode, equity: eq, solUsd: engine.solLast || null,
    cash: mode === 'live' ? engine.balance : engine.state.paper.sol,
    pnl: walletPnl({ trades, positions: engine.positions, equity: eq, s: settings }),
    hist: (engine.state.equity[mode] || []).map(e => [e.t, e.v]),
    positions: engine.positions.map(p => ({ ...p, aim: aimText(p, settings), snipe: !!p.plan?.snipe })),
    trades: trades.slice(0, 60).map(t => ({ ...t, net: netPnl(t, settings), x: t.solIn ? t.solOut / t.solIn : null, reason: t.closeReason })),
    feed: engine.radar.slice(0, 60).map(r => ({ sym: r.pair.baseToken.symbol, kind: r.kind, stage: r.stage, fails: r.fails, reasons: r.reasons, t: r.t, url: r.pair.url })),
    logs, settings, perf: perfStats(trades, settings).all,
    slots: engine.maxSlots(), maxStake: eq > 0 ? eq * (Number(settings.maxTradePct) || 10) / 100 : null, ladder: ladderOf(settings), watching: engine.watch.size,
  };
}, {
  toggle: () => toggleBot(),
  sell: async id => {
    const p = engine.positions.find(x => x.id === id);
    if (!p || !(await confirmDlg(`Vendre ${p.sym} ?`, 'Vendre toute la position maintenant, au prix du marché.'))) return;
    engine.exit(p, { pct: 100, reason: 'vente manuelle', urgent: true }, p.lastPrice).catch(e => toast(e.message)).finally(render);
  },
  sellAll: async () => { if (await confirmDlg('Tout vendre ?', 'Vendre immédiatement toutes les positions ouvertes.')) engine.panicSellAll(); },
  save: async values => {
    if (engine.running) throw new Error('Arrête le bot avant de modifier les réglages');
    Object.assign(settings, values); saveSettings(settings); buildEngine();
  },
}, { compact: true });
const sniperOn = () => $('#tab-sniper').classList.contains('active');
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && brainOn()) brain.show(); });

function switchTab(name) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + name));
  if (name === 'market') market.show(); else market.hide();
  if (name === 'brain') brain.show(); else brain.hide();
  if (name === 'sniper') sniper.show(); else sniper.hide();
  if (name === 'wallet') renderWallet();
  if (name === 'settings') renderSettings();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ installation
function installHelp() {
  const ua = navigator.userAgent;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const inApp = /TikTok|musical_ly|Bytedance|Instagram|FBAN|FBAV|Snapchat|Line\//i.test(ua);
  const card = $('#installCard');
  if (standalone || phantomProvider()) return;
  if (inApp) {
    card.hidden = false;
    $('#installText').innerHTML = 'Tu es dans le navigateur d’une autre app (TikTok, Instagram…) : l’installation y est impossible. Touche <b>⋯</b> puis <b>Ouvrir dans le navigateur</b> (Safari sur iPhone, Chrome sur Android).';
    $('#installBtn').hidden = true;
  } else if (ios) {
    card.hidden = false;
    $('#installText').innerHTML = 'Sur iPhone : dans <b>Safari</b>, touche le bouton <b>Partager</b> <span class="ios-share">⬆</span> puis <b>« Sur l’écran d’accueil »</b> et <b>Ajouter</b>. RugSniper apparaît comme une app.';
    $('#installBtn').hidden = true;
  }
}

// ------------------------------------------------------------------ init
document.querySelectorAll('nav button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
document.querySelectorAll('#modeSeg button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
document.querySelectorAll('#signerSeg button').forEach(b => b.onclick = () => setSigner(b.dataset.signer));
$('#toggleBot').onclick = toggleBot;
$('#panic').onclick = async () => { if (await confirmDlg('Tout vendre ?', 'Vendre immédiatement toutes les positions ouvertes.')) engine.panicSellAll(); };
$('#saveSettings').onclick = saveSettingsFromForm;
$('#resetSettings').onclick = () => { if (engine.running) return toast('Arrête le bot d’abord'); settings = { ...DEFAULTS, mode: settings.mode, signer: settings.signer, phantomAddress: settings.phantomAddress }; saveSettings(settings); renderSettings(); buildEngine(); toast('Valeurs par défaut restaurées'); };
$('#resetPaper').onclick = () => { if (engine.running) return toast('Arrête le bot d’abord'); engine.resetPaper(); engine.makeTrader(); render(); toast('Simulation réinitialisée'); };
$('#strip').addEventListener('click', e => {
  const b = e.target.closest('[data-svc]');
  if (!b) return;
  logFilter = logFilter === b.dataset.svc ? null : b.dataset.svc;
  renderLog();
});
$('#reconnect').onclick = () => startConnect();
$('#tvDetails').addEventListener('toggle', e => e.target.open && mountTradingView());

let installEvt;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installCard').hidden = false; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { installEvt?.prompt(); await installEvt?.userChoice; $('#installCard').hidden = true; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (settings.signer === 'phantom' && !phantomProvider()) { settings.signer = 'bot'; saveSettings(settings); }
const wantedLive = settings.mode === 'live';

function startConnect() {
  return runConnectScreen({
    settings,
    onAddress: addr => { phantomAddr = addr; if (settings.phantomAddress !== addr) { settings.phantomAddress = addr; saveSettings(settings); } },
    onLog: addLog,
    onConnectPhantom: doConnectPhantom,
  }).then(async () => {
    if (!engine?.running) buildEngine();
    renderLog();
    if (settings.autoStart && !engine.running) {
      if (settings.mode === 'live' && !engine.trader) {
        addLog({ t: Date.now(), svc: 'bot', level: 'warn', msg: 'Démarrage auto en attente : déverrouille le wallet (onglet Wallet)' });
      } else {
        addLog({ t: Date.now(), svc: 'bot', level: 'ok', msg: 'Démarrage automatique' });
        await toggleBot();
      }
    }
  });
}

$('#cockpit').innerHTML = COCKPIT_HTML;
const market = initMarket({
  $, getEngine: () => engine, getSettings: () => settings, toast, addLog,
  dialog: (title, html) => alertDlg(title, html),
});

(async () => {
  // Wallet gardé déverrouillé sur ce téléphone → le mode réel reprend tout seul.
  keypair = await W.autoUnlock();
  if (wantedLive && !(settings.signer === 'bot' ? keypair : phantomProvider())) {
    settings.mode = 'paper'; saveSettings(settings);
    addLog({ t: Date.now(), svc: 'bot', level: 'warn', msg: 'Mode réel suspendu : wallet verrouillé. Déverrouille-le (onglet Wallet) pour reprendre.' });
  }
  buildEngine();
  sniper.show();
  renderLog();
  installHelp();
  startConnect();
  checkUpdate();
  setInterval(checkUpdate, 5 * 60000);
})();

// Bandeau « nouvelle version » : affiché seulement si une version PLUS RÉCENTE est réellement servie
// (version.json, index.html et app.js à jour). L'hébergeur peut servir quelques minutes des fichiers de
// versions différentes : dans ce cas on attend, sans bandeau.
async function checkUpdate() {
  try {
    const bar = $('#updBar');
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const { version } = await r.json();
    if (!isNewer(version, __APP_VERSION__)) { bar?.remove(); return; }
    if (bar) return;
    let tried = null;
    try { tried = localStorage.getItem('rs.updTried'); } catch { /* stockage indisponible */ }
    if (tried === String(version)) return; // déjà tenté : l'hébergeur sert encore l'ancienne copie
    const [html, js] = await Promise.all([
      fetch(`index.html?t=${Date.now()}`, { cache: 'no-store' }).then(x => x.text()),
      fetch(`app.js?t=${Date.now()}`, { cache: 'no-store' }).then(x => x.text()),
    ]);
    if (!html.includes(`app.js?v=${version}`) || !js.includes(`"${version}"`)) return;
    const el = document.createElement('div');
    el.id = 'updBar';
    el.innerHTML = '<span>Nouvelle version de RugSniper disponible</span><button class="btn small">Mettre à jour</button>';
    el.querySelector('button').onclick = async () => {
      try { localStorage.setItem('rs.updTried', String(version)); } catch { /* ignore */ }
      const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
      await Promise.all(regs.map(x => x.update().catch(() => {})));
      const keys = await caches?.keys?.() || [];
      await Promise.all(keys.map(k => caches.delete(k)));
      location.replace(`${location.pathname}?u=${version}`); // URL neuve : contourne la copie en cache de l'hébergeur
    };
    document.body.appendChild(el);
  } catch { /* hors ligne */ }
}
if (location.search.includes('u=')) history.replaceState(null, '', location.pathname); // nettoie l'URL après mise à jour
setInterval(() => { if (!engine) return; renderLive(); if (brainOn()) brain.render(); if (sniperOn()) sniper.render(); }, 1000);
