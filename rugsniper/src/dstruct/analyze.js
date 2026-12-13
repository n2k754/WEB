// Stratégie « Double Structure » (swing Forex, d'après la vidéo publique de Benjamin Deleuze du 22 avril 2025),
// appliquée automatiquement sur des bougies clôturées. Analyse seulement : aucune fonction ici ne passe d'ordre.
//
// Checklist : structure 1 (tendance) → structure 2 (consolidation, double sommet/creux, ETE) → zone psychologique
// → EMA 100 → clôture franche hors de la zone (8 h–21 h, heure de Paris) → Stop Loss selon Dow → Take Profit au début
// de la ligne de structure 1, sur une clôture → ratio initial ≥ 2,5.
// Décisions : VALIDÉ, À ATTENDRE, INVALIDÉ, INDÉTERMINABLE.
//
// L'analyse est écrite pour l'achat (structure 1 baissière) ; la vente utilise les mêmes règles sur le graphique
// retourné (prix opposés), puis les niveaux sont remis à l'endroit.

export const DECISIONS = ['VALIDÉ', 'À ATTENDRE', 'INVALIDÉ', 'INDÉTERMINABLE'];

export function ema(vals, n) {
  const k = 2 / (n + 1);
  const out = new Array(vals.length);
  let e = null;
  for (let i = 0; i < vals.length; i++) {
    if (i < n - 1) { out[i] = null; continue; }
    if (e == null) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += vals[j]; e = s / n; } else e = vals[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

export function atr(c, n = 14) {
  const out = new Array(c.length).fill(null);
  let a = null;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    a = a == null ? tr : (a * (n - 1) + tr) / n;
    if (i >= n) out[i] = a;
  }
  return out;
}

/** Sommets et creux « fractals » : plus haut (ou plus bas) que les k bougies de chaque côté. */
export function pivots(c, k = 3, end = c.length - 1) {
  const highs = [], lows = [];
  for (let i = k; i <= end - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      if (!(c[i].h > c[i - j].h && c[i].h >= c[i + j].h)) hi = false;
      if (!(c[i].l < c[i - j].l && c[i].l <= c[i + j].l)) lo = false;
    }
    if (hi) highs.push(i);
    if (lo) lows.push(i);
  }
  return { highs, lows };
}

/** Heure de Paris (CET/CEST : dernier dimanche de mars et d'octobre, 1 h UTC). */
export function parisHour(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const lastSun = m => { const x = new Date(Date.UTC(y, m + 1, 0)); return Date.UTC(y, m, x.getUTCDate() - x.getUTCDay(), 1); };
  const summer = ms >= lastSun(2) && ms < lastSun(9);
  const p = new Date(ms + (summer ? 2 : 1) * 3600_000);
  return p.getUTCHours() + p.getUTCMinutes() / 60;
}

const flipBar = b => ({ t: b.t, o: -b.o, h: -b.l, l: -b.h, c: -b.c });
const r5 = x => (x == null ? null : Math.round(x * 1e6) / 1e6);

/**
 * Analyse d'un graphique (bougies clôturées, de la plus ancienne à la plus récente, { t, o, h, l, c }).
 * opts : tfMin (unité de temps en minutes), minRR (2,5), hours (8 h–21 h), maxAgeBars (signal récent).
 * Renvoie le meilleur des deux sens (achat / vente).
 */
export function analyze(candles, opts = {}) {
  const o = { tfMin: 60, minRR: 2.5, hours: true, maxAgeBars: 3, ...opts };
  if (!Array.isArray(candles) || candles.length < 150) return { decision: 'INDÉTERMINABLE', side: null, why: `pas assez de bougies (${candles?.length || 0} / 150)`, checks: [] };
  const buy = side(candles, o, false);
  const sell = side(candles, o, true);
  const rank = r => ({ 'VALIDÉ': 4, 'À ATTENDRE': 3, 'INVALIDÉ': 2, 'INDÉTERMINABLE': 1 }[r.decision] * 10 + (r.depth || 0));
  return rank(sell) > rank(buy) ? sell : buy;
}

function side(candles, o, isSell) {
  const c = isSell ? candles.map(flipBar) : candles;
  const r = analyzeBuy(c, o, isSell ? SELL : BUY);
  r.side = isSell ? 'vente' : 'achat';
  if (isSell) for (const k of ['entry', 'sl', 'tp', 'zoneLo', 'zoneHi', 'trigger', 'lineStart', 'lineNow']) if (r[k] != null) r[k] = -r[k];
  if (isSell && r.zoneLo != null) [r.zoneLo, r.zoneHi] = [r.zoneHi, r.zoneLo];
  for (const k of ['entry', 'sl', 'tp', 'zoneLo', 'zoneHi', 'trigger', 'lineStart', 'lineNow']) r[k] = r5(r[k]);
  return r;
}

