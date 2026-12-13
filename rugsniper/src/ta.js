// Analyse technique « façon TradingView » sur bougies 1 minute (GeckoTerminal) : moyennes mobiles, VWAP, RSI, MACD, volume.
// Comme la « note technique » de TradingView, chaque indicateur vote (+1 achat, 0 neutre, −1 vente) et la note est la moyenne.
// En plus, des VETOS protègent des erreurs classiques : acheter un dump en cours, un pic trop étendu ou un RSI extrême.
// Module pur (aucun accès réseau) : testable et partagé mobile / PC.

/** Réponse OHLCV GeckoTerminal → bougies triées de la plus ancienne à la plus récente. */
export function parseOhlcv(json) {
  const list = json?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  return list
    .map(([t, o, h, l, c, v]) => ({ t: t * 1000, o: +o, h: +h, l: +l, c: +c, v: +v || 0 }))
    .filter(k => k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && Number.isFinite(k.t))
    .sort((a, b) => a.t - b.t);
}

export function ema(values, n) {
  if (!values.length) return [];
  const k = 2 / (n + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) out.push(values[i] * k + out[i - 1] * (1 - k));
  return out;
}

/** RSI de Wilder ; null s'il n'y a pas assez de bougies. */
export function rsi(closes, n = 14) {
  if (closes.length < n + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) gain += d; else loss -= d; }
  gain /= n; loss /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(0, d)) / n;
    loss = (loss * (n - 1) + Math.max(0, -d)) / n;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

export function vwap(candles) {
  let pv = 0, v = 0;
  for (const k of candles) { const tp = (k.h + k.l + k.c) / 3; pv += tp * k.v; v += k.v; }
  return v > 0 ? pv / v : null;
}

export function macd(closes, fast = 12, slow = 26, sig = 9) {
  if (closes.length < slow) return null;
  const f = ema(closes, fast), s = ema(closes, slow);
  const line = closes.map((_, i) => f[i] - s[i]);
  const signal = ema(line, sig);
  const hist = line.map((x, i) => x - signal[i]);
  return { line: line.at(-1), signal: signal.at(-1), hist: hist.at(-1), prevHist: hist.at(-2) };
}

const pct = (a, b) => (a / b - 1) * 100;
const LABELS = [[0.5, 'Achat fort'], [0.1, 'Achat'], [-0.1, 'Neutre'], [-0.5, 'Vente'], [-Infinity, 'Vente forte']];
export const ratingLabel = r => LABELS.find(([min]) => r >= min)[1];

/**
 * Note technique d'un token.
 * @param candles bougies 1 min (ancienne → récente)
 * @param opts { now, priceUsd } : priceUsd = prix DexScreener du moment, pour vérifier la cohérence des données.
 * @returns {{ ok, why?, n, rating, label, adjust, veto, votes: [{name, vote, text}], stats }}
 *   ok=false : pas assez de données fiables → le bot n'utilise pas la note (il garde ses autres contrôles).
 */
