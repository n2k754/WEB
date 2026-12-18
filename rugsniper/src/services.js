// Services externes : RugCheck, Phantom (fournisseur injecté), TradingView (widgets), tests de connexion.

// ------------------------------------------------------------------ RugCheck
const RUGCHECK = 'https://api.rugcheck.xyz/v1';
// Risques considérés critiques pour un memecoin (les autres, ex. « Low Liquidity », sont normaux sur un token neuf).
const CRITICAL = /freeze|mint authority|single holder|top 10|high ownership|creator history|rugged|copycat|lp unlocked|unlocked lp/i;

export async function rugcheckSummary(mint, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${RUGCHECK}/tokens/${mint}/report/summary`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'délai dépassé' : e.message);
  } finally { clearTimeout(t); }
}

/** Évalue un rapport RugCheck. Pur et testable. */
export function rugcheckVerdict(rep, s) {
  const score = Number(rep?.score_normalised ?? NaN);
  const risks = Array.isArray(rep?.risks) ? rep.risks : [];
  const critical = risks.filter(r => r.level === 'danger' && CRITICAL.test(r.name || ''));
  const fails = [];
  if (Number.isFinite(score) && score > s.rugcheckMaxScore) fails.push(`RugCheck ${score}/100`);
  if (s.rugcheckRejectCritical) critical.forEach(r => fails.push(`RugCheck : ${r.name}`));
  return {
    pass: fails.length === 0,
    score,
    fails,
    label: `RugCheck ${Number.isFinite(score) ? score + '/100' : '?'}${risks.length ? ' (' + risks.map(r => r.name).slice(0, 3).join(', ') + ')' : ''}`,
  };
}

// ------------------------------------------------------------------ Phantom
/** Fournisseur Phantom injecté : présent quand l'app est ouverte dans le navigateur intégré de Phantom. */
export function phantomProvider() {
  const p = window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  return p?.isPhantom ? p : null;
}

export async function connectPhantom() {
  const p = phantomProvider();
  if (!p) throw new Error('Phantom non détecté : ouvre RugSniper dans le navigateur de Phantom');
  const r = await p.connect();
  return r.publicKey.toString();
}

/** Lien universel qui ouvre cette page dans le navigateur intégré de l'app Phantom. */
export function openInPhantomLink(url = location.href) {
  return `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(location.origin)}`;
}

// ------------------------------------------------------------------ TradingView
let tvLoaded = null;
/** Insère un widget TradingView (analyse technique, graphique…) dans un conteneur. */
export function tradingViewWidget(container, type, config) {
  container.innerHTML = '<div class="tradingview-widget-container__widget"></div>';
  container.className = 'tradingview-widget-container';
  const sc = document.createElement('script');
  sc.src = `https://s3.tradingview.com/external-embedding/embed-widget-${type}.js`;
  sc.async = true;
  sc.textContent = JSON.stringify(config);
  const p = new Promise((res, rej) => { sc.onload = res; sc.onerror = () => rej(new Error('TradingView injoignable')); });
  container.appendChild(sc);
  tvLoaded = p;
  return p;
}

export function dexChartEmbed(pairAddress, chain = 'solana') {
  return `https://dexscreener.com/${chain}/${pairAddress}?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartTheme=dark&theme=dark&chartStyle=1&chartType=usd&interval=1`;
}

// ------------------------------------------------------------------ tests de connexion
async function timed(fn) {
  const t0 = performance.now();
  const v = await fn();
  return { v, ms: Math.round(performance.now() - t0) };
}

export const checks = {
  async dex() {
    const { v, ms } = await timed(() => fetch('https://api.dexscreener.com/token-profiles/latest/v1').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }));
    const sol = v.filter(x => x.chainId === 'solana').length;
    return `API en direct · ${ms} ms · ${sol} nouveaux tokens Solana`;
  },
  async rug() {
    const { v, ms } = await timed(() => rugcheckSummary('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'));
    return `API en direct · ${ms} ms · test BONK ${v.score_normalised ?? '?'}/100`;
  },
  async tv() {
    // Réponse opaque (no-cors) : on vérifie seulement que les serveurs de widgets répondent.
    const { ms } = await timed(() => fetch('https://s3.tradingview.com/tv.js', { mode: 'no-cors', cache: 'no-store' }));
    return `Graphiques & signaux disponibles · ${ms} ms`;
  },
};
