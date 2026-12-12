// Interface de RugSniper (PWA mobile).
import { loadSettings, saveSettings, DEFAULTS, FIELDS } from './config.js';
import { Engine } from './engine.js';
import { k } from './risk.js';
import { Rpc, LiveTrader } from './trader.js';
import * as W from './wallet.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sol = (x, d = 4) => (x == null || !Number.isFinite(x) ? '—' : `${x.toFixed(d)} SOL`);
const signed = (x, d = 4) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
const time = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

let settings = loadSettings();
let keypair = null;
let engine;
let logs = [];
let wakeLock = null;

// ------------------------------------------------------------------ moteur
function buildEngine() {
  engine = new Engine({
    settings, keypair,
    onUpdate: render,
    onLog: e => { logs.unshift(e); logs = logs.slice(0, 200); renderLog(); },
    onTrade: ({ side, pos, reason }) => {
      const msg = side === 'buy' ? `🟢 Achat ${pos.sym} (${settings.tradeSol} SOL)` : `🔴 Vente ${pos.sym} : ${reason}`;
      toast(msg);
      navigator.vibrate?.(side === 'buy' ? 80 : [60, 60, 60]);
      if (document.hidden && Notification?.permission === 'granted') {
        navigator.serviceWorker?.ready.then(r => r.showNotification('RugSniper', { body: msg, icon: 'icons/icon-192.png', tag: pos.id }));
      }
    },
  });
  render();
}

async function toggleBot() {
  if (engine.running) {
    engine.stop();
    releaseWake();
  } else {
    if (settings.mode === 'live' && !keypair) { toast('Déverrouille le wallet du bot (onglet Wallet)'); switchTab('wallet'); return; }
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
  if (document.visibilityState === 'visible' && engine?.running) requestWake();
});

// ------------------------------------------------------------------ rendu
function render() {
  if (!engine) return;
  const live = settings.mode === 'live';
  $('#modeBadge').textContent = live ? 'RÉEL' : 'SIMULATION';
  $('#modeBadge').classList.toggle('live', live);
  $('#balLabel').textContent = live ? 'wallet bot' : 'simulé';
  const bal = live ? engine.balance : engine.state.paper.sol;
  $('#balance').textContent = sol(bal, 3);
  const pnl = engine.state.dayPnl || 0;
  $('#dayPnl').textContent = signed(pnl, 3);
  $('#dayPnl').className = 'big ' + (pnl >= 0 ? 'pos' : 'neg');

  const btn = $('#toggleBot');
  btn.textContent = engine.running ? '■ Arrêter le bot' : '▶ Démarrer le bot';
  btn.className = 'btn wide ' + (engine.running ? 'stop' : 'primary');
  const ls = engine.lastScan;
  $('#status').textContent = engine.running
    ? `Actif · ${ls ? `dernier scan ${time(ls.t)} · ${ls.watching} tokens surveillés` : 'premier scan…'}`
    : 'Arrêté';

  const open = engine.positions;
  $('#posCount').textContent = open.length ? `(${open.length}/${settings.maxPositions})` : '';
  $('#panic').hidden = !open.length;
  $('#positions').innerHTML = open.length ? open.map(p => `
    <div class="item">
      <div class="row between"><span class="t">${esc(p.sym)} <span class="muted small">${esc(p.dexId)}</span></span>
        <span class="${(p.pnlPct || 0) >= 0 ? 'pos' : 'neg'}"><b>${signed(p.pnlPct || 0, 1)}%</b></span></div>
      <div class="small muted">Mise ${sol(p.solIn, 3)} · Valeur ${sol(p.valueSol, 4)} · depuis ${Math.round((Date.now() - p.openedAt) / 60000)} min${p.tp1Done ? ' · TP1 ✓' : ''}</div>
      <div class="small"><a href="${esc(p.url)}" target="_blank" rel="noopener">Voir sur DexScreener ↗</a></div>
    </div>`).join('') : '<p class="muted small">Aucune position.</p>';

  renderRadar();
  renderJournal();
}

function renderLog() {
  $('#log').innerHTML = logs.slice(0, 80).map(l => `<div class="${l.level}">${time(l.t)} ${esc(l.msg)}</div>`).join('') || '<span class="muted">—</span>';
}

