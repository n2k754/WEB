// Coûts réels d'un trade, pour que le bot mise un montant qui reste rentable selon le capital.
// Pur et testable. Utilisé par la taille des trades, le nombre de positions et la simulation (mêmes frais qu'en réel).

/** Dépôt bloqué à la création du compte d'un nouveau token sur Solana (165 octets, exempt de loyer). */
export const ACCOUNT_RENT_SOL = 0.00203928;

/** Frais d'une transaction : frais de base + priorité estimée (la moitié du plafond en moyenne). */
export const txFeeSol = s => 0.000005 + (Number(s.priorityMaxLamports) || 0) / 2 / 1e9;

/** Coût d'un aller-retour (achat + vente) hors slippage : 2 transactions + dépôt du compte (Solana). */
export const roundTripCostSol = (s, chain = 'solana') => 2 * txFeeSol(s) + (chain === 'solana' ? ACCOUNT_RENT_SOL : 0);

/** Mise minimale pour que les frais ne mangent pas plus de maxFeePct % de la mise. */
export function minStakeSol(s, chain = 'solana') {
  const pct = Math.max(1, Number(s.maxFeePct) || 8);
  return roundTripCostSol(s, chain) / (pct / 100);
}

/**
 * Nombre de positions que le capital permet, chacune avec une mise rentable.
 * Petit capital → peu de positions, mais des mises qui couvrent les frais ; gros capital → jusqu'à maxPositions.
 */
export function capitalSlots(equity, s) {
  const max = Math.max(1, Number(s.maxPositions) || 1);
  if (s.autoSlots === false || !(equity > 0)) return max;
  const investable = Math.max(0, equity - (Number(s.reserveSol) || 0)) * (Number(s.maxExposurePct) || 70) / 100;
  const stake = Math.max(minStakeSol(s), Number(s.tradeSol) || 0.05);
  return Math.max(1, Math.min(max, Math.floor(investable / stake)));
}
