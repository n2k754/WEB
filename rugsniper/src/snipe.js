// Sniping pump.fun : acheter dans les toutes premières minutes d'un token, et revendre AVANT le rug.
//
// L'entrée se décide sur le flux en direct (trade par trade), pas sur DexScreener : un token de 30 secondes
// n'a ni bougies ni historique, mais son flux montre déjà qui achète, combien, et ce que fait le créateur.
// Tout est compté en SOL : pas de seuils en dollars qui dérivent avec le prix du SOL.
//
// Les pièges typiques d'un rug sont refusés AVANT l'achat :
//  - le créateur garde une grosse part de l'offre (il peut tout vendre d'un coup) ;
//  - achats groupés dans les 2 premières secondes (« bundle » : le créateur s'achète lui-même via plusieurs wallets) ;
//  - un seul portefeuille fait l'essentiel des achats (il peut vider la réserve) ;
//  - les ventes suivent déjà les achats, ou plus personne n'achète.
// La sortie est rapide (cibles proches, stop serré, durée max courte) et les alarmes anti-rug du flux restent actives.

const SUPPLY = 1e9;   // offre totale d'un token pump.fun

/** Statistiques de sniping calculées depuis le flux en direct d'un token pump.fun. */
export function snipeStats(T, now = Date.now()) {
  const w60 = T.trades.filter(x => now - x.t < 60_000);
  const buys = w60.filter(x => x.b && x.who !== T.dev), sells = w60.filter(x => !x.b);   // l'achat du créateur n'est pas de l'intérêt réel
  const buySol = buys.reduce((a, x) => a + x.sol, 0), sellSol = sells.reduce((a, x) => a + x.sol, 0);
  const byWho = new Map();
  for (const x of buys) byWho.set(x.who, (byWho.get(x.who) || 0) + x.sol);
  const top = buySol > 0 ? Math.max(0, ...byWho.values()) / buySol : 0;
  const b20 = buys.filter(x => now - x.t < 20_000).reduce((a, x) => a + x.sol, 0);
  const b40 = buySol - b20;
  const s20 = sells.filter(x => now - x.t < 20_000).reduce((a, x) => a + x.sol, 0);
  const lastBuy = T.trades.filter(x => x.b && x.who !== T.dev).at(-1)?.t;
  // Bundle : portefeuilles (autres que le créateur) qui achètent dans les 2 s qui suivent la création
  const early = T.seenAtCreate ? T.trades.filter(x => x.b && x.t - T.created <= 2_000 && x.who && x.who !== T.dev) : [];
  return {
    ageSec: Math.round((now - T.created) / 1000),
    fromCreate: !!T.seenAtCreate,
    buyers60: byWho.size,
    buys60: buys.length,
    buySol60: round(buySol, 3),
    sellSol60: round(sellSol, 3),
    sellPct: buySol > 0 ? Math.round((sellSol / buySol) * 100) : sellSol > 0 ? 999 : 0,
    sellPct20: b20 > 0 ? Math.round((s20 / b20) * 100) : s20 > 0 ? 999 : 0,   // ventes des 20 dernières s vs achats (élan qui se retourne)
    topBuyerPct: Math.round(top * 100),
    accel: b40 > 0 ? round((b20 / 20) / (b40 / 40), 2) : b20 > 0 ? 3 : 0,     // rythme d'achat des 20 dernières s vs les 40 d'avant
    lastBuySec: lastBuy ? Math.round((now - lastBuy) / 1000) : 999,
    devPct: round(Math.max(0, (T.devTokens || 0) - (T.devSold || 0)) / SUPPLY * 100, 1),
    bundleWallets: new Set(early.map(x => x.who)).size,
    bundleSol: round(early.reduce((a, x) => a + x.sol, 0), 2),
  };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const n = (s, k, d) => (s[k] !== '' && s[k] != null && Number.isFinite(Number(s[k])) ? Number(s[k]) : d);

/** Le token est-il dans la fenêtre de sniping (flux en direct, sur la courbe, assez jeune) ? */
export const inSnipeWindow = (pair, s) => s.snipeOn !== false && pair?.dexId === 'pumpfun' && !!pair.live?.snipe
  && pair.live.snipe.ageSec <= n(s, 'snipeMaxAgeSec', 180);

/** Décision d'entrée en sniping : même format que marketCheck (pass, score, reasons, fails), kind 'snipe'. */
export function snipeCheck(pair, s) {
  const S = pair.live.snipe, L = pair.live;
  const reasons = [], fails = [];
  const need = (ok, label) => (ok ? reasons : fails).push(label);
  need(S.ageSec >= n(s, 'snipeMinAgeSec', 4), `âge ${S.ageSec} s`);
  need(S.buyers60 >= n(s, 'snipeMinBuyers', 8), `${S.buyers60} acheteurs/60 s`);
  need(S.buySol60 >= n(s, 'snipeMinBuySol', 1.5), `${S.buySol60} SOL achetés/60 s`);
  need(S.sellPct <= n(s, 'snipeMaxSellPct', 35), `ventes ${S.sellPct}% des achats`);
  need(S.topBuyerPct <= n(s, 'snipeMaxTopBuyerPct', 35), `plus gros acheteur ${S.topBuyerPct}% des achats`);
  need(S.devPct <= n(s, 'snipeMaxDevPct', 10), `créateur détient ${S.devPct}% de l'offre`);
  need(S.bundleWallets <= n(s, 'snipeMaxBundle', 3) && S.bundleSol <= n(s, 'snipeMaxBundleSol', 3), `${S.bundleWallets} achats groupés au lancement (${S.bundleSol} SOL)`);
  need((L.curvePct ?? 0) <= n(s, 'snipeMaxCurvePct', 50), `courbe ${L.curvePct}%`);
  need(S.lastBuySec <= 15, S.lastBuySec >= 999 ? 'aucun acheteur' : `dernier achat il y a ${S.lastBuySec} s`);

  const soc = L.social || {};
  serialCheck(soc, s, need);

  let score = 0;
  score += clamp(S.buyers60 * 1.5, 0, 25);                 // nombre d'acheteurs différents : intérêt réel
  score += clamp(S.buySol60 * 4, 0, 20);                    // argent qui entre
  score += clamp((S.accel - 1) * 15, 0, 15);               // ça accélère
  score += clamp((100 - S.sellPct) / 100 * 15, 0, 15);     // peu de ventes
  score += clamp((50 - S.topBuyerPct) / 2, 0, 15);         // achats bien répartis
  score += S.devPct <= 3 ? 10 : S.devPct <= 6 ? 6 : 2;     // le créateur garde peu de tokens
  score += socialPoints(soc, reasons, 15);                  // infos X et pump.fun
  score = Math.round(clamp(score, 0, 100));
  const min = n(s, 'snipeMinScore', 60);
  if (!fails.length && score < min) fails.push(`note sniping ${score} < ${min}`);
  if (!S.fromCreate) reasons.push('vu après sa création : bundle non vérifiable');
  return { pass: fails.length === 0, score, reasons, fails, ageMin: S.ageSec / 60, mcap: pair.marketCap || 0, liq: pair.liquidity?.usd || 0, ratio: S.sellPct > 0 ? 100 / S.sellPct : 99, kind: 'snipe' };
}

/** Créateur « en série » (plein de tokens lancés en 24 h, API pump.fun) : refus. Neutre si l'API ne répond pas. */
function serialCheck(soc, s, need) {
  const c = soc.creator;
  if (c?.state === 'ok' && c.coins24h != null) need(c.coins24h < n(s, 'snipeMaxCreatorCoins', 3), `créateur en série : ${c.coins24h} autres tokens lancés en 24 h`);
}

/** Points « réseaux » (max cap) : lien X, Telegram, site, posts X qui citent le token, créateur qui a déjà réussi. */
function socialPoints(soc, reasons, cap) {
  let p = 0;
  const m = soc.meta, X = soc.x, c = soc.creator;
  if (m?.state === 'ok') {
    const list = [m.twitter && 'X', m.telegram && 'Telegram', m.website && 'site'].filter(Boolean);
    p += (m.twitter ? 6 : 0) + (m.telegram ? 2 : 0) + (m.website ? 2 : 0);
    if (list.length) reasons.push(`pump.fun : ${list.join(' + ')}`);
  }
  if (X?.n5 != null && X.n5 > 0) {
    p += clamp(X.n5 * 1.5, 0, 10) * (X.prev5 > 0 && X.n5 < X.prev5 * 0.5 ? 0.3 : 1);   // buzz qui retombe : peu de points
    reasons.push(`X : ${X.n5} posts en 5 min (${X.prev5} avant)`);
  }
  if (c?.state === 'ok' && c.graduated > 0) { p += 4; reasons.push(`créateur : ${c.graduated} token(s) déjà sorti(s) de la courbe`); }
  if (soc.replies > 0) { p += clamp(soc.replies / 3, 0, 3); reasons.push(`${soc.replies} commentaire(s) pump.fun`); }
  return clamp(p, 0, cap);
}

/** Token vu à sa création et encore dans ses toutes premières secondes : sniping au lancement possible. */
export const inLaunchWindow = (pair, s) => s.snipeLaunch !== false && !!pair.live?.snipe?.fromCreate
  && pair.live.snipe.ageSec <= n(s, 'snipeLaunchMaxSec', 20);

/**
 * Sniping AU LANCEMENT (2 à 20 s après la création) : pas encore de foule à mesurer, donc la décision repose sur
 * ce que le créateur a préparé et sur l'absence des pièges classiques :
 *  - infos du token sur pump.fun : compte X (obligatoire par défaut), Telegram, site, description ;
 *  - créateur : petite part de l'offre, pas d'achats groupés (bundle), pas un lanceur de tokens en série ;
 *  - premiers acheteurs réels (hors créateur), pas de ventes ;
 *  - posts X qui citent déjà l'adresse (si une clé X est fournie).
 * Même format que snipeCheck, kind 'launch'.
 */
export function launchCheck(pair, s) {
  const S = pair.live.snipe, L = pair.live, soc = L.social || {}, m = soc.meta;
  const reasons = [], fails = [];
  const need = (ok, label) => (ok ? reasons : fails).push(label);
  need(S.ageSec >= n(s, 'snipeLaunchMinSec', 2), `lancé il y a ${S.ageSec} s`);
  need(S.devPct <= n(s, 'snipeMaxDevPct', 10), `créateur détient ${S.devPct}% de l'offre`);
  need(S.bundleWallets <= n(s, 'snipeMaxBundle', 3) && S.bundleSol <= n(s, 'snipeMaxBundleSol', 3), `${S.bundleWallets} achats groupés au lancement (${S.bundleSol} SOL)`);
  need(S.buyers60 >= n(s, 'snipeLaunchMinBuyers', 2), `${S.buyers60} acheteur(s) au lancement`);
  need(S.buySol60 >= n(s, 'snipeLaunchMinBuySol', 0.3), `${S.buySol60} SOL achetés au lancement`);
  need(S.sellPct <= n(s, 'snipeMaxSellPct', 35), `ventes ${S.sellPct}% des achats`);
  need((L.curvePct ?? 0) <= n(s, 'snipeMaxCurvePct', 50), `courbe ${L.curvePct}%`);
  if (!m || m.state === 'pending') fails.push('infos pump.fun du token (X, Telegram, site) en cours de lecture');
  else if (m.state !== 'ok') fails.push('infos pump.fun du token illisibles');
  else {
    if (s.snipeLaunchNeedX !== false) need(!!m.twitter, m.twitter ? 'compte X renseigné' : 'aucun compte X sur pump.fun');
    const nSoc = [m.twitter, m.telegram, m.website].filter(Boolean).length;
    need(nSoc >= n(s, 'snipeLaunchMinSocials', 1), `${nSoc} réseau(x) renseigné(s)`);
  }
  serialCheck(soc, s, need);

  let score = 0;
  if (m?.state === 'ok') score += (m.twitter ? 20 : 0) + (m.telegram ? 8 : 0) + (m.website ? 8 : 0) + (m.description.length >= 20 ? 4 : 0);
  score += S.devPct <= 2 ? 15 : S.devPct <= 5 ? 10 : 4;
  score += S.bundleWallets === 0 ? 15 : S.bundleWallets === 1 ? 10 : 4;
  score += clamp(S.buyers60 * 3, 0, 15) + clamp(S.buySol60 * 10, 0, 10);
  const c = soc.creator;
  score += c?.state === 'ok' ? (c.coins24h === 0 ? 5 : 0) + (c.graduated > 0 ? 5 : 0) : 3;
  if (soc.x?.n5 > 0) { score += clamp(soc.x.n5 * 2, 0, 10); reasons.push(`X : ${soc.x.n5} posts citent déjà l'adresse`); }
  score = Math.round(clamp(score, 0, 100));
  const min = n(s, 'snipeLaunchMinScore', 60);
  if (!fails.length && score < min) fails.push(`note lancement ${score} < ${min}`);
  return { pass: fails.length === 0, score, reasons, fails, ageMin: S.ageSec / 60, mcap: pair.marketCap || 0, liq: pair.liquidity?.usd || 0, ratio: 99, kind: 'launch' };
}

/**
 * Plan de sortie d'un snipe (même format que planTrade) : tout vendre dès que la mise est multipliée par targetX,
 * sauf exceptions (voir snipeExit dans risk.js).
 */
export function snipePlan(s) {
  const targetX = Math.max(1.1, n(s, 'snipeTargetX', 2));
  const tp2Pct = Math.round((targetX - 1) * 100);
  const stopPct = n(s, 'snipeStopPct', 20);
  return {
    ok: true, snipe: true, targetX, stopPct, tp1Pct: tp2Pct, tp2Pct,
    trailActPct: n(s, 'snipeTrailActPct', 50), trailPct: n(s, 'snipeTrailPct', 20),
    moonbagPct: n(s, 'snipeMoonbagPct', 20), moonTrailPct: n(s, 'snipeMoonTrailPct', 15), moonMaxX: n(s, 'snipeMoonMaxX', 5),
    maxHoldMin: n(s, 'snipeMaxHoldMin', 8), maxChasePct: n(s, 'snipeMaxChasePct', 15),
    lockActPct: n(s, 'snipeLockActPct', 25), lockPct: n(s, 'snipeLockPct', 6),
    minProfitPct: n(s, 'snipeMinProfitPct', 15), fadeSec: n(s, 'snipeFadeSec', 8), xExit: s.xOn !== false,
    rr: round(tp2Pct / stopPct, 2), why: `snipe : tout vendu à ×${targetX}, ou dès que le bénéfice est menacé · stop −${stopPct}%`,
  };
}

/** Contrôle anti-rug d'un snipe : un token sur la courbe pump.fun n'a ni mint ni freeze authority (verrouillés par le programme). */
export function snipeSafety(pair) {
  const S = pair.live.snipe;
  return {
    pass: true, definitive: false, fails: [], decimals: 6, sources: ['pump.fun en direct'],
    reasons: ['courbe pump.fun : mint et freeze verrouillés', `créateur ${S.devPct}% de l'offre`, S.fromCreate ? `${S.bundleWallets} achat(s) groupé(s) au lancement` : 'bundle non vérifiable', `plus gros acheteur ${S.topBuyerPct}%`],
  };
}
