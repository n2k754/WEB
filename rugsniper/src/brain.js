// « Cerveau » du bot : il apprend de ses propres trades et s'adapte au marché au lieu d'appliquer des règles figées.
//  - performance par blockchain (poids de capital, pause temporaire des chaînes qui perdent) ;
//  - qualité par source de découverte (profil, boost, nouveau pool…) ;
//  - régime de marché (largeur : part des tokens en hausse sur 5 min) → seuil d'achat et mises ;
//  - série de gains/pertes → mises prudentes après des pertes, légèrement plus confiantes après des gains ;
//  - diversification : plafond de positions par chaîne, pas de clone du même symbole.
// Tout est pur et testable ; l'état vient des trades fermés (plus récent en premier) et du radar.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const tradePct = x => (x.solIn ? (x.solOut / x.solIn - 1) * 100 : 0);

const WINDOW = 30; // derniers trades pris en compte
const PAUSE_MS = 45 * 60000;

export function groupStats(trades, keyOf, windowN = WINDOW) {
  const out = {};
  for (const x of trades.slice(0, windowN)) {
    const k = keyOf(x);
    if (!k) continue;
    const o = (out[k] ||= { n: 0, wins: 0, sum: 0, lastAt: 0 });
    o.n++; o.sum += tradePct(x); if (x.pnlSol > 0) o.wins++;
    o.lastAt = Math.max(o.lastAt, x.closedAt || 0);
  }
  for (const o of Object.values(out)) { o.avg = o.sum / o.n; o.winRate = o.wins / o.n; }
  return out;
}
export const chainStats = trades => groupStats(trades, x => x.chain || 'solana');
export const srcStats = trades => groupStats(trades, x => x.src);

/** Poids de capital d'une chaîne : 1 tant qu'on manque de recul (< 4 trades), puis selon le gain moyen. */
export const chainWeight = st => (!st || st.n < 4 ? 1 : clamp(1 + st.avg / 60, 0.4, 1.6));
/** Pause temporaire : chaîne nettement perdante (≥ 6 trades, −25 % en moyenne) dont le dernier trade date de moins de 45 min. */
export const chainPaused = (st, now = Date.now()) => !!st && st.n >= 6 && st.avg < -25 && now - st.lastAt < PAUSE_MS;
/** Bonus/malus de score selon la qualité de la source de découverte (≥ 5 trades). */
export const srcBonus = st => (!st || st.n < 5 ? 0 : clamp(st.avg / 10, -6, 6));

export function streakAdjust(trades) {
  let wins = 0, losses = 0;
  for (const x of trades) {
    if (x.pnlSol > 0) { if (losses) break; wins++; } else { if (wins) break; losses++; }
  }
  if (losses >= 5) return { wins, losses, sizeMult: 0.4, scoreDelta: 5, note: `${losses} pertes d'affilée : mises ×0.4, seuil +5` };
  if (losses >= 3) return { wins, losses, sizeMult: 0.6, scoreDelta: 2, note: `${losses} pertes d'affilée : mises ×0.6, seuil +2` };
  if (wins >= 3) return { wins, losses, sizeMult: 1.15, scoreDelta: 0, note: `${wins} gains d'affilée : mises ×1.15` };
  return { wins, losses, sizeMult: 1, scoreDelta: 0, note: null };
}

/** Régime de marché d'après la largeur du radar (part des tokens analysés qui montent sur 5 min). */
export function marketRegime(radar) {
  const v = radar.map(r => r.pair?.priceChange?.m5).filter(Number.isFinite);
  if (v.length < 15) return { name: 'neutre', breadth: null, scoreDelta: 0, sizeMult: 1, n: v.length };
  const breadth = v.filter(x => x > 0).length / v.length;
  if (breadth < 0.35) return { name: 'froid', breadth, scoreDelta: 8, sizeMult: 0.7, n: v.length };
  if (breadth > 0.62) return { name: 'chaud', breadth, scoreDelta: -3, sizeMult: 1.1, n: v.length };
  return { name: 'neutre', breadth, scoreDelta: 0, sizeMult: 1, n: v.length };
}

