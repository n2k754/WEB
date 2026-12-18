// Taille de chaque trade décidée par le bot, proportionnelle au CAPITAL : jamais plus de maxTradePct % (10 % par défaut).
// Exemple : 1 SOL de capital → 0,1 SOL max par trade ; 3 SOL → 0,3 SOL max. Le capital monte, les mises montent ;
// il baisse, elles baissent (on ne rattrape pas ses pertes en misant plus).
// Dans ce plafond, la mise dépend de la conviction (note), du gain possible / risque et de la largeur du stop :
// ~40 % du plafond pour un token limite, 100 % pour les meilleurs. `tradeSol` ne sert que si le capital est inconnu.
import { roundTripCostSol, minStakeSol } from './costs.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export const MIN_TRADE_SOL = 0.01;

/**
 * @returns {{ sol: number, why: string[], feePct?: number, reason?: string }}
 *   sol = 0 si aucune mise rentable n'est possible ; reason dit pourquoi (fonds insuffisants, frais trop lourds…).
 */
export function sizeTrade({ plan, m, pair, solUsd, avail, equity, s, mult: extra = 1 }) {
  const base = Number(s.tradeSol) || 0.05;
  const why = [];

  // 1. Conviction (score du token) + qualité du pari (gain possible / risque)
  const conviction = clamp((m.score - 50) / 50, 0, 1);
  const edge = plan ? clamp((plan.rr - 2) / 4, 0, 1) : 0;
  const pct = Number(s.maxTradePct) || 10;
  const maxStake = equity > 0 ? (equity * pct) / 100 : null;
  let frac = maxStake ? 0.4 + 0.6 * (0.6 * conviction + 0.4 * edge) : 0.5 + 1.7 * (0.6 * conviction + 0.4 * edge); // part du plafond (ou × mise de base)
  if (maxStake) why.push(`max ${pct}% du capital = ${maxStake.toFixed(3)} SOL`);
  why.push(`conviction ${m.score}`);
  if (plan) why.push(`gain/risque ${plan.rr.toFixed(1)}`);

  // 2. Risque constant : plus le stop est large, plus la mise est petite
  if (plan) frac *= clamp(20 / plan.stopPct, 0.6, maxStake ? 1 : 1.3);

  // 2b. Ajustement du « cerveau » : marché, série de résultats, performance de la chaîne
  if (extra !== 1) { frac *= extra; why.push(`cerveau ×${extra.toFixed(2)}`); }

  let size = maxStake ? maxStake * frac : base * frac;
  let ceiling = Infinity; // le plus bas des plafonds de prudence : la mise ne le dépasse jamais, même pour couvrir les frais
  const cap = (limit, label) => { ceiling = Math.min(ceiling, limit); if (size > limit) { size = limit; why.push(label); } };

  // 3. Plafond de liquidité : jamais plus de 1,5 % de la liquidité (impact sur le prix à l'entrée ET à la sortie)
  const refUsd = pair?.liquidity?.usd ?? (m.mcap || 0) * 0.15; // courbe pump.fun : pas de pool, on se base sur le market cap
  if (solUsd > 0 && refUsd > 0) cap((refUsd * 0.015) / solUsd, 'plafonné par la liquidité');

  // 4. Plafond de capital : un seul trade ne dépasse jamais X % du capital total
  if (maxStake) cap(maxStake, `plafond ${pct}% du capital atteint`);

  // 4b. Budget de risque (inspiré du skill « trader-budget ») : si le stop saute, la perte ne dépasse pas X % du capital
  const riskPct = Number(s.maxLossTradePct) || 0;
  if (plan && equity > 0 && riskPct > 0 && plan.stopPct > 0) cap((equity * riskPct / 100) / (plan.stopPct / 100), `perte max ${riskPct}% du capital si stop`);

  // 5. Fonds réellement disponibles
  cap(avail, 'limité par le solde');

  // 6. Rentabilité : les frais (transactions + dépôt du compte de token) ne doivent pas dépasser maxFeePct % de la mise.
  //    Mise trop petite → remontée au minimum rentable si les plafonds de prudence le permettent, sinon pas d'achat.
  const chain = pair?.chainId || 'solana';
  const minStake = Math.max(MIN_TRADE_SOL, Math.ceil(minStakeSol(s, chain) * 1000) / 1000);
  const cost = roundTripCostSol(s, chain, minStake);
  if (size < minStake) {
    if (minStake <= ceiling) { size = minStake; why.push(`relevée au minimum rentable (${minStake.toFixed(3)} SOL)`); }
    else {
      const reason = avail < minStake
        ? `fonds insuffisants pour une mise rentable (${Math.max(0, avail).toFixed(3)} SOL dispo, ${minStake.toFixed(3)} SOL nécessaires)`
        : `mise max ${Math.max(0, ceiling).toFixed(3)} SOL trop petite : les frais (${cost.toFixed(4)} SOL) dépasseraient ${Number(s.maxFeePct) || 8}%`;
      return { sol: 0, why, reason };
    }
  }
  else size = Math.floor(size * 1000) / 1000;
  if (size < MIN_TRADE_SOL) return { sol: 0, why, reason: 'mise inférieure au minimum (0,01 SOL)' };
  const feePct = Math.round((roundTripCostSol(s, chain, size) / size) * 1000) / 10;
  why.push(`frais ~${feePct}%`);
  return { sol: size, why, feePct };
}
