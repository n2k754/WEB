// Analyse d'un token : filtres de marché + contrôles anti-rug on-chain + score 0-100.
import { rugcheckVerdict } from './services.js';

// Comptes de pools/bondings connus à exclure du calcul de concentration des holders.
const POOL_AUTHORITIES = new Set([
  '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1', // Raydium AMM v4
  'GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL', // Raydium CPMM
  'WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh', // Raydium LaunchLab
]);

const isPumpCurve = p => p.dexId === 'pumpfun';

/** Filtres « marché » à partir des données DexScreener. Pur et testable. */
export function marketCheck(pair, s, now = Date.now()) {
  const reasons = [];
  const fails = [];
  const ageMin = pair.pairCreatedAt ? (now - pair.pairCreatedAt) / 60000 : NaN;
  const mcap = pair.marketCap || pair.fdv || 0;
  const liq = pair.liquidity?.usd;
  const vol5 = pair.volume?.m5 || 0;
  const buys = pair.txns?.m5?.buys || 0;
  const sells = pair.txns?.m5?.sells || 0;
  const ratio = buys / Math.max(1, sells);
  const ch5 = pair.priceChange?.m5 ?? 0;
  const socials = (pair.info?.socials?.length || 0) + (pair.info?.websites?.length || 0);

  const need = (ok, label) => (ok ? reasons : fails).push(label);
  need(ageMin >= s.ageMinMin && ageMin <= s.ageMaxMin, `âge ${fmt(ageMin)} min`);
  need(mcap >= s.mcapMin && mcap <= s.mcapMax, `mcap $${k(mcap)}`);
  if (!isPumpCurve(pair)) need((liq || 0) >= s.liqMin, `liq $${k(liq || 0)}`);
  need(vol5 >= s.vol5mMin, `vol5m $${k(vol5)}`);
  need(buys >= s.buys5mMin, `${buys} achats/5m`);
  need(ratio >= s.buySellRatioMin, `ratio A/V ${ratio.toFixed(2)}`);
  need(ch5 >= s.change5mMin && ch5 <= s.change5mMax, `5m ${ch5}%`);
  if (s.requireSocials) need(socials > 0, socials ? 'réseaux ok' : 'pas de réseaux');

  // Score : momentum + flux acheteur + profondeur + jeunesse + réseaux
  let score = 0;
  score += clamp((ratio - 1) * 40, 0, 25);                 // pression acheteuse
  score += clamp(Math.log10(Math.max(1, vol5)) * 6 - 15, 0, 20); // volume 5m
  score += clamp(buys / 4, 0, 15);                          // nb d'acheteurs
  score += ch5 > 0 ? clamp(ch5 / 3, 0, 15) : 0;             // momentum sans FOMO extrême
  if (ch5 > 100) score -= 10;
  const liqRatio = isPumpCurve(pair) ? 0.15 : (liq || 0) / Math.max(1, mcap);
  score += clamp(liqRatio * 50, 0, 10);                     // liquidité vs mcap
  score += ageMin <= 5 ? 10 : ageMin <= 15 ? 6 : ageMin <= 30 ? 2 : 0; // sniper : plus c'est frais, mieux c'est
  score += socials ? clamp(socials * 3, 0, 10) : 0;

  return { pass: fails.length === 0, score: Math.round(clamp(score, 0, 100)), reasons, fails, ageMin, mcap, liq, ratio };
}

/**
 * Tendances : memecoin Solana déjà établi (plus de ageMaxMin) qui repart. On cherche un volume qui accélère,
 * des acheteurs qui dominent, une hausse saine (ni chute, ni chandelle verticale) et une liquidité réelle pour revendre.
 */
