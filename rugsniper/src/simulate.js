// « Time Machine » (inspiré du skill « trader-timemachine ») : à partir des vrais trades du bot, on rejoue des
// milliers de séquences futures en tirant au hasard dans ses résultats passés. Ce n'est PAS une prédiction :
// ça montre l'éventail des issues possibles si le bot continue à se comporter comme jusqu'ici.
function rng(seed) { // mulberry32 : reproductible pour les tests
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))];

/**
 * @param trades trades fermés (les plus récents d'abord) avec solIn / pnlSol
 * @param opts { equity, runs = 10000, horizon = 50, seed, minTrades = 10 }
 */
export function timeMachine(trades, { equity, runs = 10000, horizon = 50, seed = 1, minTrades = 10 } = {}) {
  const rows = trades.filter(x => x.solIn > 0 && Number.isFinite(x.pnlSol)).slice(0, 100);
  if (rows.length < minTrades || !(equity > 0)) return { ok: false, n: rows.length, need: minTrades };
  const rets = rows.map(x => x.pnlSol / x.solIn); // rendement par trade, en part de la mise
  const stakes = rows.map(x => x.solIn).sort((a, b) => a - b);
  const frac = Math.min(0.5, stakes[Math.floor(stakes.length / 2)] / equity); // part de capital engagée par trade (médiane)
  const rand = rng(seed);
  const finals = new Array(runs);
  let profit = 0, dd30 = 0, ruin = 0;
  for (let r = 0; r < runs; r++) {
    let e = equity, peak = equity, maxDd = 0;
    for (let k = 0; k < horizon; k++) {
      e += e * frac * rets[(rand() * rets.length) | 0];
      if (e > peak) peak = e;
      const dd = 1 - e / peak;
      if (dd > maxDd) maxDd = dd;
    }
    finals[r] = e;
    if (e > equity) profit++;
    if (maxDd >= 0.3) dd30++;
    if (e < equity * 0.5) ruin++;
  }
  finals.sort((a, b) => a - b);
  const wins = rets.filter(x => x > 0).length;
  const avg = rets.reduce((a, b) => a + b, 0) / rets.length;
  return {
    ok: true, n: rows.length, runs, horizon, frac, winRate: wins / rets.length, avgRet: avg,
    p5: pct(finals, 0.05), median: pct(finals, 0.5), p95: pct(finals, 0.95),
    probProfit: profit / runs, probDrawdown30: dd30 / runs, probHalved: ruin / runs,
  };
}