// Mots du verdict selon le sens (l'analyse se fait toujours « à l'achat » sur un graphique éventuellement retourné).
const BUY = { px: x => x, s1: 'baissière', pivots: 'sommets descendants', move: 'baisse', exitLvl: 'résistance', ihs: 'épaule-tête-épaule inversée', dbl: 'double creux', beyond: 'au-dessus', above: 'au-dessus de', below: 'sous', slTxt: 'sous le dernier creux structurel' };
const SELL = { px: x => -x, s1: 'haussière', pivots: 'creux montants', move: 'hausse', exitLvl: 'support', ihs: 'épaule-tête-épaule', dbl: 'double sommet', beyond: 'au-dessous', above: 'sous', below: 'au-dessus de', slTxt: 'au-dessus du dernier sommet structurel' };
const p6 = x => Number(x.toPrecision(6));

function analyzeBuy(c, o, W) {
  const n = c.length, last = n - 1;
  const closes = c.map(b => b.c);
  const E = ema(closes, 100);
  const A = atr(c, 14);
  const a = A[last];
  const checks = [];
  const res = { decision: 'INVALIDÉ', checks, depth: 0 };
  const fail = (why, decision = 'INVALIDÉ') => Object.assign(res, { decision, why });
  const add = (k, ok, txt) => checks.push({ k, ok, txt });

  // Unité de temps (mode canonique : 30 min à 4 h)
  const tfOk = o.tfMin >= 30 && o.tfMin <= 240;
  add('Unité de temps', tfOk, tfOk ? `${o.tfMin >= 60 ? `H${o.tfMin / 60}` : `M${o.tfMin}`} (30 min à 4 h)` : 'hors périmètre (30 min à 4 h)');
  if (!tfOk) return fail('unité de temps hors périmètre');
  if (!(a > 0)) return fail('volatilité illisible', 'INDÉTERMINABLE');

  const W0 = Math.max(110, n - 220);  // fenêtre de lecture (et EMA 100 déjà calculée)
  const P = pivots(c, 3, last);

  // ---------- Structure 2 : base de retournement après le point extrême de la baisse
  let L = W0;
  for (let i = W0; i <= last - 2; i++) if (c[i].l < c[L].l) L = i;

  // ---------- Structure 1 : sommets descendants enchaînés avant le point extrême
  const H = P.highs.filter(i => i >= W0 - 60 && i < L);
  if (H.length < 3) { add('Structure 1', false, `pas de suite de ${W.pivots}`); return fail('pas de tendance claire en structure 1'); }
  const tol = 0.15 * a;
  const chain = [H[H.length - 1]];
  for (let j = H.length - 2; j >= 0; j--) {
    if (c[H[j]].h > c[chain[0]].h + tol) chain.unshift(H[j]);
    else if (c[H[j]].h >= c[chain[0]].h - tol) continue; // palier : on regarde plus loin
    else break;
  }
  const lowsS1 = P.lows.filter(i => i > chain[0] && i < L);
  let lowsDesc = 0;
  for (let j = 1; j < lowsS1.length; j++) if (c[lowsS1[j]].l < c[lowsS1[j - 1]].l + tol) lowsDesc++;
  const s1ok = chain.length >= 3 && (lowsS1.length < 2 || lowsDesc >= (lowsS1.length - 1) / 2);
  const S = chain[0];
  const drop = c[S].h - c[L].l;
  add('Structure 1', s1ok, s1ok ? `tendance ${W.s1} : ${chain.length} ${W.pivots}, ${(drop / a).toFixed(1)} ATR de ${W.move}` : `tendance pas assez claire (${chain.length} ${W.pivots})`);
  if (!s1ok) return fail('pas de tendance claire en structure 1');
  if (drop < 4 * a) { checks.at(-1).ok = false; checks.at(-1).txt += ' : trop faible'; return fail(`${W.move} trop faible pour une structure 1`); }
  res.depth = 1;

  // Ligne de structure 1 : départ au premier sommet de la suite, pente qui frôle le plus de sommets correctifs.
  let best = null;
  for (const j of chain.slice(1)) {
    const slope = (c[j].h - c[S].h) / (j - S);
    const at = i => c[S].h + slope * (i - S);
    let touch = 0, viol = 0;
    for (const p of chain) { const d = c[p].h - at(p); if (Math.abs(d) <= 0.35 * a) touch++; if (d > 0.35 * a) viol++; }
    for (let i = S; i < L; i++) if (c[i].c > at(i) + 0.1 * a) viol++;
    const score = touch - 3 * viol;
    if (!best || score > best.score) best = { j, slope, at, score, touch, viol };
  }
  const line = best.at;
  res.lineStart = c[S].h;
  res.lineStartT = c[S].t;
  // TP : clôture la plus haute du sommet de départ (bougie de départ et voisines), jamais une mèche
  const tp = Math.max(...[S - 1, S, S + 1].filter(i => i >= 0 && i < n).map(i => c[i].c));

  // ---------- Base (structure 2) : après le dernier sommet de la baisse
  const lastH = chain[chain.length - 1];
  const B0 = lastH + 1;
  if (last - B0 < 8) { add('Structure 2', false, 'construction de retournement trop courte'); return fail('structure 2 pas encore développée', 'À ATTENDRE'); }

  // Déclencheur : une des dernières bougies clôture franchement au-dessus de la zone (sinon on attend)
  const zoneFor = end => {
    const hs = P.highs.filter(i => i > L && i <= end - 3);
    const lvlFrom = hs.length ? hs : [];
    if (!lvlFrom.length) return null;
    const R = Math.max(...lvlFrom.map(i => c[i].h));
    const touching = [];
    for (let i = B0; i <= end; i++) if (c[i].h >= R - 0.5 * a) touching.push(i);
    if (!touching.length) return null;
    const hiClose = Math.max(...touching.map(i => c[i].c));
    const recent = touching.slice(-2);
    const bodyTop = Math.min(...recent.map(i => Math.max(c[i].o, c[i].c)));
    const top = hiClose + 0.02 * a; // aucune clôture ne dépasse : la zone ne paraît jamais déjà cassée
    const width = Math.min(0.8 * a, Math.max(0.15 * a, top - bodyTop));
    return { R, top, bot: top - width, touching };
  };
  const buf = 0.1 * a;
  let k = null, Z = null;
  for (let cand = Math.max(B0 + 8, last - o.maxAgeBars + 1); cand <= last; cand++) {
    const z = zoneFor(cand - 1);
    if (z && c[cand].c > z.top + buf && c[cand - 1].c <= z.top) { k = cand; Z = z; break; }
  }
  const zNow = Z || zoneFor(last);
  if (!zNow) { add('Structure 2', false, `pas encore de ${W.exitLvl} de sortie`); return fail('structure 2 pas encore développée', 'À ATTENDRE'); }
  const end = k ?? last;

  // Forme de la structure 2
  const baseLows = P.lows.filter(i => i >= B0 - 3 && i < end);
  const baseHi = Math.max(...c.slice(B0, end).map(b => b.h)), baseLo = Math.min(...c.slice(B0, end).map(b => b.l));
  let shape = null;
  const lowsSorted = [...baseLows].sort((x, y) => c[x].l - c[y].l);
  if (baseLows.length >= 3) {
    for (let m = 1; m < baseLows.length - 1 && !shape; m++) {
      const [l1, h, r] = [baseLows[m - 1], baseLows[m], baseLows[m + 1]];
      if (c[h].l < c[l1].l - 0.3 * a && c[h].l < c[r].l - 0.3 * a && Math.abs(c[l1].l - c[r].l) <= 1.2 * a) shape = W.ihs;
    }
  }
  if (!shape && lowsSorted.length >= 2) {
    const [x, y] = lowsSorted;
    const between = P.highs.some(i => i > Math.min(x, y) && i < Math.max(x, y));
    if (Math.abs(c[x].l - c[y].l) <= 0.5 * a && Math.abs(x - y) >= 5 && between) shape = W.dbl;
  }
  if (!shape && end - B0 >= 10 && baseHi - baseLo <= 4 * a) shape = 'consolidation';
  add('Structure 2', !!shape, shape ? `${shape} sur ${end - B0} bougies` : 'pas de figure de retournement lisible (bruit)');
  if (!shape) return fail('structure 2 non reconnue');
  res.shape = shape;
  res.depth = 2;

  // Architecture : la base casse-t-elle la ligne de structure 1 (détachée) ou reste-t-elle dedans (2-en-1) ?
  let broke = null;
  for (let i = L; i <= end; i++) if (c[i].c > line(i)) { broke = i; break; }
  const gap = line(end) - zNow.top;
  const contact = broke != null || gap <= 2 * a;
  res.archi = broke != null && broke <= end ? 'détachée' : '2-en-1';
  res.lineNow = line(last);
  add('Ligne de structure 1', contact, broke != null ? `cassée en clôture (${res.archi})` : contact ? `au contact du prix (${res.archi})` : `trop loin du prix (${(gap / a).toFixed(1)} ATR) : tracé à revoir`);
  if (!contact) return fail('ligne de structure 1 loin du prix');

  res.zoneLo = zNow.bot; res.zoneHi = zNow.top;
  add('Zone psychologique', true, `${zNow.touching.length} impacts, calée sur les plus récents, aucune clôture ${W.beyond}`);
  res.depth = 3;

  // EMA 100
  const eAt = E[end];
  const emaOk = eAt != null && c[end].c > eAt;
  add('EMA 100', emaOk, eAt == null ? 'pas assez d’historique' : `prix ${emaOk ? W.above : W.below} l’EMA 100`);

  // SL selon Dow : sous le dernier creux structurel, hors de la volatilité de la zone
  const lowsBefore = P.lows.filter(i => i >= B0 - 3 && i < end).reverse();
  let slI = lowsBefore.find(i => c[i].l < zNow.bot - 0.2 * a);
  if (slI == null) slI = L;
  const sl = c[slI].l - 0.1 * a;
  res.sl = sl; res.tp = tp;
  res.trigger = zNow.top + buf;

  if (k == null) {
    const dist = res.trigger - c[last].c;
    const rrEst = (tp - res.trigger) / (res.trigger - sl);
    add('Clôture hors zone', false, c[last].c > zNow.top ? 'mèche ou clôture trop proche de la zone' : `pas encore : clôture attendue ${W.above} ${p6(W.px(res.trigger))} (${(dist / a).toFixed(1)} ATR)`);
    res.rr = Math.round(rrEst * 100) / 100;
    res.dist = dist / a;
    // une réintégration ou un signal déjà ancien n'est pas une opportunité à attendre
    if (!emaOk) return fail(`prix ${W.below} l’EMA 100`, 'À ATTENDRE');
    if (rrEst < o.minRR) return fail(`ratio estimé ${rrEst.toFixed(2)} < ${o.minRR}`, 'INVALIDÉ');
    return fail('attendre une clôture franche hors de la zone', 'À ATTENDRE');
  }

  // Cassure confirmée : bougie de confirmation, sans réintégration depuis
  const reint = c.slice(k + 1).some(b => b.c <= zNow.top);
  add('Clôture hors zone', !reint, reint ? 'réintégration de la zone après la cassure' : `bougie clôturée à ${p6(W.px(c[k].c))}`);
  if (reint) return fail('réintégration : setup invalidé');
  const closeAt = c[k].t + o.tfMin * 60_000;
  const hr = parisHour(closeAt);
  const hoursOk = !o.hours || (hr >= 8 && hr <= 21);
  add('Horaires 8 h–21 h', hoursOk, `clôture à ${String(Math.floor(hr)).padStart(2, '0')} h ${String(Math.round((hr % 1) * 60)).padStart(2, '0')} (Paris)`);
  const entry = c[k].c;
  const rr = (tp - entry) / (entry - sl);
  res.entry = entry; res.rr = Math.round(rr * 100) / 100; res.signalT = c[k].t; res.closeT = closeAt; res.age = last - k;
  add('Stop Loss (Dow)', entry > sl, W.slTxt);
  add('Take Profit', tp > entry, 'clôture au début de la ligne de structure 1');
  add(`Ratio ≥ ${o.minRR}`, rr >= o.minRR, `${rr.toFixed(2)} (gain / risque initial)`);
  add('Actualités, spread, swap', null, 'à vérifier par toi (non lus par le bot)');
  res.depth = 4;
  if (!emaOk) return fail(`prix ${W.below} l’EMA 100`);
  if (!hoursOk) return fail('signal hors 8 h–21 h');
  if (!(tp > entry)) return fail('objectif déjà dépassé');
  if (rr < o.minRR) return fail(`ratio ${rr.toFixed(2)} < ${o.minRR}`);
  res.decision = 'VALIDÉ';
  res.why = `${shape}, structure ${res.archi}, ratio ${rr.toFixed(2)}`;
  return res;
}
