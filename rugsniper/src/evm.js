// Anti-rug pour les chaînes EVM (Base, BNB, Ethereum…) via GoPlus Security (API publique de sécurité des tokens).
// Les valeurs sont des chaînes "0"/"1" ; un champ absent = inconnu (donc jamais considéré comme « sûr »).
import { CHAINS } from './config.js';

const GOPLUS = 'https://api.gopluslabs.io/api/v1/token_security';
const cache = new Map(); // chain:adresse -> { t, v }

export async function goplusReport(chain, address, timeoutMs = 8000) {
  const gid = CHAINS.find(c => c.id === chain)?.goplus;
  if (!gid) throw new Error('chaîne non prise en charge');
  const key = `${chain}:${address.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 5 * 60000) return hit.v;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${GOPLUS}/${gid}?contract_addresses=${address}`, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`GoPlus indisponible (HTTP ${r.status})`);
    const j = await r.json();
    const rep = j?.result?.[address.toLowerCase()] ?? Object.values(j?.result || {})[0];
    if (!rep || !Object.keys(rep).length) throw new Error('GoPlus : token pas encore analysé');
    cache.set(key, { t: Date.now(), v: rep });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return rep;
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'GoPlus indisponible (délai dépassé)' : e.message);
  } finally {
    clearTimeout(timer);
  }
}

/** Verdict pur sur un rapport GoPlus. */
export function evmVerdict(rep, s) {
  const fails = [];
  const reasons = [];
  const flag = k => rep[k] === '1';
  const maxTax = (Number(s.evmMaxTaxPct) || 10) / 100;

  if (flag('is_honeypot')) fails.push('honeypot (impossible à revendre)');
  else if (rep.is_honeypot === '0') reasons.push('pas un honeypot');
  else fails.push('honeypot non vérifié'); // inconnu : on réessaiera, on n'achète pas à l'aveugle

  if (rep.is_open_source === '0') fails.push('code fermé');
  for (const [k, label] of [['cannot_sell_all', 'vente totale impossible'], ['cannot_buy', 'achat bloqué'], ['hidden_owner', 'propriétaire caché'],
    ['can_take_back_ownership', 'propriété récupérable'], ['owner_change_balance', 'le dev peut modifier les soldes'],
    ['transfer_pausable', 'transferts suspendables'], ['slippage_modifiable', 'taxes modifiables par le dev']]) {
    if (flag(k)) fails.push(label);
  }
  if (s.requireMintRevoked && flag('is_mintable')) fails.push('mint possible');
  for (const [k, label] of [['buy_tax', 'taxe achat'], ['sell_tax', 'taxe vente']]) {
    const v = Number(rep[k]);
    if (rep[k] !== '' && rep[k] != null && Number.isFinite(v)) (v <= maxTax ? reasons : fails).push(`${label} ${(v * 100).toFixed(1)}%`);
  }

  // Concentration : on ignore les contrats (pools, verrous, ponts) et les valeurs incohérentes.
  const holders = (Array.isArray(rep.holders) ? rep.holders : [])
    .filter(h => Number(h.is_contract) !== 1 && Number.isFinite(Number(h.percent)) && Number(h.percent) <= 1)
    .map(h => Number(h.percent) * 100);
  if (holders.length) {
    const top10 = holders.slice(0, 10).reduce((a, x) => a + x, 0);
    (top10 <= s.top10MaxPct ? reasons : fails).push(`top10 ${top10.toFixed(1)}%`);
    (holders[0] <= s.topHolderMaxPct ? reasons : fails).push(`top1 ${holders[0].toFixed(1)}%`);
  }
  return { fails, reasons };
}

/** Même forme de résultat que safetyCheck (Solana). */
export async function evmSafetyCheck({ pair, s, report = goplusReport }) {
  const chain = pair.chainId;
  const out = { pass: true, definitive: false, fails: [], reasons: [], decimals: null, sources: [] };
  let rep;
  try { rep = await report(chain, pair.baseToken.address); } catch (e) { rep = null; out.fails.push(`vérif anti-rug indisponible (${e.message})`); }
  if (rep) {
    out.sources.push('GoPlus');
    const v = evmVerdict(rep, s);
    out.fails.push(...v.fails);
    out.reasons.push(...v.reasons);
  }
  if (out.fails.length) {
    out.pass = false;
    // Rejet certain seulement si GoPlus a répondu et trouvé un vrai problème (pas juste « non vérifié »).
    out.definitive = out.fails.some(f => !/indisponible|non vérifié|pas encore/.test(f));
  }
  return out;
}
