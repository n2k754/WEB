// Taille de chaque trade décidée par le bot (plus de mise fixe) : conviction, ratio gain/risque, volatilité,
// liquidité du token et capital disponible. `tradeSol` (Réglages) est la mise de BASE ; la mise réelle varie de ~0,3× à ~2,5×.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export const MIN_TRADE_SOL = 0.01;

/**
 * @returns {{ sol: number, why: string[] }}  sol = 0 si rien d'acceptable n'est possible (fonds insuffisants).
 */
export function sizeTrade({ plan, m, pair, solUsd, avail, equity, s, mult: extra = 1 }) {
  const base = Number(s.tradeSol) || 0.05;
  const why = [];

  // 1. Conviction (score du token) + qualité du pari (gain possible / risque)
  const conviction = clamp((m.score - 50) / 50, 0, 1);
  const edge = plan ? clamp((plan.rr - 2) / 4, 0, 1) : 0;
  let mult = 0.5 + 1.7 * (0.6 * conviction + 0.4 * edge); // 0,5× à 2,2×
  why.push(`conviction ${m.score}`);
  if (plan) why.push(`gain/risque ${plan.rr.toFixed(1)}`);

  // 2. Risque constant : plus le stop est large, plus la mise est petite
  if (plan) mult *= clamp(25 / plan.stopPct, 0.6, 1.3);

  // 2b. Ajustement du « cerveau » : marché, série de résultats, performance de la chaîne
  if (extra !== 1) { mult *= extra; why.push(`cerveau ×${extra.toFixed(2)}`); }

  let size = base * mult;

  // 3. Plafond de liquidité : jamais plus de 1,5 % de la liquidité (impact sur le prix à l'entrée ET à la sortie)
  const refUsd = pair?.liquidity?.usd ?? (m.mcap || 0) * 0.15; // courbe pump.fun : pas de pool, on se base sur le market cap
  if (solUsd > 0 && refUsd > 0) {
    const cap = (refUsd * 0.015) / solUsd;
    if (size > cap) { size = cap; why.push('plafonné par la liquidité'); }
  }

  // 4. Plafond de capital : un seul trade ne dépasse jamais X % du capital total
  const pct = Number(s.maxTradePct) || 25;
  if (equity > 0 && size > (equity * pct) / 100) { size = (equity * pct) / 100; why.push(`max ${pct}% du capital`); }

  // 4b. Budget de risque (inspiré du skill « trader-budget ») : si le stop saute, la perte ne dépasse pas X % du capital
  const riskPct = Number(s.maxLossTradePct) || 0;
  if (plan && equity > 0 && riskPct > 0 && plan.stopPct > 0) {
    const cap = (equity * riskPct / 100) / (plan.stopPct / 100);
    if (size > cap) { size = cap; why.push(`perte max ${riskPct}% du capital si stop`); }
  }

  // 5. Fonds réellement disponibles
  if (size > avail) { size = avail; why.push('limité par le solde'); }

  size = Math.floor(size * 1000) / 1000;
  return size >= MIN_TRADE_SOL ? { sol: size, why } : { sol: 0, why };
}