export function trendCheck(pair, s, now = Date.now()) {
  const reasons = [];
  const fails = [];
  const ageMin = pair.pairCreatedAt ? (now - pair.pairCreatedAt) / 60000 : NaN;
  const mcap = pair.marketCap || pair.fdv || 0;
  const liq = pair.liquidity?.usd || 0;
  const vol5 = pair.volume?.m5 || 0;
  const volH1 = pair.volume?.h1 || 0;
  const buys = pair.txns?.m5?.buys || 0;
  const sells = pair.txns?.m5?.sells || 0;
  const ratio = buys / Math.max(1, sells);
  const ch5 = pair.priceChange?.m5 ?? 0;
  const h1 = pair.priceChange?.h1 ?? 0;
  const accel = (vol5 * 12) / Math.max(1, volH1);                  // rythme des 5 dernières min vs moyenne de l'heure
  const liqRatio = liq / Math.max(1, mcap);
  const socials = (pair.info?.socials?.length || 0) + (pair.info?.websites?.length || 0);
  const n = (k, d) => (Number.isFinite(Number(s[k])) ? Number(s[k]) : d);

  const need = (ok, label) => (ok ? reasons : fails).push(label);
  const maxH = n('trendAgeMaxH', 0);
  need(ageMin > n('ageMaxMin', 30) && (!(maxH > 0) || ageMin <= maxH * 60), `âge ${ageMin >= 2880 ? `${fmt(ageMin / 1440)} j` : ageMin >= 120 ? `${fmt(ageMin / 60)} h` : `${fmt(ageMin)} min`}`);
  need(mcap >= n('trendMcapMin', 1e5) && mcap <= n('trendMcapMax', 5e7), `mcap $${k(mcap)}`);
  need(liq >= n('trendLiqMin', 4e4), `liq $${k(liq)}`);
  need(liqRatio >= 0.03, `liq/mcap ${(liqRatio * 100).toFixed(1)}%`);     // liquidité quasi nulle = faux volume
  need(vol5 >= n('trendVol5mMin', 8000), `vol5m $${k(vol5)}`);
  need(buys >= n('trendBuys5mMin', 40), `${buys} achats/5m`);
  need(ratio >= n('buySellRatioMin', 1.15), `ratio A/V ${ratio.toFixed(2)}`);
  need(accel >= n('trendAccelMin', 1.2), `volume ×${accel.toFixed(1)} vs l'heure`);
  need(ch5 >= -3 && ch5 <= 30, `5m ${ch5}%`);
  need(h1 >= 0 && h1 <= n('maxH1Pct', 400), `1h ${h1}%`);

  let score = 0;
  score += clamp((ratio - 1) * 35, 0, 25);                          // pression acheteuse
  score += clamp((accel - 1) * 20, 0, 20);                          // le volume accélère
  score += clamp(Math.log10(Math.max(1, vol5)) * 6 - 18, 0, 15);   // volume 5 min
  score += clamp(buys / 6, 0, 15);                                  // nombre d'acheteurs
  score += ch5 > 0 ? clamp(ch5 / 2, 0, 10) : 0;                     // momentum court
  score += clamp(h1 / 5, 0, 10);                                    // tendance de l'heure
  score += clamp(liqRatio * 60, 0, 10);                             // profondeur pour revendre
  score += socials ? clamp(socials * 2, 0, 5) : 0;

  return { pass: fails.length === 0, score: Math.round(clamp(score, 0, 100)), reasons, fails, ageMin, mcap, liq, ratio, kind: 'trend' };
}

