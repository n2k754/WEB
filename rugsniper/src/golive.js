// « Contrôle avant le réel » : passer de la simulation à l'argent réel seulement si les preuves sont là.
// Idées tirées de deux fiches « Agentic » du pack Load a Brain, adaptées au trading :
//  - revue des risques avant mise en service : plafond de dépense, coupe-circuit, critère de réussite et règle d'arrêt écrits ;
//  - tests d'un agent : on juge le RÉSULTAT (le solde), et on exige que ça marche à chaque série (pass^k), pas une seule fois.
// Pur et testable.
import { txFeeSol, ACCOUNT_RENT_SOL, CLOSE_TX_SOL, capitalSlots, minStakeSol } from './costs.js';

export const GOLIVE_MIN_TRADES = 20;

/** Gain net d'un trade simulé : la vente inclut déjà ses frais ; on retire ceux de l'achat et le dépôt du compte de token. */
// Résultat net d'un trade : frais d'achat (le SOL reçu à la vente est déjà net de ses frais) et compte du token :
// dépôt perdu, sauf s'il a été récupéré en fermant le compte (il ne reste alors que la transaction de fermeture).
export const netPnl = (t, s) => (t.pnlSol ?? 0) - txFeeSol(s, t.solIn) - ((t.chain || 'solana') === 'solana' ? (t.rentBack > 0 ? CLOSE_TX_SOL : ACCOUNT_RENT_SOL) : 0);

/**
 * @param trades  trades simulés clos (les plus récents d'abord, comme engine.state.trades)
 * @param s       réglages
 * @param liveSol capital réel prévu (solde du wallet), null si inconnu
 * @returns { ready, passed, total, checks: [{ k, ok, txt }] }
 */
export function goLiveCheck({ trades = [], s, liveSol = null }) {
  const list = trades.filter(t => t.closedAt).slice(0, 200).reverse(); // ordre chronologique
  const nets = list.map(t => netPnl(t, s));
  const sum = nets.reduce((a, b) => a + b, 0);
  const checks = [];
  const add = (k, ok, txt) => checks.push({ k, ok, txt });

  // 1. Assez de trades pour juger (sinon le hasard décide)
  add('Échantillon', list.length >= GOLIVE_MIN_TRADES, `${list.length}/${GOLIVE_MIN_TRADES} trades simulés terminés`);

  // 2. Le solde compte, pas les promesses : bénéfice net après tous les frais
  add('Bénéfice net', list.length > 0 && sum > 0, `${sum >= 0 ? '+' : ''}${sum.toFixed(4)} SOL après frais`);

  // 3. Pas un seul coup de chance : encore positif sans le meilleur trade
  const best = nets.length ? Math.max(...nets) : 0;
  add('Sans le coup de chance', list.length > 1 && sum - best > 0, `sans le meilleur trade : ${sum - best >= 0 ? '+' : ''}${(sum - best).toFixed(4)} SOL`);

  // 4. Régularité (pass^k) : chaque tiers de la période est positif
  const k = 3, n = list.length;
  const thirds = n >= k ? Array.from({ length: k }, (_, i) => nets.slice(Math.floor((i * n) / k), Math.floor(((i + 1) * n) / k)).reduce((a, b) => a + b, 0)) : [];
  const okThirds = thirds.filter(x => x > 0).length;
  add('Régularité', thirds.length === k && okThirds === k, thirds.length ? `${okThirds}/${k} périodes gagnantes (${thirds.map(x => (x >= 0 ? '+' : '') + x.toFixed(3)).join(' · ')})` : 'pas assez de trades');

  // 5. Pire chute du capital simulé (règle d'arrêt crédible)
  let eq = 0, peak = 0, dd = 0;
  for (const x of nets) { eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  const start = Number(s.paperStartSol) || 1;
  const ddPct = (dd / start) * 100;
  add('Pire chute', list.length > 0 && ddPct <= 35, `${ddPct.toFixed(0)}% du capital simulé (max 35%)`);

  // 6. Garde-fous réglés : plafond par trade, coupe-circuit journalier, pause après une série de pertes
  const cap = liveSol > 0 ? liveSol : start;
  const lim = Number(s.dailyLossLimitSol) || 0;
  const guards = lim > 0 && lim <= cap * 0.35 && (Number(s.maxTradePct) || 100) <= 30 && (Number(s.maxLossStreak) || 0) > 0;
  if (s.riskLimits === false) add('Garde-fous', false, 'désactivés : trades illimités et aucune limite de pertes (ton choix, réactivables dans Réglages)');
  else add('Garde-fous', guards, `perte max/jour ${lim} SOL (≤ 35% de ${cap.toFixed(3)}), mise ≤ ${s.maxTradePct}%, pause après ${s.maxLossStreak || '∞'} pertes`);

  // 7. Le capital réel permet au moins une mise rentable (frais ≤ maxFeePct)
  if (liveSol != null) {
    const investable = Math.max(0, liveSol - (Number(s.reserveSol) || 0)) * (Number(s.maxExposurePct) || 70) / 100;
    const min = minStakeSol(s);
    const ok = investable >= min;
    const slots = capitalSlots(liveSol, s);
    add('Capital réel', ok, ok ? `${liveSol.toFixed(3)} SOL → ${slots} place${slots > 1 ? 's' : ''}` : `${liveSol.toFixed(3)} SOL : trop peu pour une mise rentable (min. ${min.toFixed(3)} SOL)`);
  }

  const passed = checks.filter(c => c.ok).length;
  return { ready: passed === checks.length, passed, total: checks.length, checks };
}
