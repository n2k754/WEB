// Page « Sniper » du PC/Mac : même tableau de bord que l'app mobile, alimenté par le bot local (flux /events).
import { mountSniper } from '/src/sniperview.js';

let S = null;
const $ = s => document.querySelector(s);
function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
async function api(name, body = {}) {
  const r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rugsniper': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!j.ok) throw new Error(j.error || 'Erreur');
  return j;
}
const run = (p, ok) => p.then(() => ok && toast(ok)).catch(e => toast(`⚠ ${e.message}`, 6000));

const SNIPE = new Set(['snipe', 'launch']);
const view = mountSniper($('#app'), () => S && {
  running: S.running, mode: S.mode,
  equity: S.equityNow, cash: S.balance, solUsd: S.sol?.at(-1)?.[1] ?? null,
  pnl: S.pnl, hist: S.equity, live: S.equityLive,
  positions: S.positions, trades: S.trades,
  feed: (S.radar.some(r => SNIPE.has(r.kind)) ? S.radar.filter(r => SNIPE.has(r.kind)) : S.radar),
  logs: S.logs, settings: S.settings, perf: S.perf?.all,
  slots: S.capital?.slots, maxStake: S.capital?.maxStake, ladder: S.capital?.ladder, watching: S.stats?.watching,
}, {
  toggle: () => run(api(S?.running ? 'stop' : 'start'), S?.running ? 'Bot arrêté' : 'Sniper démarré'),
  sell: id => { const p = S?.positions.find(x => x.id === id); if (p && confirm(`Vendre ${p.sym} maintenant ?`)) run(api('sell', { id }), 'Vente envoyée'); },
  sellAll: () => { if (confirm('Vendre TOUTES les positions maintenant ?')) run(api('sellAll'), 'Ventes envoyées'); },
  save: values => api('settings', { values }),
}, { links: [['/cerveau', '🧠 Cerveau'], ['/expert', '⚙️ Vue experte']] });

function connect() {
  const es = new EventSource('/events');
  es.onmessage = ev => { clearTimeout(connect.lost); $('#lost').style.display = 'none'; S = JSON.parse(ev.data); view.render(); };
  es.onerror = () => { clearTimeout(connect.lost); connect.lost = setTimeout(() => { $('#lost').style.display = 'block'; }, 5000); };
}
connect();