// ------------------------------------------------------------------ mémoire des profils gagnants / perdants
/** Étiquettes du « profil » d'un token à l'entrée (âge, taille, élan) : le bot apprend lesquelles perdent. */
export function featOf(pair, m) {
  const age = m.ageMin <= 3 ? 'âge <3 min' : m.ageMin <= 10 ? 'âge 3-10 min' : m.ageMin <= 30 ? 'âge 10-30 min' : 'âge 30 min+';
  const mc = m.mcap < 15_000 ? 'mcap <15k' : m.mcap < 50_000 ? 'mcap 15-50k' : m.mcap < 150_000 ? 'mcap 50-150k' : 'mcap 150k+';
  const c = pair.priceChange?.m5 ?? 0;
  const ch = c < 0 ? '5 min <0%' : c < 15 ? '5 min 0-15%' : c < 40 ? '5 min 15-40%' : '5 min 40%+';
  return [age, mc, ch];
}

export function featureStats(trades, windowN = 60) {
  const out = {};
  for (const x of trades.slice(0, windowN)) {
    for (const f of x.feat || []) {
      const o = (out[f] ||= { n: 0, sum: 0 });
      o.n++; o.sum += tradePct(x);
    }
  }
  for (const o of Object.values(out)) o.avg = o.sum / o.n;
  return out;
}

/** Points de score selon l'historique de profils similaires (≥ 5 trades) : on punit plus vite qu'on ne récompense. */
export function featureAdjust(feat, stats) {
  let adj = 0;
  const notes = [];
  for (const f of feat || []) {
    const st = stats?.[f];
    if (!st || st.n < 5) continue;
    const a = clamp(st.avg / 8, -5, 3);
    adj += a;
    if (Math.abs(a) >= 1.5) notes.push(`profil « ${f} » ${a > 0 ? '+' : ''}${a.toFixed(1)} pts (${st.n} trades, ${st.avg >= 0 ? '+' : ''}${st.avg.toFixed(0)}%)`);
  }
  return { adj: clamp(adj, -8, 4), notes };
}

export function brainContext({ trades, radar, minScore, now = Date.now() }) {
  return { now, minScore, regime: marketRegime(radar), streak: streakAdjust(trades), chains: chainStats(trades), srcs: srcStats(trades), feats: featureStats(trades) };
}

/**
 * Décision pour un candidat. `live` = état courant des positions : { chainCounts, openSyms, maxPerChain }.
 * Retourne { skip, pass, score, minScore, sizeMult, notes }.
 */
export function decide({ pair, m, src, feat }, ctx, live = {}) {
  const chain = pair.chainId || 'solana';
  const sym = String(pair.baseToken?.symbol || '').toLowerCase();
  const notes = [];
  const st = ctx.chains[chain];

  if (chainPaused(st, ctx.now)) return { skip: `chaîne ${chain} en pause (${st.avg.toFixed(0)}% de moyenne sur ${st.n} trades)`, notes };
  if (sym && live.openSyms?.has(`${chain}:${sym}`)) return { skip: `clone de ${pair.baseToken.symbol} déjà en position`, notes };
  if (live.maxPerChain && (live.chainCounts?.[chain] || 0) >= live.maxPerChain) return { skip: `plafond de ${live.maxPerChain} positions sur ${chain} (diversification)`, notes };

  let sizeMult = ctx.regime.sizeMult * ctx.streak.sizeMult;
  // Plus il y a de positions ouvertes, plus le bot est exigeant : il garde de la place pour les meilleures occasions.
  const crowd = Math.max(0, (live.openCount || 0) - 2) * 3;
  const minScore = ctx.minScore + ctx.regime.scoreDelta + ctx.streak.scoreDelta + crowd;
  if (crowd) notes.push(`${live.openCount} positions ouvertes : seuil +${crowd}`);
  if (ctx.regime.name !== 'neutre') notes.push(`marché ${ctx.regime.name} (${Math.round(ctx.regime.breadth * 100)}% en hausse)`);
  if (ctx.streak.note) notes.push(ctx.streak.note);

  const cw = chainWeight(st);
  sizeMult *= cw;
  if (cw !== 1) notes.push(`${chain} ×${cw.toFixed(2)} (${st.n} trades, ${st.avg >= 0 ? '+' : ''}${st.avg.toFixed(0)}%)`);

  const sb = srcBonus(ctx.srcs[src]);
  if (sb) notes.push(`source ${src} ${sb > 0 ? '+' : ''}${sb.toFixed(1)} pts`);
  const fa = featureAdjust(feat, ctx.feats);
  notes.push(...fa.notes);
  const score = m.score + sb + fa.adj;
  return { skip: null, pass: score >= minScore, score, minScore, sizeMult: clamp(sizeMult, 0.25, 1.8), notes };
}
