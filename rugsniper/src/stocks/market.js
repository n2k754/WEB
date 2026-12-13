// Actions US : heure de New York, calendrier NYSE et bougies 5 minutes.
// Repris du pack « Day Trader » de Jake Schincariol (MIT), réécrit en JavaScript pour le bot.
export const OPEN_MIN = 9 * 60 + 30;
export const CLOSE_MIN = 16 * 60;
export const EARLY_MIN = 13 * 60;
export const SESSION_BARS = 78;      // 9:30 → 16:00 en bougies de 5 min
export const INTERVAL = 300;         // secondes

// Source : nyse.com/markets/hours-calendars (même liste que le skill trader-alerts)
export const NYSE_HOLIDAYS = {
  '2026-01-01': 'Jour de l’an', '2026-01-19': 'Martin Luther King Jr.', '2026-02-16': 'Presidents’ Day', '2026-04-03': 'Vendredi saint',
  '2026-05-25': 'Memorial Day', '2026-06-19': 'Juneteenth', '2026-07-03': 'Fête nationale (observée)', '2026-09-07': 'Labor Day',
  '2026-11-26': 'Thanksgiving', '2026-12-25': 'Noël',
  '2027-01-01': 'Jour de l’an', '2027-01-18': 'Martin Luther King Jr.', '2027-02-15': 'Presidents’ Day', '2027-03-26': 'Vendredi saint',
  '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observé)', '2027-07-05': 'Fête nationale (observée)', '2027-09-06': 'Labor Day',
  '2027-11-25': 'Thanksgiving', '2027-12-24': 'Noël (observé)',
};
export const NYSE_EARLY_CLOSE = { '2026-11-27': 'lendemain de Thanksgiving', '2026-12-24': 'veille de Noël', '2027-11-26': 'lendemain de Thanksgiving' };

const nthSunday = (y, m, n) => { const first = Date.UTC(y, m - 1, 1); const dow = new Date(first).getUTCDay(); return first + (((7 - dow) % 7) + 7 * (n - 1)) * 864e5; };

/** Décalage de New York par rapport à UTC (heures) : −4 en heure d'été, −5 sinon (règle US depuis 2007). */
export function easternOffset(ms) {
  const y = new Date(ms).getUTCFullYear();
  const start = nthSunday(y, 3, 2) + 7 * 3600e3;   // 2:00 EST
  const end = nthSunday(y, 11, 1) + 6 * 3600e3;    // 2:00 EDT
  return ms >= start && ms < end ? -4 : -5;
}

/** Heure de New York : { date 'YYYY-MM-DD', min (minutes depuis minuit), dow (0 = dimanche) }. */
export function toEastern(ms) {
  const d = new Date(ms + easternOffset(ms) * 3600e3);
  return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}

/** 'YYYY-MM-DD' + minutes à New York → horodatage UTC (ms). */
export function easternToMs(date, min) {
  const naive = Date.parse(`${date}T00:00:00Z`) + min * 60e3;
  for (const off of [-4, -5]) { const ms = naive - off * 3600e3; if (easternOffset(ms) === off) return ms; }
  return naive + 5 * 3600e3;
}

