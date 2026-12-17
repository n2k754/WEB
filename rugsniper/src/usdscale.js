// Seuils en dollars indexés sur le prix du SOL.
// Les memecoins Solana se négocient en SOL : quand le SOL baisse, un même lancement pump.fun « vaut » moins de dollars
// (market cap de départ ≈ 28 SOL). Des seuils fixes en $ deviendraient alors bien plus durs (SOL à 58 $ : ×2,6).
// On les ramène donc au prix du SOL, avec 150 $ comme référence (valeur pour laquelle les réglages ont été calibrés).
export const USD_KEYS = ['mcapMin', 'mcapMax', 'liqMin', 'vol5mMin', 'trendMcapMin', 'trendMcapMax', 'trendLiqMin', 'trendVol5mMin'];
export const USD_REF_SOL = 150;

/** Facteur appliqué aux seuils en $ (1 = inchangé). Borné entre 0,25 et 2. */
export function usdFactor(s, solUsd) {
  if (s?.scaleUsdBySol === false || !(solUsd > 0)) return 1;
  const ref = Number(s?.usdRefSol) > 0 ? Number(s.usdRefSol) : USD_REF_SOL;
  return Math.min(2, Math.max(0.25, solUsd / ref));
}

/** Vue des réglages avec les seuils en $ multipliés par f (les autres réglages et les écritures passent tels quels). */
export function scaledView(s, f) {
  if (!(f > 0) || f === 1) return s;
  return new Proxy(s, {
    get(t, k) {
      const v = t[k];
      return USD_KEYS.includes(k) && v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) * f : v;
    },
  });
}
