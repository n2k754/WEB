// Coûts réels d'un trade, pour que le bot mise un montant qui reste rentable selon le capital.
// Pur et testable. Utilisé par la taille des trades, le nombre de positions et la simulation (mêmes frais qu'en réel).

/** Dépôt bloqué à la création du compte d'un nouveau token sur Solana (165 octets, exempt de loyer). */
export const ACCOUNT_RENT_SOL = 0.00203928;

/** Frais de base d'une transaction Solana (une signature). */
export const BASE_TX_SOL = 0.000005;
/** Coût de la fermeture du compte d'un token après la vente : une transaction sans priorité. Le dépôt revient au wallet. */
export const CLOSE_TX_SOL = BASE_TX_SOL;

/**
 * Priority fee (lamports) d'un ordre. Via pump.fun (PumpPortal), elle est payée EN ENTIER à chaque transaction :
 * on la proportionne donc à la mise (priorityPctOfStake % de la mise, entre priorityMinLamports et priorityMaxLamports).
 * Une sortie urgente (rug, créateur qui vend) paie toujours le maximum : vitesse d'abord.
 */
export function priorityLamports(s, stakeSol, urgent = false) {
  const max = Math.max(0, Number(s.priorityMaxLamports) || 0);
  const pct = Number(s.priorityPctOfStake);
  if (urgent || !(pct > 0)) return max;
  const stake = stakeSol > 0 ? stakeSol : Number(s.tradeSol) || 0.05;
  const min = Math.min(max, Math.max(0, Number(s.priorityMinLamports) || 0));
  return Math.round(Math.min(max, Math.max(min, (stake * pct / 100) * 1e9)));
}

/** Frais d'une transaction (frais de base + priorité) pour une mise donnée. */
export const txFeeSol = (s, stakeSol) => BASE_TX_SOL + priorityLamports(s, stakeSol) / 1e9;

/** Ce que coûte le compte du token sur un aller-retour : le dépôt s'il n'est pas récupéré, sinon la transaction qui le récupère. */
export const accountCostSol = (s, chain = 'solana') => (chain !== 'solana' ? 0 : s.closeAccounts === false ? ACCOUNT_RENT_SOL : CLOSE_TX_SOL);

/** Coût d'un aller-retour (achat + vente) hors slippage et commissions en % : 2 transactions + compte du token. */
export const roundTripCostSol = (s, chain = 'solana', stakeSol) => 2 * txFeeSol(s, stakeSol) + accountCostSol(s, chain);

/** Mise minimale pour que les frais ne mangent pas plus de maxFeePct % de la mise. */
export function minStakeSol(s, chain = 'solana') {
  const pct = Math.max(1, Number(s.maxFeePct) || 8) / 100;
  const ok = x => roundTripCostSol(s, chain, x) <= pct * x;
  let lo = 0.0001, hi = 100;
  if (!ok(hi)) return hi;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; }
  return hi;
}

/**
 * Nombre de positions que le capital permet, chacune avec une mise rentable.
 * Petit capital → peu de positions, mais des mises qui couvrent les frais ; gros capital → jusqu'à maxPositions.
 */
export function capitalSlots(equity, s) {
  // Garde-fous désactivés : pas de plafond d'exposition (tout le capital est utilisable), mais maxPositions reste le plafond.
  const free = s.riskLimits === false;
  const fallback = Math.max(1, Number(s.maxPositions) || 1);
  if (!(equity > 0)) return fallback;
  if (s.autoSlots === false) return fallback;
  const investable = Math.max(0, equity - (Number(s.reserveSol) || 0)) * (free ? 100 : Number(s.maxExposurePct) || 70) / 100;
  const stake = Math.max(minStakeSol(s), 0.01, (equity * (Number(s.maxTradePct) || 10) / 100) * 0.6);   // mise typique : ~60 % du plafond par trade
  return Math.max(1, Math.min(fallback, Math.floor(investable / stake)));   // maxPositions : toujours respecté
}
