// Mode très sélectif : le bot n'achète que les meilleurs memecoins. Moins de trades, de meilleure qualité.
// Les seuils ci-dessous s'appliquent PAR-DESSUS tes réglages : on garde toujours le plus exigeant des deux.
// (Aucune stratégie ne garantit de gagner : ces seuils réduisent les mauvais trades, ils ne les suppriment pas.)

/** [sens, valeur] : 'max' = au moins cette valeur, 'min' = au plus cette valeur. */
export const SELECTIVE = {
  minScore: ['max', 74],          // note minimale du token
  buys5mMin: ['max', 30],         // acheteurs sur 5 min : un vrai intérêt, pas 3 bots
  buySellRatioMin: ['max', 1.5],  // nettement plus d'achats que de ventes
  vol5mMin: ['max', 5000],        // volume réel sur 5 min ($)
  liqMin: ['max', 10000],         // liquidité minimale (hors courbes pump.fun)
  minRewardRisk: ['max', 3],      // gain possible ≥ 3 × le risque
  bestPickTop: ['min', 25],       // seulement le top 25 % des candidats récents
  maxH1Pct: ['min', 200],         // pas de token déjà monté de +200 % en 1 h
  change5mMax: ['min', 80],       // pas d'achat en pleine chandelle verticale
  // sniping (premières minutes sur le flux pump.fun)
  snipeMinScore: ['max', 68],     // note de sniping
  snipeMinBuyers: ['max', 10],    // au moins 10 acheteurs différents en 60 s
  snipeMaxDevPct: ['min', 8],     // le créateur garde au plus 8 % de l'offre
  snipeMaxTopBuyerPct: ['min', 30], // aucun portefeuille ne fait plus de 30 % des achats
  snipeLaunchMinScore: ['max', 70], // lancement : note plus exigeante
  snipeLaunchMinBuyers: ['max', 3],
  snipeMaxCreatorCoins: ['min', 2], // créateur : au plus 1 autre token en 24 h
};
/** Créateur qui vend : en mode sélectif, la moindre vente (≥ 1 %) suffit à écarter le token. */
export const SELECTIVE_DEV_SELL_PCT = 1;

export const isSelective = s => s?.selective !== false;

/** Valeur effective d'un réglage (la plus exigeante entre la tienne et celle du mode sélectif). */
export function strictValue(s, k) {
  const v = s[k];
  const rule = SELECTIVE[k];
  if (!rule || !isSelective(s)) return v;
  const [dir, x] = rule;
  const n = Number(v);
  if (!Number.isFinite(n)) return x;
  return dir === 'max' ? Math.max(n, x) : Math.min(n, x);
}

/**
 * Vue des réglages pour le moteur : lit les valeurs sélectives, écrit dans tes vrais réglages.
 * Désactiver le mode (selective = false) rend aussitôt tes valeurs d'origine.
 */
export function selectiveView(settings) {
  if (!settings || settings.__selective) return settings;
  return new Proxy(settings, {
    get(t, k) {
      if (k === '__selective') return true;
      if (k === '__raw') return t;
      return typeof k === 'string' && k in SELECTIVE ? strictValue(t, k) : t[k];
    },
    getOwnPropertyDescriptor(t, k) {
      const d = Reflect.getOwnPropertyDescriptor(t, k);
      if (d && typeof k === 'string' && k in SELECTIVE && 'value' in d) d.value = strictValue(t, k);
      return d;
    },
  });
}