export function technicalRating(candles, { now = Date.now(), priceUsd = null } = {}) {
  const n = candles.length;
  const base = { ok: false, n, rating: 0, label: 'Neutre', adjust: 0, veto: null, votes: [], stats: {} };
  if (n < 5) return { ...base, why: `pas assez d'historique (${n} bougie${n > 1 ? 's' : ''})` };
  const last = candles[n - 1];
  if (now - last.t > 4 * 60_000) return { ...base, why: `données périmées (dernière bougie il y a ${Math.round((now - last.t) / 60000)} min)` };
  if (priceUsd > 0 && Math.abs(pct(priceUsd, last.c)) > 25) return { ...base, why: `données incohérentes (bougie ${pct(last.c, priceUsd).toFixed(0)}% vs prix DexScreener)` };

  const closes = candles.map(k => k.c);
  const price = priceUsd > 0 ? priceUsd : last.c;
  const [fastN, slowN] = n >= 21 ? [9, 21] : [3, 8];
  const ef = ema(closes, fastN), es = ema(closes, slowN);
  const vw = vwap(candles);
  const r = rsi(closes, Math.min(14, n - 1));
  const rPrev = rsi(closes.slice(0, -1), Math.min(14, n - 2));
  const md = n >= 12 ? macd(closes, Math.min(12, Math.floor(n / 2)), Math.min(26, n - 1), Math.min(9, Math.floor(n / 3))) : null;
  const recent = candles.slice(-3), before = candles.slice(-13, -3);
  const volNow = recent.reduce((a, k) => a + k.v, 0) / recent.length;
  const volBefore = before.length ? before.reduce((a, k) => a + k.v, 0) / before.length : 0;
  const volX = volBefore > 0 ? volNow / volBefore : null;
  const greenRecent = recent.filter(k => k.c >= k.o).length;
  const hiWin = Math.max(...candles.slice(-10).map(k => k.h));
  const fromHigh = pct(price, hiWin);
  const vwDist = vw ? pct(price, vw) : null;
  const lastBody = pct(last.c, last.o);

  const votes = [];
  const vote = (name, v, text) => votes.push({ name, vote: v, text });
  // --- Moyennes mobiles (tendance)
  vote(`EMA${fastN}`, price > ef.at(-1) ? 1 : -1, `prix ${price > ef.at(-1) ? 'au-dessus' : 'en dessous'} de l'EMA${fastN}`);
  vote(`EMA${fastN}/${slowN}`, ef.at(-1) > es.at(-1) ? 1 : -1, `EMA${fastN} ${ef.at(-1) > es.at(-1) ? '>' : '<'} EMA${slowN}`);
  if (vwDist != null) vote('VWAP', vwDist > 0 ? 1 : -1, `prix ${vwDist >= 0 ? '+' : ''}${vwDist.toFixed(1)}% vs VWAP`);
  // --- Oscillateurs (élan)
  if (r != null) {
    const rising = rPrev != null && r >= rPrev;
    const v = r > 85 ? -1 : r >= 50 && rising ? 1 : r < 40 ? -1 : 0;
    vote('RSI', v, `RSI ${r.toFixed(0)}${rising ? ' ↑' : ' ↓'}`);
  }
  if (md) vote('MACD', md.hist > 0 && md.hist >= (md.prevHist ?? -Infinity) ? 1 : md.hist < 0 && md.hist < (md.prevHist ?? Infinity) ? -1 : 0, `MACD ${md.hist > 0 ? 'positif' : 'négatif'}${md.hist >= (md.prevHist ?? 0) ? ' ↑' : ' ↓'}`);
  // --- Volume : qui pousse, acheteurs ou vendeurs ?
  if (volX != null) vote('Volume', volX >= 1.3 ? (greenRecent >= 2 ? 1 : -1) : volX < 0.5 ? -1 : 0, `volume ×${volX.toFixed(1)} (${greenRecent}/3 bougies vertes)`);

  const rating = votes.reduce((a, x) => a + x.vote, 0) / votes.length;

  // --- Vetos : erreurs qu'un trader discipliné ne fait jamais
  let veto = null;
  if (lastBody < -15) veto = `dump en cours (bougie ${lastBody.toFixed(0)}%)`;
  else if (fromHigh < -30) veto = `chute de ${fromHigh.toFixed(0)}% depuis le plus haut de 10 min`;
  else if (r != null && r > 92) veto = `RSI ${r.toFixed(0)} : suracheté extrême`;
  else if (vwDist != null && vwDist > 60 && n >= 8) veto = `+${vwDist.toFixed(0)}% au-dessus du VWAP : achat sur un pic`;
  // Essoufflement : prix étiré mais plus personne n'achète → sommet probable.
  else if (r != null && r >= 85 && volX != null && volX < 0.8) veto = `essoufflement : RSI ${r.toFixed(0)} avec un volume en baisse (×${volX.toFixed(1)})`;
  else if (vwDist != null && vwDist > 35 && volX != null && volX < 0.8) veto = `étiré de +${vwDist.toFixed(0)}% au-dessus du VWAP sans volume (×${volX.toFixed(1)})`;
  else if (recent.every(k => k.c < k.o) && pct(last.c, recent[0].o) < -12) veto = `3 bougies rouges (${pct(last.c, recent[0].o).toFixed(0)}%)`;

  return {
    ok: true, n, rating: Math.round(rating * 100) / 100, label: ratingLabel(rating), veto,
    adjust: veto ? 0 : Math.round(rating * 8),
    votes,
    stats: { rsi: r == null ? null : Math.round(r), vwapDist: vwDist == null ? null : Math.round(vwDist * 10) / 10, volX: volX == null ? null : Math.round(volX * 10) / 10, fromHigh: Math.round(fromHigh * 10) / 10, emaFast: fastN, emaSlow: slowN },
  };
}

/** Résumé court pour le journal : « Achat (RSI 61 ↑ · +4.2% vs VWAP · volume ×1.8) ». */
export function taSummary(ta) {
  if (!ta?.ok) return ta?.why || 'analyse technique indisponible';
  const s = ta.stats;
  const bits = [s.rsi != null ? `RSI ${s.rsi}` : null, s.vwapDist != null ? `${s.vwapDist >= 0 ? '+' : ''}${s.vwapDist}% vs VWAP` : null, s.volX != null ? `vol ×${s.volX}` : null].filter(Boolean);
  return `${ta.label} ${ta.rating >= 0 ? '+' : ''}${ta.rating.toFixed(2)} (${bits.join(' · ')})${ta.veto ? ` — veto : ${ta.veto}` : ''}`;
}
