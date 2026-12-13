// Contrôle de qualité d'un token AVANT d'envisager l'achat : élimine les pièges classiques des memecoins
// (volume truqué, liquidité ridicule, pump déjà fait, vendeurs dominants) et ajuste le score selon la dynamique réelle.
// Pur et testable : ne lit que la paire DexScreener.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** @returns {{ fails: string[], reasons: string[], adjust: number }} adjust ∈ [-10, +8] points de score. */
export function qualityCheck(pair, m, s) {
  const fails = [];
  const reasons = [];
  let adjust = 0;

  const pump = pair.dexId === 'pumpfun';
  const liq = pair.liquidity?.usd;
  const vol5 = pair.volume?.m5 || 0;
  const volH1 = pair.volume?.h1 || 0;
  const b5 = pair.txns?.m5?.buys || 0;
  const s5 = pair.txns?.m5?.sells || 0;
  const bH1 = pair.txns?.h1?.buys;
  const sH1 = pair.txns?.h1?.sells;
  const h1 = pair.priceChange?.h1;
  const h6 = pair.priceChange?.h6;
  const maxH1 = Number(s.maxH1Pct) || 400;

  // --- éliminatoire : le mouvement est déjà fait, ou le token s'effondre
  if (Number.isFinite(h1) && h1 > maxH1) fails.push(`déjà explosé (+${Math.round(h1)}% en 1 h)`);
  else if (Number.isFinite(h6) && h6 > maxH1 * 2.5) fails.push(`déjà explosé (+${Math.round(h6)}% en 6 h)`);
  if (Number.isFinite(h1) && h1 < -25) fails.push(`en chute (${Math.round(h1)}% en 1 h)`);

  // --- éliminatoire : structure typique d'un rug / d'un volume truqué
  if (!pump && liq != null && m.mcap > 0 && liq / m.mcap < 0.04) fails.push(`liquidité ridicule vs market cap (${((liq / m.mcap) * 100).toFixed(1)}%)`);
  const trades = b5 + s5;
  if (trades >= 10) {
    const avg = vol5 / trades;
    if (avg < 6) fails.push(`micro-transactions (~$${avg.toFixed(1)} en moyenne) : volume artificiel`);
  }
  if (!pump && liq > 0 && vol5 / liq > 12) fails.push(`volume 5 min = ${(vol5 / liq).toFixed(0)}× la liquidité : wash trading probable`);
  if (bH1 != null && sH1 != null && bH1 + sH1 >= 40 && sH1 > bH1 * 1.5) fails.push(`vendeurs dominants sur 1 h (${sH1}V/${bH1}A)`);

  // --- ajustement : le volume accélère-t-il ou s'essouffle-t-il ?
  if (volH1 > 0 && vol5 > 0) {
    const slots = Math.max(1, Math.min(12, (m.ageMin || 60) / 5)); // nb de tranches de 5 min vécues (max 12 sur 1 h)
    const acc = vol5 / (volH1 / slots);
    if (acc >= 1.5) { adjust += 4; reasons.push(`volume en accélération ×${acc.toFixed(1)}`); }
    else if (acc >= 1.1) { adjust += 2; reasons.push(`volume soutenu ×${acc.toFixed(1)}`); }
    else if (acc < 0.5) { adjust -= 6; reasons.push(`volume qui s'essouffle ×${acc.toFixed(1)}`); }
    else if (acc < 0.8) { adjust -= 3; reasons.push(`volume en baisse ×${acc.toFixed(1)}`); }
  }
  if (bH1 != null && sH1 != null && sH1 > 0 && bH1 + sH1 >= 40 && bH1 / sH1 >= 1.2) { adjust += 2; reasons.push(`acheteurs dominants sur 1 h`); }

  return { fails, reasons, adjust: clamp(adjust, -10, 8) };
}
