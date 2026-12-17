// Entrée (cassure du range d'ouverture), sortie (stop + objectif), taille (budget) et contrôle de risque.
// Repris des skills trader-entry, trader-exit, trader-budget et trader-risk (Jake Schincariol, MIT).
import { OPEN_MIN, hhmm, parseHHMM, closeMinOf } from './market.js';
import { centsAway, r2 } from './timemachine.js';

/**
 * Cassure du range d'ouverture (15 min par défaut) : la première bougie TERMINÉE qui clôture au-dessus du plus haut du range.
 * @param D bougies du jour (tableau par créneau) ; lastSlot = dernière bougie terminée
 * @returns { state: 'range'|'waiting'|'triggered'|'stale', ... }
 */
export function orbSignal(D, { orMinutes = 15, maxLateBars = 1, volMult = 0, avgVol = null } = {}) {
  const n = orMinutes / 5;
  const done = (D || []).filter(Boolean);
  if (!done.length) return { state: 'range', why: 'pas encore de bougie' };
  const lastSlot = done.at(-1).slot;
  for (let i = 0; i < n; i++) if (!D[i]) return { state: 'range', why: `range d’ouverture en cours (${i}/${n} bougies)` };
  let oh = -Infinity, ol = Infinity;
  for (let i = 0; i < n; i++) { oh = Math.max(oh, D[i].h); ol = Math.min(ol, D[i].l); }
  let k = -1;
  for (let i = n; i <= lastSlot; i++) if (D[i] && D[i].c > oh) { k = i; break; }
  const last = D[lastSlot];
  if (k < 0) return { state: 'waiting', oh, ol, last: last.c, why: `attend une clôture au-dessus de ${oh.toFixed(2)} (encore ${(((oh - last.c) / last.c) * 100).toFixed(2)} %)` };
  const at = hhmm(OPEN_MIN + 5 * (k + 1));
  if (lastSlot - k > maxLateBars) return { state: 'stale', k, oh, ol, why: `cassure à ${at}, trop ancienne pour entrer maintenant` };
  if (volMult > 0 && avgVol > 0 && D[k].v < volMult * avgVol) return { state: 'stale', k, oh, ol, why: `cassure à ${at} sans volume (${Math.round(D[k].v)} < ${volMult}× la moyenne)` };
  return { state: 'triggered', k, oh, ol, entry: r2(D[k].c), at, why: `clôture ${r2(D[k].c)} au-dessus du range ${ol.toFixed(2)}–${oh.toFixed(2)} à ${at}` };
}

/** Stop au milieu du range (arrondi au centime vers le bas), objectif à N fois le risque. */
export function exitPlan({ entry, oh, ol, targetR = 2 }) {
  const stop = centsAway((oh + ol) / 2);
  const risk = r2(entry - stop);
  if (!(risk > 0)) return { ok: false, why: `le stop ${stop} n’est pas sous l’entrée ${entry}` };
  if (risk < 0.02 || risk / entry < 0.001) return { ok: false, why: `stop trop serré (${risk.toFixed(2)} $ par action) : le spread suffirait à le toucher` };
  return { ok: true, entry, stop, target: r2(entry + targetR * risk), risk, targetR };
}

const sharesFor = (usd, per) => (per > 0 ? Math.max(0, Math.floor((Math.round(usd * 100) + 1e-6) / Math.round(per * 100))) : 0);

/**
 * Nombre d'actions ENTIÈRES (Alpaca refuse les fractions dans un ordre bracket) : la plus petite de quatre limites.
 * @param price prix récent : un ordre au marché est dimensionné au plus haut du plan et de ce prix
 */
