// Jupiter : infos/audit des tokens, soldes et swaps « order → execute » (Jupiter diffuse la transaction :
// pas besoin d'un RPC Solana pour trader). Plusieurs générations d'API sont essayées dans l'ordre,
// car Jupiter migre ses URL (lite-api → api.jup.ag, Ultra → Swap V2).

const BASES_KEYLESS = ['https://api.jup.ag', 'https://lite-api.jup.ag'];

let settingsRef = { jupiterApiKey: '' };
export function configureJupiter(s) { settingsRef = s; }

const good = new Map(); // famille -> base qui a fonctionné

function bases() {
  return settingsRef.jupiterApiKey ? ['https://api.jup.ag', ...BASES_KEYLESS.slice(1)] : BASES_KEYLESS;
}

async function jfetch(family, paths, init = {}, timeoutMs = 12000) {
  // paths : liste de chemins équivalents (ex. v2 puis ultra), essayés sur chaque base.
  const tries = [];
  const order = good.get(family) ? [good.get(family), ...bases().filter(b => b !== good.get(family))] : bases();
  for (const path of paths) for (const base of order) tries.push([base, path]);
  let lastErr;
  for (const [base, path] of tries) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers = { ...(init.headers || {}) };
      if (settingsRef.jupiterApiKey && base.includes('api.jup.ag') && !base.includes('lite')) headers['x-api-key'] = settingsRef.jupiterApiKey;
      const r = await fetch(base + path, { ...init, headers, signal: ctrl.signal });
      const txt = await r.text();
      let j; try { j = JSON.parse(txt); } catch { j = { error: txt.slice(0, 120) }; }
      if (r.status === 401 || r.status === 403) { lastErr = new Error(`Jupiter ${r.status} : clé API requise (portal.jup.ag, gratuite) → Réglages`); continue; }
      if (r.status === 404 || r.status === 410) { lastErr = new Error(`Jupiter ${path.split('?')[0]} indisponible (${r.status})`); continue; }
      if (r.status === 429) { lastErr = new Error('Jupiter : limite de requêtes'); continue; }
      if (!r.ok && !j) { lastErr = new Error(`Jupiter HTTP ${r.status}`); continue; }
      good.set(family, base);
      return { j, ok: r.ok, status: r.status, path };
    } catch (e) {
      lastErr = new Error(e.name === 'AbortError' ? 'Jupiter : délai dépassé' : 'Jupiter injoignable (réseau)');
    } finally { clearTimeout(t); }
  }
  throw lastErr || new Error('Jupiter injoignable');
}

/** Infos d'un token : décimales + audit (mint/freeze désactivés, % top holders, suspect). */
export async function tokenInfo(mint) {
  const { j } = await jfetch('tokens', [`/tokens/v2/search?query=${mint}`]);
  const list = Array.isArray(j) ? j : j?.tokens || j?.data || [];
  const t = list.find(x => (x.id || x.address || x.mint) === mint);
  if (!t) throw new Error('token inconnu de Jupiter (trop récent ?)');
  return {
    decimals: t.decimals,
    audit: t.audit || {},
    organicScore: t.organicScore,
    isVerified: t.isVerified,
    holderCount: t.holderCount,
  };
}

/** Soldes d'un wallet : { sol, tokens: Map(mint -> BigInt brut) }. */
export async function holdings(address) {
  const { j, ok } = await jfetch('holdings', [`/ultra/v1/holdings/${address}`, `/ultra/v1/balances/${address}`]);
  if (!ok) throw new Error(j?.error || 'soldes indisponibles');
  const tokens = new Map();
  let sol = null;
  if (j.tokens) {                       // format « holdings »
    sol = Number(j.uiAmount ?? Number(j.amount || 0) / 1e9);
    for (const [mint, accs] of Object.entries(j.tokens)) {
      tokens.set(mint, (Array.isArray(accs) ? accs : [accs]).reduce((a, x) => a + BigInt(x.amount || 0), 0n));
    }
  } else {                              // format « balances »
    for (const [mint, v] of Object.entries(j)) {
      if (mint === 'SOL') sol = Number(v.uiAmount ?? Number(v.amount || 0) / 1e9);
      else tokens.set(mint, BigInt(v.amount || 0));
    }
  }
  if (sol == null || !Number.isFinite(sol)) throw new Error('solde SOL illisible');
  return { sol, tokens };
}

/** Prépare un swap. Retourne { txB64, requestId, outAmount, inAmount, api }. */
export async function order(inputMint, outputMint, amount, taker) {
  const q = `inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&taker=${taker}`;
  const { j, path } = await jfetch('order', [`/swap/v2/order?${q}`, `/ultra/v1/order?${q}`]);
  const txB64 = j.transaction || j.swapTransaction;
  if (!txB64) throw new Error(`Jupiter order : ${j.errorMessage || j.error || j.message || 'pas de transaction (solde insuffisant ?)'}`);
  return {
    txB64, requestId: j.requestId, outAmount: j.outAmount, inAmount: j.inAmount,
    api: path.startsWith('/swap/v2') ? 'v2' : 'ultra',
  };
}

/** Exécute un swap signé (Jupiter le diffuse et attend la confirmation). */
export async function execute(api, signedB64, requestId) {
  const path = api === 'v2' ? '/swap/v2/execute' : '/ultra/v1/execute';
  const { j } = await jfetch('execute-' + api, [path], {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ signedTransaction: signedB64, requestId }),
  }, 60000);
  const status = String(j.status || '').toLowerCase();
  if (status !== 'success') throw new Error(`Swap refusé : ${j.error || j.message || j.code || status || 'échec'}${j.signature ? ` (${j.signature})` : ''}`);
  return {
    signature: j.signature,
    outRaw: j.outputAmountResult ?? j.totalOutputAmount ?? j.outAmount ?? null,
    inRaw: j.inputAmountResult ?? j.totalInputAmount ?? j.inAmount ?? null,
  };
}

export const b64ToBytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const bytesToB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
