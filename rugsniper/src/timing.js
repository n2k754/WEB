// Timing d'entrée : le bot garde un historique de prix de chaque token surveillé et n'achète que quand la
// dynamique est confirmée — ni sur un pic isolé, ni sur un token qui retombe, ni sur une liquidité qui fond.
export const MAX_SAMPLES = 15;

export function recordSample(w, pair, now = Date.now()) {
  const p = parseFloat(pair.priceUsd ?? pair.priceNative);
  if (!(p > 0)) return;
  const h = (w.hist ||= []);
  const last = h[h.length - 1];
  if (last && now - last.t < 1500) return; // le même cycle de cache ne compte pas deux fois
  h.push({ t: now, p, liq: pair.liquidity?.usd ?? null });
  if (h.length > MAX_SAMPLES) h.shift();
}

/**
 * @returns {{ action: 'buy'|'wait'|'skip', adjust: number, note?: string, reason?: string }}
 *  wait = on revérifie très vite (confirmation / attente d'un repli) ; skip = pas maintenant (retombée, chute, liquidité qui fond).
 */
export function timingDecision(hist, { s, pump = false }, now = Date.now()) {
  const need = Number(s.confirmScans ?? 2);
  if (!need) return { action: 'buy', adjust: 0 };
  const h = hist || [];
  if (h.length < need) return { action: 'wait', adjust: 0, reason: `confirmation ${h.length}/${need}` };
  const last = h[h.length - 1];
  // pump.fun : prix trade par trade, la confirmation peut être plus courte (sniping)
  if (last.t - h[Math.max(0, h.length - need)].t < (pump ? 1200 : 2500) && h.length < need + 1) return { action: 'wait', adjust: 0, reason: 'confirmation en cours' };

  const recent = h.filter(x => now - x.t <= 60_000);
  const win = recent.length >= 2 ? recent : h.slice(-2);
  const first = win[0];
  const lows = Math.min(...win.map(x => x.p));
  const peak = Math.max(...h.slice(-8).map(x => x.p));
  const fromPeak = 1 - last.p / peak;
  const gain = last.p / lows - 1;
  const slope = last.p / first.p - 1;

  if (!pump) {
    const ref = h.slice(-6).find(x => x.liq != null);
    if (ref && last.liq != null && last.liq < ref.liq * 0.88) return { action: 'skip', adjust: 0, reason: `liquidité qui fond (${Math.round((last.liq / ref.liq - 1) * 100)}%)` };
  }
  if (fromPeak > 0.10) return { action: 'skip', adjust: 0, reason: `retombe de ${(fromPeak * 100).toFixed(0)}% depuis son pic` };
  if (gain > 0.25 && fromPeak < 0.03) return { action: 'wait', adjust: 0, reason: `bond de +${(gain * 100).toFixed(0)}% : j'attends un repli` };
  if (slope < -0.03) return { action: 'skip', adjust: 0, reason: `prix en baisse (${(slope * 100).toFixed(1)}%)` };
  if (fromPeak >= 0.03 && last.p > h[0].p) return { action: 'buy', adjust: 4, note: `entrée sur repli de ${(fromPeak * 100).toFixed(0)}%` };
  if (slope > 0.005) return { action: 'buy', adjust: 2, note: 'dynamique haussière confirmée' };
  return { action: 'buy', adjust: 0 };
}