export function sizeTrade({ entry, stop, target }, c, { cash = null, price = null } = {}) {
  const ref = r2(price != null && price > entry ? price : entry);
  if (!(stop < ref)) return { qty: 0, refusal: `le stop ${stop} n’est plus sous le prix ${ref}` };
  if (!(target > ref)) return { qty: 0, refusal: `le prix ${ref} a déjà dépassé l’objectif ${target}` };
  const risk = r2(ref - stop), reward = r2(target - ref);
  const budget = Number(c.budgetUsd) || 0;
  const buffer = r2((budget * (Number(c.cashBufferPct) || 0)) / 100);
  let avail = budget - buffer;
  if (cash != null && cash - buffer < avail) avail = cash - buffer;
  avail = Math.max(0, r2(avail));
  const limits = [
    { name: 'perte max', shares: sharesFor(c.maxLossUsd, risk), how: `${c.maxLossUsd} $ / ${risk.toFixed(2)} $ de risque par action` },
    { name: 'part max', shares: sharesFor((budget * c.maxPositionPct) / 100, ref), how: `${c.maxPositionPct} % de ${budget} $` },
    { name: 'liquidités', shares: sharesFor(avail, ref), how: `${avail.toFixed(2)} $ disponibles (réserve ${buffer.toFixed(2)} $)` },
  ];
  const qty = Math.min(...limits.map(l => l.shares));
  const bound = limits.find(l => l.shares === qty);
  const rr = reward / risk;
  let refusal = null;
  if (qty === 0) refusal = bound.name === 'perte max' ? `une action risque ${risk.toFixed(2)} $, plus que ta perte max de ${c.maxLossUsd} $ par trade` : `une action coûte ${ref.toFixed(2)} $, au-delà de ta limite « ${bound.name} » (${bound.how})`;
  else if (rr < (Number(c.minRR) || 0) - 1e-9) refusal = `gain/risque ${rr.toFixed(2)} sous ton minimum ${c.minRR}`;
  return { qty, ref, stop, target, risk, rr: r2(rr), cost: r2(qty * ref), maxLoss: r2(qty * risk), bound: bound.name, limits, refusal };
}

/**
 * Contrôle de risque avant tout ordre (PASS ou BLOCK avec la raison). Sortir n'est jamais bloqué.
 * @param day { riskUsed, entries, symbols:Set } ; status = marketStatus()
 */
export function riskCheck(o, c, { status, day, openSymbols = new Set(), dayTrades5 = 0 }) {
  const blocks = [];
  if (!(o.stop > 0)) blocks.push('pas de stop');
  if (o.maxLoss > c.maxLossUsd + 0.005) blocks.push(`perte au stop ${o.maxLoss.toFixed(2)} $ > ${c.maxLossUsd} $`);
  if (o.rr < c.minRR - 1e-9) blocks.push(`gain/risque ${o.rr} < ${c.minRR}`);
  if (c.limits !== false) {   // garde-fous journaliers (désactivables : trades illimités)
    if (day.riskUsed + o.maxLoss > c.dailyLossUsd + 0.005) blocks.push(`risque du jour ${(day.riskUsed + o.maxLoss).toFixed(2)} $ > ${c.dailyLossUsd} $`);
    if (c.maxTrades > 0 && day.entries >= c.maxTrades) blocks.push(`${day.entries}/${c.maxTrades} trades aujourd’hui`);
  }
  if (!status.open) blocks.push(`marché fermé (${status.reason})`);
  const shift = closeMinOf(status.date) < 16 * 60 ? 180 : 0; // fermeture anticipée : la fenêtre finit 3 h plus tôt
  const from = parseHHMM(c.noBefore), to = parseHHMM(c.noAfter);
  if (from != null && status.min < from) blocks.push(`pas d’entrée avant ${c.noBefore} (New York)`);
  if (to != null && status.min >= to - shift) blocks.push(`pas d’entrée après ${hhmm(to - shift)} (New York)`);
  if (openSymbols.has(o.symbol) || day.symbols?.has(o.symbol)) blocks.push(`${o.symbol} déjà tradé aujourd’hui`);
  if ((c.blocked || []).includes(o.symbol)) blocks.push(`${o.symbol} est dans ta liste bloquée`);
  if (c.pdtGuard && dayTrades5 >= 3) blocks.push(`${dayTrades5} day trades sur 5 jours : un 4e déclencherait la règle « pattern day trader » de ton courtier`);
  return { pass: blocks.length === 0, blocks };
}
