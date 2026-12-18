// Wallet et PnL en direct : chiffres affichés par le tableau de bord « Sniper » (téléphone et PC).
// Pur et testable : aucun appel réseau.
import { netPnl } from './golive.js';
import { ladderOf } from './risk.js';

const r = (x, d = 5) => Math.round(x * 10 ** d) / 10 ** d;
const dayStart = now => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

/**
 * @param trades     trades fermés du mode courant (les plus récents d'abord)
 * @param positions  positions ouvertes ({ solIn, solOut, valueSol })
 * @param equity     valeur totale du wallet maintenant (SOL libre + positions), null si inconnue
 * @param start      capital de départ connu (simulation : capital simulé), sinon déduit : equity − PnL total
 * @returns { equity, start, realized, unrealized, total, totalPct, today, todayPct, invested, wins, losses, n }
 *   PnL réalisé = trades fermés, frais compris ; latent = positions ouvertes au prix du moment.
 */
export function walletPnl({ trades = [], positions = [], equity = null, start = null, s = {}, now = Date.now() }) {
  const closed = trades.filter(t => t && t.closedAt);
  const nets = closed.map(t => netPnl(t, s));
  const realized = nets.reduce((a, b) => a + b, 0);
  const d0 = dayStart(now);
  const realizedToday = closed.reduce((a, t, i) => a + (t.closedAt >= d0 ? nets[i] : 0), 0);
  const unrealized = positions.reduce((a, p) => a + ((p.valueSol ?? p.solIn ?? 0) + (p.solOut || 0) - (p.solIn || 0)), 0);
  const invested = positions.reduce((a, p) => a + Math.max(0, (p.solIn || 0) - (p.solOut || 0)), 0);
  const total = realized + unrealized;
  const today = realizedToday + unrealized;
  const base = start > 0 ? start : equity != null ? equity - total : null;
  const baseToday = equity != null ? equity - today : null;
  return {
    equity: equity == null ? null : r(equity),
    start: base == null ? null : r(base),
    realized: r(realized), unrealized: r(unrealized), total: r(total), today: r(today), invested: r(invested),
    totalPct: base > 0 ? r((total / base) * 100, 2) : null,
    todayPct: baseToday > 0 ? r((today / baseToday) * 100, 2) : null,
    n: closed.length, wins: nets.filter(x => x > 0).length, losses: nets.filter(x => x <= 0).length,
  };
}

const xs = m => 'x' + String(m).replace('.', ',');
/** Prochain objectif de vente d'une position : palier x2/x3/x10 ou cible du plan. */
export function aimText(p, settings) {
  const L = ladderOf(settings);
  if (L.length) { const done = p.xDone || 0, nx = L[done]; return (done ? L.slice(0, done).map(m => xs(m) + ' ✓').join(' ') + ' · ' : '') + (nx ? `vise ${xs(nx)}` : ''); }
  return p.plan ? `vise +${p.plan.tp2Pct} %` : '';
}
