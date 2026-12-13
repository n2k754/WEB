// « Time Machine » : avant de risquer un dollar, rejoue le reste de la séance 10 000 fois à partir des propres
// bougies de l'action (même heure de la journée, 60 derniers jours), puis rejoue la même règle sur chaque séance passée.
// Porté du skill trader-timemachine (Jake Schincariol, MIT). Le tirage aléatoire diffère de Python
// (les pourcentages bougent de quelques dixièmes), le rejeu historique donne exactement les mêmes chiffres.
import { SESSION_BARS } from './market.js';

export const COIN_FLIP = 0.05;
export const STRONG = 0.15;
export const MIN_SESSIONS = 20;

/** Générateur pseudo-aléatoire reproductible (même graine, mêmes chiffres). */
export function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const r2 = x => Math.round(x * 100) / 100;
/** Arrondi d'un stop au centime, en s'éloignant de l'entrée (vers le bas pour un achat). */
export const centsAway = x => Math.floor(Math.round(x * 100 * 1e4) / 1e4) / 100;

/** pool[i] = la bougie i de chaque séance passée, en rapport à la clôture de la bougie i−1. */
export function buildPool(sessions) {
  const pool = Array.from({ length: SESSION_BARS }, () => []);
  for (const [, D] of sessions) for (let i = 1; i < SESSION_BARS; i++) { const pc = D[i - 1].c; pool[i].push([D[i].o / pc, D[i].h / pc, D[i].l / pc, D[i].c / pc]); }
  return pool;
}

/**
 * Rejoue les bougies k+1..last `replays` fois (achat seulement). Stop et objectif dans la même bougie : on compte la perte.
 * @returns { p_target, p_stop, p_neither, p_green, avg_R, r_at_target, median_close }
 */
export function simulate(pool, { entry, stop, target, k, last, replays = 10000, seed = 19, window = 2 }) {
  const risk = entry - stop;
  const rT = Math.round(((target - entry) / risk) * 1e4) / 1e4;
  const rand = rng32(seed);
  const slot = i => (window === 0 ? i : Math.min(SESSION_BARS - 1, Math.max(1, i + Math.floor(rand() * (2 * window + 1)) - window)));
  let nT = 0, nS = 0, green = 0, sumR = 0;
  const closes = new Float64Array(replays);
  for (let n = 0; n < replays; n++) {
    let p = entry, out = 0; // 0 = aucun, 1 = objectif, -1 = stop
    for (let i = k + 1; i <= last; i++) {
      const arr = pool[slot(i)];
      const [, h, l, c] = arr[Math.floor(rand() * arr.length)];
      if (!out) { if (p * l <= stop) out = -1; else if (p * h >= target) out = 1; }
      p *= c;
    }
    closes[n] = p;
    if (out === 1) { nT++; green++; sumR += rT; } else if (out === -1) { nS++; sumR -= 1; } else { if (p > entry) green++; sumR += (p - entry) / risk; }
  }
  closes.sort();
  const f = x => Math.round((x / replays) * 1e4) / 1e4;
  return { replays, seed, window, bars_left: last - k, p_target: f(nT), p_stop: f(nS), p_neither: f(replays - nT - nS), p_green: f(green), avg_R: Math.round((sumR / replays) * 1000) / 1000, r_at_target: rT, median_close: r2(closes[Math.min(replays - 1, Math.floor(replays / 2))]) };
}

/** La règle de cassure d'ouverture rejouée sur chaque séance passée (entrée, puis stop d'abord, puis objectif). */
export function historyReplay(sessions, rule, last) {
  const n = rule.or_minutes / 5;
  const trades = [];
  for (const [d, D] of sessions) {
    let oh = -Infinity, ol = Infinity;
    for (let i = 0; i < n; i++) { oh = Math.max(oh, D[i].h); ol = Math.min(ol, D[i].l); }
    let kk = -1;
    for (let i = n; i <= last; i++) if (D[i].c > oh) { kk = i; break; }
    if (kk < 0) continue;
    const e = r2(D[kk].c);
    const s = rule.stop_rule === 'or_mid' ? centsAway((oh + ol) / 2) : rule.stop_rule === 'or_low' ? centsAway(ol) : centsAway(e * (1 - rule.stop_pct / 100));
    const risk = e - s;
    if (risk <= 0) continue;
    const t = r2(e + rule.target_r * risk);
    let oc = null;
    for (let i = kk + 1; i <= last; i++) { if (D[i].l <= s) { oc = 'stop'; break; } if (D[i].h >= t) { oc = 'target'; break; } }
    const R = oc === 'target' ? (t - e) / risk : oc === 'stop' ? -1 : (D[last].c - e) / risk;
    trades.push({ date: d, bar: kk, entry: e, stop: s, target: t, outcome: oc || 'close', R: r2(R) });
  }
  const cnt = o => trades.filter(x => x.outcome === o).length;
  return { sessions: sessions.length, triggered: trades.length, target: cnt('target'), stop: cnt('stop'), close: cnt('close'), green: trades.filter(x => x.R > 0).length, avg_R: trades.length ? Math.round((trades.reduce((a, x) => a + x.R, 0) / trades.length) * 1000) / 1000 : null, rule, trades };
}

/** Écart entre la part « objectif d'abord » et le point mort à ce R (null si rien n'a touché un côté). */
export function lean(mc) {
  const { p_target: pt, p_stop: ps } = mc;
  if (pt + ps <= 0) return null;
  const share = pt / (pt + ps), even = 1 / (1 + (mc.r_at_target || 1));
  return { gap: share - even, share, even };
}

export function verdict(mc) {
  const lv = lean(mc);
  if (!lv) return 'Aucun rejeu n’a touché l’objectif ni le stop : le prix de fin de séance décide de tout.';
  const g = Math.abs(lv.gap);
  const head = g < COIN_FLIP ? 'Proche du pile ou face' : g < STRONG ? (lv.gap > 0 ? 'Penche vers l’objectif' : 'Penche vers le stop') : lv.gap > 0 ? 'Nettement vers l’objectif' : 'Nettement vers le stop';
  return `${head} : objectif d’abord ${(mc.p_target * 100).toFixed(1)} % contre stop d’abord ${(mc.p_stop * 100).toFixed(1)} %`;
}

/** Le Time Machine complet pour un plan d'achat. */
export function timeMachine({ sessions, entry, stop, target, k, last, orMinutes = 15, stopRule = 'or_mid', replays = 10000, seed = 19, window = 2 }) {
  if (sessions.length < MIN_SESSIONS) return { ok: false, why: `seulement ${sessions.length} séances complètes (il en faut ${MIN_SESSIONS})` };
  const mc = simulate(buildPool(sessions), { entry, stop, target, k, last, replays, seed, window });
  const rule = { setup: 'orb', or_minutes: orMinutes, stop_rule: stopRule, target_r: Math.round(((target - entry) / (entry - stop)) * 100) / 100, stop_pct: (100 * (entry - stop)) / entry };
  const history = historyReplay(sessions, rule, last);
  return { ok: true, mc, history, lean: lean(mc), verdict: verdict(mc), pool: sessions.length };
}