/** Contrôles on-chain : autorités révoquées + concentration des holders. */
export async function onchainCheck(rpc, pair, s) {
  const mint = pair.baseToken.address;
  const out = { pass: true, fails: [], reasons: [], decimals: null };
  try {
    const info = await rpc.call('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
    const parsed = info?.value?.data?.parsed?.info;
    if (!parsed) throw new Error('mint illisible');
    out.decimals = parsed.decimals;
    const supply = Number(parsed.supply) / 10 ** parsed.decimals;
    if (s.requireMintRevoked) (parsed.mintAuthority ? out.fails : out.reasons).push(parsed.mintAuthority ? 'mint authority active' : 'mint révoqué');
    if (s.requireFreezeRevoked) (parsed.freezeAuthority ? out.fails : out.reasons).push(parsed.freezeAuthority ? 'freeze authority active' : 'freeze révoqué');
    if (out.fails.length) { out.pass = false; return out; }

    const largest = await rpc.call('getTokenLargestAccounts', [mint]);
    const accounts = (largest?.value || []).slice(0, 20);
    const owners = await rpc.call('getMultipleAccounts', [accounts.map(a => a.address), { encoding: 'jsonParsed' }]);
    const holders = accounts.map((a, i) => ({
      owner: owners?.value?.[i]?.data?.parsed?.info?.owner,
      pct: supply ? (Number(a.uiAmount || 0) / supply) * 100 : 0,
    })).filter(h => h.owner !== pair.pairAddress && !POOL_AUTHORITIES.has(h.owner));

    // Les comptes de pool non reconnus ressemblent à un holder géant : sur une courbe pump.fun
    // le premier compte est toujours la courbe, on l'exclut si DexScreener ne l'a pas identifiée.
    if (isPumpCurve(pair) && holders.length && holders[0].pct > 50) holders.shift();

    const top10 = holders.slice(0, 10).reduce((a, h) => a + h.pct, 0);
    const top1 = holders[0]?.pct || 0;
    (top10 <= s.top10MaxPct ? out.reasons : out.fails).push(`top10 ${top10.toFixed(1)}%`);
    (top1 <= s.topHolderMaxPct ? out.reasons : out.fails).push(`top1 ${top1.toFixed(1)}%`);
    out.top10 = top10;
    out.pass = out.fails.length === 0;
  } catch (e) {
    out.reasons.push(`vérif on-chain impossible (${e.message})`);
    if (s.rejectIfCheckFails) { out.pass = false; out.fails.push('vérif on-chain impossible'); }
  }
  return out;
}

/**
 * Décision de sortie pour une position. Pur : ne fait que lire l'état.
 * Retourne null (garder) ou { pct, reason, urgent }.
 */
export function exitDecision(pos, pair, price, s, now = Date.now()) {
  const pnl = (price / pos.entryPrice - 1) * 100;
  const fromPeak = (1 - price / pos.peakPrice) * 100;
  const peakPnl = (pos.peakPrice / pos.entryPrice - 1) * 100;
  const liq = pair?.liquidity?.usd;
  const buys = pair?.txns?.m5?.buys || 0;
  const sells = pair?.txns?.m5?.sells || 0;

  // 1. Détection de rug → sortie d'urgence de toute la position
  if (pos.entryLiq && liq != null && liq < pos.entryLiq * (1 - s.rugLiqDropPct / 100))
    return { pct: 100, reason: `RUG : liquidité -${Math.round((1 - liq / pos.entryLiq) * 100)}%`, urgent: true };
  if (pos.lastPrice && price < pos.lastPrice * (1 - s.rugTickDropPct / 100))
    return { pct: 100, reason: `RUG : chute brutale ${Math.round((price / pos.lastPrice - 1) * 100)}%`, urgent: true };
  if (pnl < 0 && sells > Math.max(10, buys * s.rugSellPressure))
    return { pct: 100, reason: `RUG : pression vendeuse ${sells}V/${buys}A`, urgent: true };

  // 1 bis. pump.fun trade par trade : vendre AVANT le rug (un gros portefeuille ou la foule vide la réserve)
  const L = pair?.live;
  if (L && s.rugEarlyExit !== false) {
    const whale = Number(s.rugWhaleSellPct) || 12, out = Number(s.rugNetOutPct) || 20;
    if ((L.bigSell30 ?? 0) >= whale) return { pct: 100, reason: `ANTI-RUG : un portefeuille vend ${L.bigSell30}% de la réserve en 30 s`, urgent: true };
    if ((L.netOut30 ?? 0) >= out) return { pct: 100, reason: `ANTI-RUG : ${L.netOut30}% de la réserve sortie en 30 s`, urgent: true };
  }

  // 1 ter. Snipe : tout vendre dès que la mise est multipliée (×2 par défaut), sauf exceptions (voir snipeExit)
  if (pos.plan?.snipe) return snipeExit(pos, L, { pnl, fromPeak, peakPnl, heldMin: (now - pos.openedAt) / 60000 }, s);

  // Plan décidé par le bot à l'entrée (sinon : seuils fixes des Réglages).
  const x = s.autoPrice !== false && pos.plan ? pos.plan : null;
  const stopLoss = x ? x.stopPct : s.stopLossPct;
  const tp1 = x ? x.tp1Pct : s.tp1Pct;
  const tp2 = x ? x.tp2Pct : s.tp2Pct;
  const trailAct = x ? x.trailActPct : s.trailingActivatePct;
  const trail = x ? x.trailPct : s.trailingPct;
  const heldMin = (now - pos.openedAt) / 60000;

  // 2. Stop loss (remonté au prix d'entrée une fois le TP1 encaissé : on ne perd plus sur ce trade)
  if (x && pos.tp1Done && pnl <= 0) return { pct: 100, reason: `stop remonté à l'entrée (${pnl.toFixed(1)}%)` };
  if (pnl <= -stopLoss) return { pct: 100, reason: `stop loss ${pnl.toFixed(1)}%` };
  // 3. Take profits
  if (pnl >= tp2) return { pct: 100, reason: `cible atteinte +${pnl.toFixed(1)}%` };
  if (!pos.tp1Done && pnl >= tp1) return { pct: s.tp1SellPct, reason: `TP1 +${pnl.toFixed(1)}%`, tp1: true };
  // 4. Trailing stop
  if (peakPnl >= trailAct && fromPeak >= trail)
    return { pct: 100, reason: `trailing (-${fromPeak.toFixed(1)}% du plus haut, pnl ${pnl.toFixed(1)}%)` };
  // 5. Le bot juge que l'élan est retombé alors que la position est gagnante
  if (x && pnl >= 5 && sells >= 12 && sells > buys * 1.3)
    return { pct: 100, reason: `élan retombé ${sells}V/${buys}A (pnl ${pnl.toFixed(1)}%)` };
  // 6. Position qui ne va nulle part : on libère la place pour une meilleure occasion
  const holdLimit0 = x ? x.maxHoldMin : s.maxHoldMin;
  if (x && heldMin >= Math.max(6, holdLimit0 * 0.5) && Math.abs(pnl) <= 4 && peakPnl < 10)
    return { pct: 100, reason: `stagnation (${pnl.toFixed(1)}% après ${Math.round(heldMin)} min)` };
  // 7. Durée max (prolongée tant que le token reste fort)
  const strong = x && pnl > 10 && fromPeak < 8 && buys > sells;
  const holdLimit = (x ? x.maxHoldMin : s.maxHoldMin) * (strong ? 1.6 : 1);
  if (heldMin >= holdLimit) return { pct: 100, reason: `durée max (${pnl.toFixed(1)}%)` };
  return null;
}

/**
 * Sortie d'un snipe. Règle : TOUT vendre dès que la mise est multipliée (snipeTargetX, ×2 par défaut).
 * Exceptions :
 *  - danger → vendre AVANT la cible : stop, plus personne n'achète, durée max (les alarmes de rug passent avant, plus haut) ;
 *  - gain qui fond → vendre avant la cible : la position a dépassé +trailAct % puis perd trail % depuis son plus haut ;
 *  - bénéfice → le garder : passé +lockAct %, revendu s'il retombe à +lock % ; en bénéfice (≥ minProfit %), revendu dès que
 *    l'élan se retourne sur pump.fun (plus d'achat, ventes > achats sur 20 s) ou que les posts X qui citent le token chutent ;
 *  - ça monte encore fort au moment de la cible → vendre (100 − moonbag) % et garder un petit reste,
 *    revendu au premier recul de moonTrail %, à moonMaxX ou si plus personne n'achète.
 */
export function snipeExit(pos, L, { pnl, fromPeak, peakPnl, heldMin }, s) {
  const P = pos.plan, S = L?.snipe;
  const x = Number(P.targetX) || 2;
  const dead = Number(s.snipeDeadSec) || 20;
  const noBuyers = S && S.lastBuySec >= dead;
  if (pos.tp1Done) {                                   // le petit reste gardé après la cible
    if (fromPeak >= P.moonTrailPct) return { pct: 100, reason: `reste vendu : −${fromPeak.toFixed(1)}% du plus haut (+${pnl.toFixed(0)}%)` };
    if (pnl >= (P.moonMaxX - 1) * 100) return { pct: 100, reason: `reste vendu à ×${(1 + pnl / 100).toFixed(1)}` };
    if (noBuyers) return { pct: 100, reason: `reste vendu : plus d'acheteurs depuis ${S.lastBuySec} s` };
    if (pnl <= 0) return { pct: 100, reason: `reste vendu au prix d'entrée (${pnl.toFixed(1)}%)` };
    if (heldMin >= P.maxHoldMin * 2) return { pct: 100, reason: `reste vendu : durée max (+${pnl.toFixed(0)}%)` };
    return null;
  }
  if (pnl >= P.tp2Pct) {
    const strong = S && S.accel >= 1.5 && S.sellPct < 30 && S.lastBuySec <= 3;
    const keep = Math.max(0, Math.min(50, Number(P.moonbagPct) || 0));
    if (strong && keep > 0) return { pct: 100 - keep, reason: `×${x} atteint (+${pnl.toFixed(0)}%) : ${100 - keep}% vendus, ${keep}% gardés car ça monte encore`, tp1: true };
    return { pct: 100, reason: `×${(1 + pnl / 100).toFixed(2)} atteint : tout vendu (+${pnl.toFixed(0)}%)` };
  }
  if (pnl <= -P.stopPct) return { pct: 100, reason: `stop ${pnl.toFixed(1)}%` };
  const sgn = v => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
  // Bénéfice verrouillé : passé +lockAct %, la position ne doit plus repasser sous +lock % (frais couverts)
  if (P.lockActPct > 0 && peakPnl >= P.lockActPct && pnl <= (P.lockPct ?? 6)) return { pct: 100, reason: `bénéfice verrouillé : vendu à ${sgn(pnl)} (plus haut +${peakPnl.toFixed(0)}%)` };
  // Bénéfice encaissé dès que l'élan se retourne (pump.fun en direct) ou que X en parle beaucoup moins
  const minP = P.minProfitPct ?? Infinity;
  if (pnl >= minP && S) {
    if (S.lastBuySec >= (P.fadeSec || 8)) return { pct: 100, reason: `bénéfice encaissé ${sgn(pnl)} : plus d'achat depuis ${S.lastBuySec} s` };
    if ((S.sellPct20 ?? 0) >= 100) return { pct: 100, reason: `bénéfice encaissé ${sgn(pnl)} : les ventes dépassent les achats (${S.sellPct20}% en 20 s)` };
  }
  const X = L?.social?.x;
  if (pnl >= minP && P.xExit !== false && X?.n5 != null && X.prev5 >= 3 && X.n5 < X.prev5 * 0.5)
    return { pct: 100, reason: `bénéfice encaissé ${sgn(pnl)} : X en parle moins (${X.n5} posts en 5 min contre ${X.prev5})` };
  if (peakPnl >= P.trailActPct && fromPeak >= P.trailPct) return { pct: 100, reason: `gains protégés : −${fromPeak.toFixed(1)}% depuis +${peakPnl.toFixed(0)}% (pnl ${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%)` };
  if (noBuyers) return { pct: 100, reason: `plus d'acheteurs depuis ${S.lastBuySec} s (${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%)` };
  if (heldMin >= P.maxHoldMin) return { pct: 100, reason: `durée max ${P.maxHoldMin} min (${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%)` };
  return null;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = x => (Number.isFinite(x) ? x.toFixed(1) : '?');
export const k = x => (x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(1) + 'k' : Math.round(x) + '');

/**
 * Contrôle anti-rug avant achat, sans dépendre d'une seule source :
 *  1. audit Jupiter (mint/freeze désactivés, % top holders, token suspect) — aucun RPC nécessaire ;
 *  2. sinon contrôle on-chain via RPC ;
 *  3. RugCheck en complément (et en secours si 1 et 2 sont indisponibles).
 * `definitive` = rejet certain (on peut blacklister) ; sinon on réessaiera plus tard.
 */
export async function safetyCheck({ pair, s, rpc, tokenInfo, rugcheck }) {
  const mint = pair.baseToken.address;
  const out = { pass: true, definitive: false, fails: [], reasons: [], decimals: null, sources: [] };
  const [jup, rug] = await Promise.allSettled([
    tokenInfo(mint),
    s.useRugcheck ? rugcheck(mint) : Promise.resolve(null),
  ]);

  let authorityChecked = false;
  if (jup.status === 'fulfilled') {
    const { audit, decimals } = jup.value;
    out.decimals = decimals ?? null;
    out.sources.push('Jupiter');
    if (audit.isSus) out.fails.push('Jupiter : token suspect');
    if (s.requireMintRevoked && audit.mintAuthorityDisabled === false) out.fails.push('mint authority active');
    if (s.requireFreezeRevoked && audit.freezeAuthorityDisabled === false) out.fails.push('freeze authority active');
    if (audit.mintAuthorityDisabled != null && audit.freezeAuthorityDisabled != null) authorityChecked = true;
    const top = Number(audit.topHoldersPercentage);
    // Sur une courbe pump.fun, la courbe elle-même peut être comptée : seuil plus large.
    const max = isPumpCurve(pair) ? Math.max(s.top10MaxPct, 60) : s.top10MaxPct;
    if (Number.isFinite(top)) (top <= max ? out.reasons : out.fails).push(`top holders ${top.toFixed(1)}%`);
    if (audit.mintAuthorityDisabled) out.reasons.push('mint révoqué');
    if (audit.freezeAuthorityDisabled) out.reasons.push('freeze révoqué');
  }

  if (!authorityChecked && rpc) {
    const oc = await onchainCheck(rpc, pair, { ...s, rejectIfCheckFails: false });
    if (!oc.reasons.some(r => r.startsWith('vérif on-chain impossible'))) {
      authorityChecked = true;
      out.sources.push('RPC');
      out.decimals ??= oc.decimals;
      out.fails.push(...oc.fails);
      out.reasons.push(...oc.reasons);
    }
  }

  if (rug.status === 'fulfilled' && rug.value) {
    const v = rugcheckVerdict(rug.value, s);
    out.sources.push('RugCheck');
    out.reasons.push(v.label);
    out.fails.push(...v.fails);
    out.rugcheck = v;
    // RugCheck signale lui-même mint/freeze actifs : il suffit comme contrôle des autorités en secours.
    if (!authorityChecked && s.rugcheckRejectCritical) authorityChecked = true;
  } else if (s.useRugcheck && s.rugcheckRequired) {
    out.fails.push('RugCheck indisponible');
  }

  if (out.fails.length) {
    out.pass = false;
    out.definitive = !out.fails.every(f => /indisponible|impossible/.test(f));
  } else if (!authorityChecked && s.rejectIfCheckFails) {
    out.pass = false;
    out.fails.push('aucune source anti-rug disponible');
  }
  return out;
}