export const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dowOf = iso => new Date(`${iso}T12:00:00Z`).getUTCDay();
export const isTradingDay = iso => dowOf(iso) !== 0 && dowOf(iso) !== 6 && !NYSE_HOLIDAYS[iso];
export const closeMinOf = iso => (NYSE_EARLY_CLOSE[iso] ? EARLY_MIN : CLOSE_MIN);
export const hhmm = min => `${String((min / 60) | 0).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const parseHHMM = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); return m ? +m[1] * 60 + +m[2] : null; };

/** État du marché à cet instant (heure de New York, week-ends, jours fériés, fermetures anticipées). */
export function marketStatus(ms) {
  const e = toEastern(ms);
  const weekend = e.dow === 0 || e.dow === 6;
  const hol = NYSE_HOLIDAYS[e.date];
  const closeMin = closeMinOf(e.date);
  const tradingDay = !weekend && !hol;
  const open = tradingDay && e.min >= OPEN_MIN && e.min < closeMin;
  const reason = weekend ? 'week-end' : hol ? `jour férié NYSE (${hol})` : open ? (NYSE_EARLY_CLOSE[e.date] ? 'séance courte (clôture 13:00)' : 'séance en cours')
    : e.min < OPEN_MIN ? 'avant l’ouverture' : 'après la clôture';
  let nextOpen = null;
  for (let i = tradingDay && e.min < OPEN_MIN ? 0 : 1; i < 15; i++) { const d = addDays(e.date, i); if (isTradingDay(d)) { nextOpen = d; break; } }
  return { date: e.date, min: e.min, time: hhmm(e.min), open, tradingDay, closeMin, reason, nextOpen, nextOpenMs: nextOpen ? easternToMs(nextOpen, OPEN_MIN) : null, calendarKnown: /^202[67]/.test(e.date) };
}

/** Une bougie au format commun : { t (ms), date, slot (0 = 9:30), o, h, l, c, v }. Null si hors séance. */
function bar(tMs, o, h, l, c, v) {
  if (![o, h, l, c].every(x => Number.isFinite(x) && x > 0)) return null;
  const e = toEastern(tMs);
  const mins = e.min - OPEN_MIN;
  if (mins < 0 || mins >= SESSION_BARS * 5) return null;
  return { t: tMs, date: e.date, slot: Math.floor(mins / 5), o, h, l, c, v: v || 0 };
}

/**
 * Réponse Yahoo « chart » → bougies terminées de la séance régulière, de la plus ancienne à la plus récente.
 * Comme le skill : on écarte les prix manquants, les bougies hors grille de 5 min, hors séance, et pas encore terminées.
 */
export function parseYahoo(json, nowMs = Date.now()) {
  const r = json?.chart?.result?.[0];
  if (!r) throw new Error(json?.chart?.error?.description || 'Yahoo : pas de données');
  let asOf = nowMs;
  const rmt = r.meta?.regularMarketTime;
  if (Number.isFinite(rmt) && rmt * 1000 < asOf) asOf = rmt * 1000;
  const q = r.indicators?.quote?.[0] || {};
  const out = new Map();
  (r.timestamp || []).forEach((ts, i) => {
    if (ts == null || ts % INTERVAL) return;
    const t = ts * 1000;
    if (t + INTERVAL * 1000 > asOf) return;
    const b = bar(t, q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], q.volume?.[i]);
    if (b) out.set(ts, b);
  });
  return { symbol: String(r.meta?.symbol || '').toUpperCase(), price: r.meta?.regularMarketPrice ?? null, bars: [...out.keys()].sort((a, b) => a - b).map(k => out.get(k)) };
}

/** Bougies Alpaca ({ t ISO, o, h, l, c, v }) → même format. */
export function parseAlpacaBars(list, nowMs = Date.now()) {
  const out = [];
  for (const x of list || []) {
    const t = Date.parse(x.t);
    if (!Number.isFinite(t) || (t / 1000) % INTERVAL || t + INTERVAL * 1000 > nowMs) continue;
    const b = bar(t, x.o, x.h, x.l, x.c, x.v);
    if (b) out.push(b);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** { date: tableau indexé par créneau (trous possibles) } */
export function splitSessions(bars) {
  const days = {};
  for (const b of bars) (days[b.date] ||= [])[b.slot] = b;
  return days;
}

/**
 * Séances complètes avant `before` (les 78 bougies), de la plus ancienne à la plus récente.
 * `fillGaps` : le flux gratuit d'Alpaca (IEX) saute parfois une bougie sans échange ; on la remplace
 * par le dernier prix, tant qu'il en manque peu (≤ 8).
 */
export function fullSessions(days, before, { fillGaps = false } = {}) {
  const full = [];
  for (const d of Object.keys(days).sort()) {
    if (d >= before) continue;
    const D = days[d];
    const have = D.filter(Boolean).length;
    if (have === SESSION_BARS) { full.push([d, D.slice(0, SESSION_BARS)]); continue; }
    if (!fillGaps || have < SESSION_BARS - 8 || !D[0]) continue;
    const F = [];
    for (let i = 0; i < SESSION_BARS; i++) { const p = F[i - 1]; F[i] = D[i] || { ...p, o: p.c, h: p.c, l: p.c, v: 0, slot: i }; }
    full.push([d, F]);
  }
  return full;
}