function renderRadar() {
  const r = engine.radar;
  $('#radarInfo').textContent = r.length
    ? `${r.length} tokens analysés récemment (DexScreener${settings.useGecko ? ' + GeckoTerminal' : ''}). Seuil d’achat : score ≥ ${settings.minScore} + contrôles anti-rug.`
    : 'Le radar s’alimente quand le bot tourne.';
  $("#radar").innerHTML = [...r].sort((a, b) => (a.fails.length - b.fails.length) || (b.score - a.score)).map(c => {
    const p = c.pair;
    const col = c.fails.length ? 'var(--red)' : c.score >= settings.minScore ? 'var(--green)' : 'var(--amber)';
    return `<div class="item">
      <div class="row between"><span class="t">${esc(p.baseToken.symbol)} <span class="muted small">${esc(p.dexId)} · ${esc(c.src || '')}</span></span>
        <span class="score" style="color:${col}">${c.score}</span></div>
      <div class="small muted">${esc(c.stage)} · mcap $${k(c.mcap)} · ${c.liq ? 'liq $' + k(c.liq) : 'courbe pump'} · ${time(c.t)}</div>
      <div class="tags">${c.reasons.map(x => `<span class="tag ok">${esc(x)}</span>`).join('')}${c.fails.map(x => `<span class="tag ko">${esc(x)}</span>`).join('')}</div>
      <div class="small" style="margin-top:6px"><a href="${esc(p.url)}" target="_blank" rel="noopener">DexScreener ↗</a></div>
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

// ------------------------------------------------------------------ wallet
async function renderWallet() {
  document.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.mode === settings.mode));
  $('#modeHelp').innerHTML = settings.mode === 'live'
    ? '⚠ <b>Mode réel</b> : le bot achète et vend avec les SOL du wallet bot ci-dessous.'
    : 'Simulation : mêmes données live DexScreener et mêmes règles, avec un solde fictif. Teste ta stratégie ici avant de passer en réel.';

  const w = W.storedWallet();
  const box = $('#walletBox');
  if (!w) {
    box.innerHTML = `<div class="card">
      <b>Wallet du bot</b>
      <p class="small muted">Phantom demande une validation manuelle pour chaque transaction : un bot automatique ne peut donc pas signer à travers l’app Phantom.
      RugSniper utilise son propre wallet Solana, chiffré par ton PIN sur ce téléphone. Tu l’alimentes depuis Phantom et tu peux l’importer dans Phantom pour voir les trades.</p>
      <button class="btn primary wide" id="wNew">Créer un wallet bot (recommandé)</button>
      <button class="btn wide" id="wImport">Importer une clé privée Phantom</button>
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
      ${keypair ? '' : '<button class="btn primary wide" id="wUnlock">Déverrouiller avec le PIN</button>'}
    </div>
    <div class="card">
      <b>Alimenter depuis Phantom</b>
      <p class="small muted">Ouvre Phantom avec un transfert prérempli vers le wallet du bot (Solana Pay). Tu peux aussi coller l’adresse dans Phantom → Envoyer → SOL.</p>
      <div class="row"><input id="fundAmt" type="number" step="0.01" min="0" value="0.3" style="width:100px"> <span>SOL</span></div>
      <a class="btn primary wide center" id="fundLink" href="#">👻 Envoyer depuis Phantom</a>
    </div>
    ${keypair ? `<div class="card">
      <b>Retirer vers Phantom</b>
      <input id="wdTo" class="full" placeholder="Ton adresse Phantom" style="margin-top:8px">
      <div class="row" style="margin-top:8px"><input id="wdAmt" type="number" step="0.01" min="0" placeholder="SOL" style="width:110px">
        <button class="btn small" id="wdMax">Max</button></div>
      <button class="btn wide" id="wdGo">Retirer</button>
    </div>
    <div class="card">
      <b>Voir le wallet bot dans Phantom</b>
      <p class="small muted">Phantom → Ajouter un compte → Importer une clé privée → colle cette clé. Tu verras les tokens achetés par le bot. Ne la partage jamais.</p>
      <button class="btn wide" id="wExport">Afficher la clé privée</button>
    </div>` : ''}
    <div class="card warnbox small">Ne mets sur le wallet bot que ce que tu acceptes de perdre. Les memecoins peuvent tomber à zéro en quelques secondes.</div>
    <button class="btn danger wide" id="wForget">Supprimer le wallet de ce téléphone</button>`;

  $('#wCopy').onclick = () => { navigator.clipboard?.writeText(addr); toast('Adresse copiée'); };
  const setFund = () => { $('#fundLink').href = `solana:${addr}?amount=${encodeURIComponent($('#fundAmt').value || '0')}&label=RugSniper&message=${encodeURIComponent('Alimentation bot')}`; };
  $('#fundAmt').oninput = setFund; setFund();
  if (!keypair) $('#wUnlock').onclick = unlock;
  else {
    $('#wdMax').onclick = () => { $('#wdAmt').value = 'max'; $('#wdAmt').type = 'text'; };
    $('#wdGo').onclick = withdraw;
    $('#wExport').onclick = () => alertDlg('Clé privée du wallet bot', `<div class="addr">${esc(W.exportSecret(keypair))}</div>
      <button type="button" class="btn wide" onclick="navigator.clipboard.writeText(this.previousElementSibling.textContent)">Copier</button>`);
  }
  $('#wForget').onclick = async () => {
    const ok = await confirmDlg('Supprimer le wallet ?', 'Sans sauvegarde de la clé privée, les fonds restants seront PERDUS. Retire d’abord vers Phantom.');
    if (!ok) return;
    W.forgetWallet(); keypair = null; setMode('paper'); renderWallet();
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
    <input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN (4+ caractères)" required minlength="4">`, 'Créer');
  if (!f) return;
  await W.saveWallet(kp, f.get('pin'));
  keypair = kp; buildEngine(); renderWallet(); toast('Wallet bot créé');
}

async function importWallet() {
  const f = await formDlg('Importer une clé privée', `
    <p class="small muted">Phantom → Paramètres → ton compte → Afficher la clé privée. Conseil : crée un compte Phantom dédié au bot.</p>
    <textarea name="sk" rows="3" required placeholder="Clé privée base58"></textarea>
    <input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN (4+ caractères)" required minlength="4" style="margin-top:8px">`, 'Importer');
  if (!f) return;
  try {
    const kp = W.importSecret(f.get('sk'));
    await W.saveWallet(kp, f.get('pin'));
    keypair = kp; buildEngine(); renderWallet(); toast('Wallet importé');
  } catch (e) { toast(e.message); }
}

async function unlock() {
  const f = await formDlg('Déverrouiller', '<input name="pin" type="password" inputmode="numeric" class="full" placeholder="PIN" required>', 'OK');
  if (!f) return;
  try { keypair = await W.unlockWallet(f.get('pin')); buildEngine(); renderWallet(); toast('Wallet déverrouillé'); }
  catch (e) { toast(e.message); }
}

async function withdraw() {
  const to = $('#wdTo').value.trim();
  const v = $('#wdAmt').value.trim();
  const amt = v === 'max' ? 'max' : parseFloat(v);
  if (!to || !(amt === 'max' || amt > 0)) return toast('Adresse et montant requis');
  if (engine.running) return toast('Arrête le bot avant de retirer');
  if (!await confirmDlg('Confirmer le retrait', `Envoyer ${amt === 'max' ? 'tout le solde' : amt + ' SOL'} vers ${esc(to)} ?`)) return;
  try {
    const sig = await new LiveTrader(settings, keypair).withdraw(to, amt);
    toast('Retrait envoyé ✓'); logs.unshift({ t: Date.now(), msg: `Retrait ${amt} SOL → ${to.slice(0, 6)}… (${sig.slice(0, 10)}…)`, level: 'ok' }); renderLog(); renderWallet();
  } catch (e) { toast(e.message); }
}

async function setMode(mode) {
  if (mode === settings.mode) return;
  if (engine.running) { toast('Arrête le bot avant de changer de mode'); return; }
  if (mode === 'live') {
    if (!W.storedWallet()) { toast('Crée ou importe d’abord le wallet bot'); return; }
    if (!keypair) await unlock();
    if (!keypair) return;
    const ok = await confirmDlg('Passer en trading RÉEL ?',
      `Le bot achètera automatiquement ${settings.tradeSol} SOL par trade (max ${settings.maxPositions} positions, coupe-circuit à -${settings.dailyLossLimitSol} SOL/jour). Les memecoins sont extrêmement risqués.`);
    if (!ok) return;
  }
  settings.mode = mode; saveSettings(settings);
  buildEngine(); renderWallet();
}

// ------------------------------------------------------------------ réglages
function renderSettings() {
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

function switchTab(name) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + name));
  if (name === 'wallet') renderWallet();
  if (name === 'settings') renderSettings();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ init
document.querySelectorAll('nav button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('#toggleBot').onclick = toggleBot;
$('#panic').onclick = async () => { if (await confirmDlg('Tout vendre ?', 'Vendre immédiatement toutes les positions ouvertes.')) engine.panicSellAll(); };
$('#saveSettings').onclick = saveSettingsFromForm;
$('#resetSettings').onclick = () => { if (engine.running) return toast('Arrête le bot d’abord'); settings = { ...DEFAULTS, mode: settings.mode }; saveSettings(settings); renderSettings(); buildEngine(); toast('Valeurs par défaut restaurées'); };
$('#resetPaper').onclick = () => { if (engine.running) return toast('Arrête le bot d’abord'); engine.resetPaper(); engine.makeTrader(); render(); toast('Simulation réinitialisée'); };

// Installation PWA
let installEvt;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installCard').hidden = false; });
$('#installBtn').onclick = async () => { installEvt?.prompt(); await installEvt?.userChoice; $('#installCard').hidden = true; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// En mode réel au démarrage, on revient en simulation tant que le wallet n'est pas déverrouillé.
if (settings.mode === 'live') { settings.mode = 'paper'; saveSettings(settings); }
buildEngine();
renderLog();
setInterval(() => engine && render(), 5000);
