// « Mission » du bot, à vérifier honnêtement : rembourser ses frais de trading, rembourser ses coûts,
// faire mieux que l'investissement passif (garder ses SOL, ou acheter du Bitcoin), et progression vers l'objectif (×10).
// Pur et testable.

/**
 * @param ref       { t, startSol, solUsd, btcUsd } : point de départ (capital et prix au lancement)
 * @param equitySol capital actuel (solde + positions)
 * @param feesSol   frais payés depuis le départ (transactions + dépôts de comptes de token)
 * @param botCostUsd coûts fixes du bot (0 : pas d'IA payante, API gratuites)
 */
export function computeMission({ ref, equitySol, solUsd, btcUsd, feesSol = 0, botCostUsd = 0, goal = 10 }) {
  if (!ref || !(ref.startSol > 0) || !(equitySol >= 0)) return null;
  const netSol = equitySol - ref.startSol;
  const grossSol = netSol + feesSol;
  const multiple = equitySol / ref.startSol;
  const usd = solUsd > 0 ? solUsd : ref.solUsd;
  const netUsd = usd > 0 ? netSol * usd : null;

  // 1. Frais de trading remboursés : les gains bruts couvrent tous les frais payés.
  const fees = { paidSol: feesSol, grossSol, covered: grossSol >= feesSol && feesSol > 0, ratio: feesSol > 0 ? grossSol / feesSol : null };
  // 2. Coûts du bot remboursés (abonnements, serveur…). 0 $ par défaut : le bot n'utilise ni IA payante ni API payante.
  const costs = { usd: botCostUsd, covered: botCostUsd <= 0 ? true : netUsd != null && netUsd >= botCostUsd };
  // 3. Mieux que l'investissement passif.
  const vsSolPct = (multiple - 1) * 100; // garder ses SOL sans rien faire : le capital en SOL ne bouge pas
  let vsBtcPct = null;
  if (ref.btcUsd > 0 && btcUsd > 0 && ref.solUsd > 0 && usd > 0) {
    const btcHoldUsd = (ref.startSol * (ref.btcSolUsd || ref.solUsd) / ref.btcUsd) * btcUsd; // les mêmes dollars placés en Bitcoin au départ
    vsBtcPct = ((equitySol * usd) / btcHoldUsd - 1) * 100;
  }
  const passive = { vsSolPct, vsBtcPct, beats: vsSolPct > 0 && (vsBtcPct == null || vsBtcPct > 0) };
  // 4. Objectif (×10 par défaut) : progression honnête, sans extrapolation.
  const progressPct = Math.max(0, Math.min(100, ((multiple - 1) / (goal - 1)) * 100));
  return { netSol, netUsd, multiple, goal, progressPct, fees, costs, passive, sinceMs: Date.now() - ref.t };
}
