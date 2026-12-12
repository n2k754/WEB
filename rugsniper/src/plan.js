// Plan de trade décidé par le bot lui-même : gain possible, risque, cible, stop, trailing, durée.
// Pur et testable. Remplace les seuils fixes (TP/SL des Réglages) quand « Le bot décide des prix » est actif.

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * @param pair  paire DexScreener
 * @param m     résultat de marketCheck (score, ratio achats/ventes, mcap, âge)
 * @param s     réglages
 * @returns {{ ok, why, expectedGainPct, stopPct, rr, tp1Pct, tp2Pct, trailActPct, trailPct, maxHoldMin, maxChasePct }}
 */
export function planTrade(pair, m, s) {
  const ch5 = pair?.priceChange?.m5 ?? 0;
  const h1 = pair?.priceChange?.h1 ?? 0;

  // Risque : plus le token bouge vite, plus il faut laisser de marge avant de couper.
  const vol = Math.max(Math.abs(ch5), Math.abs(h1) / 4, 6);
  const stopPct = Math.round(clamp(vol * 0.8 + 8, 15, 35));

  // Gain possible : qualité du token (score), place pour monter (petit mcap), flux acheteur, jeunesse.
  const headroom = m.mcap < 20_000 ? 60 : m.mcap < 50_000 ? 40 : m.mcap < 100_000 ? 25 : m.mcap < 200_000 ? 10 : 0;
  const flow = clamp((m.ratio - 1) * 20, 0, 20);
  const fresh = m.ageMin <= 5 ? 15 : m.ageMin <= 15 ? 8 : 0;
  // Déjà trop monté sur 5 min : une grande partie du mouvement est passée.
  const lateChase = ch5 > 40 ? (ch5 - 40) * 0.8 : 0;
  const expectedGainPct = Math.round(clamp(20 + (m.score - 50) * 1.6 + headroom + flow + fresh - lateChase, 30, 300));

  const rr = expectedGainPct / stopPct;
  const minRr = Number(s.minRewardRisk) || 2;
  const ok = rr >= minRr;

  const tp1Pct = Math.max(20, Math.round(expectedGainPct * 0.4));
  return {
    ok,
    why: `gain possible +${expectedGainPct}% / risque −${stopPct}% (ratio ${rr.toFixed(1)})`,
    expectedGainPct, stopPct, rr,
    tp1Pct,
    tp2Pct: expectedGainPct,
    trailActPct: Math.max(15, Math.round(tp1Pct * 0.6)),
    trailPct: Math.round(clamp(stopPct * 0.75, 12, 30)),
    maxHoldMin: Math.round((Number(s.maxHoldMin) || 15) * (1 + clamp((m.score - 50) / 50, 0, 1))),
    // Prix max que le bot accepte de payer au-dessus du prix analysé (en %).
    maxChasePct: Math.round(clamp(expectedGainPct * 0.08, 3, 10)),
  };
}
