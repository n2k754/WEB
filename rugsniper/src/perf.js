// « Est-ce que ça marche ? » : les vrais chiffres des trades terminés, frais compris.
// Le critère qui compte n'est pas le % de trades gagnants mais le résultat NET : gains − pertes − frais.
import { netPnl } from './golive.js';

export const PERF_MIN_TRADES = 20;   // en dessous, le hasard domine : pas de verdict

const r = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/** Statistiques d'une liste de trades fermés (du plus récent au plus ancien). */
export function perfOf(trades, s) {
  const list = trades.filter(t => t && t.closedAt);
  const nets = list.map(t => netPnl(t, s));
  const pct = list.map((t, i) => (t.solIn > 0 ? (nets[i] / t.solIn) * 100 : 0));
  const wins = nets.filter(x => x > 0), losses = nets.filter(x => x <= 0);
  const winPct = pct.filter(x => x > 0), lossPct = pct.filter(x => x <= 0);
  const sum = a => a.reduce((x, y) => x + y, 0);
  const avg = a => (a.length ? sum(a) / a.length : null);
  const grossWin = sum(wins), grossLoss = -sum(losses);
  const n = list.length;
  const last = nets.slice(0, 20);
  return {
    n,
    wins: wins.length,
    winRate: n ? Math.round((wins.length / n) * 100) : null,
    avgWinPct: avg(winPct) == null ? null : r(avg(winPct), 1),
    avgLossPct: avg(lossPct) == null ? null : r(avg(lossPct), 1),
    net: r(sum(nets)),
    perTrade: n ? r(sum(nets) / n, 5) : null,
    profitFactor: grossLoss > 0 ? r(grossWin / grossLoss, 2) : grossWin > 0 ? null : 0,
    best: n ? r(Math.max(...nets)) : null,
    worst: n ? r(Math.min(...nets)) : null,
    last20: last.length ? { n: last.length, winRate: Math.round((last.filter(x => x > 0).length / last.length) * 100), net: r(sum(last)) } : null,
  };
}

/** Verdict en français simple. */
export function verdictOf(p) {
  if (!p.n) return { level: 'wait', text: 'Aucun trade terminé pour l’instant. Laisse tourner le bot en simulation.' };
  if (p.n < PERF_MIN_TRADES) return { level: 'wait', text: `Seulement ${p.n} trade${p.n > 1 ? 's' : ''} terminé${p.n > 1 ? 's' : ''} : trop peu pour juger (il en faut au moins ${PERF_MIN_TRADES}). Continue en simulation.` };
  if (p.net > 0 && (p.profitFactor == null || p.profitFactor >= 1.3)) return { level: 'good', text: `Ça marche pour l’instant : chaque trade rapporte en moyenne ${p.perTrade > 0 ? '+' : ''}${p.perTrade.toLocaleString('fr-FR', { maximumFractionDigits: 4 })} SOL, frais compris.` };
  if (p.net > 0) return { level: 'meh', text: 'Légèrement gagnant, mais la marge est mince : une mauvaise série peut tout effacer.' };
  return { level: 'bad', text: 'Ça ne marche pas pour l’instant : les pertes et les frais dépassent les gains. Ne passe pas en réel.' };
}

/** Résumé pour l'affichage : tous les trades du mode courant, et ceux pris en mode sélectif. */
export function perfStats(trades, s) {
  const all = perfOf(trades, s);
  const sel = perfOf(trades.filter(t => t.sel), s);
  const other = perfOf(trades.filter(t => !t.sel), s);
  return { all: { ...all, verdict: verdictOf(all) }, selective: { ...sel, verdict: verdictOf(sel) }, other, minTrades: PERF_MIN_TRADES };
}
