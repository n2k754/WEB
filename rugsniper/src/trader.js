// Exécution des ordres : tokens pump.fun via PumpPortal (transaction construite par PumpPortal, signée ici),
// les autres via Jupiter (agrégateur, route aussi PumpSwap / Raydium / Meteora), Jupiter servant aussi de secours.
// Signé localement avec la clé du bot puis envoyé au RPC Solana. Mode « paper » = simulation.
import { VersionedTransaction, TransactionMessage, TransactionInstruction, SystemProgram, Transaction, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { SOL_MINT } from './config.js';
import * as J from './jupiter.js';
import { txFeeSol, priorityLamports, ACCOUNT_RENT_SOL, CLOSE_TX_SOL } from './costs.js';

// RPC publics essayés après celui des réglages (le RPC officiel refuse souvent les navigateurs mobiles).
export const FALLBACK_RPCS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
let lastGoodRpc = null;

// API « locale » de PumpPortal : renvoie la transaction d'achat/vente pump.fun (courbe ou PumpSwap) à signer soi-même.
// La clé privée ne quitte jamais l'appareil. PumpPortal prélève une petite commission par trade (voir pumpportal.fun).
export const PUMPPORTAL_TRADE = 'https://pumpportal.fun/api/trade-local';
const chainOfMint = m => (/^0x/i.test(String(m)) ? 'evm' : 'solana');
export const isPumpToken = (mint, dex) => dex === 'pumpfun' || dex === 'pumpswap' || /pump$/.test(String(mint));

export class Rpc {
  constructor(url) { this.urls = [...new Set([url, ...FALLBACK_RPCS].filter(Boolean))]; this.id = 0; }
  async call(method, params = []) {
    const order = lastGoodRpc && this.urls.includes(lastGoodRpc) ? [lastGoodRpc, ...this.urls.filter(u => u !== lastGoodRpc)] : this.urls;
    let lastErr;
    for (const url of order) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch(url, {
          method: 'POST', signal: ctrl.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
        });
        if (!r.ok) { lastErr = new Error(`RPC ${new URL(url).host} HTTP ${r.status}`); continue; }
        const j = await r.json();
        if (j.error) {
          // Erreur « métier » (ex. compte inexistant) : inutile d'essayer un autre RPC.
          if (![-32005, -32429, 429, 403].includes(j.error.code)) { lastGoodRpc = url; throw Object.assign(new Error(`RPC ${method}: ${j.error.message}`), { final: true }); }
          lastErr = new Error(`RPC ${new URL(url).host} : ${j.error.message}`); continue;
        }
        lastGoodRpc = url;
        return j.result;
      } catch (e) {
        if (e.final) throw e;
        lastErr = new Error(e.name === 'AbortError' ? `RPC ${new URL(url).host} : délai dépassé` : `RPC ${new URL(url).host} injoignable`);
      } finally { clearTimeout(t); }
    }
    throw new Error(`${lastErr?.message || 'RPC injoignable'} — ajoute un RPC gratuit Helius dans Réglages`);
  }
  async solBalance(pubkey) {
    const r = await this.call('getBalance', [pubkey, { commitment: 'confirmed' }]);
    return r.value / LAMPORTS_PER_SOL;
  }
  /** Solde brut (string d'entiers) d'un token pour un propriétaire, Token et Token-2022. */
  async tokenBalanceRaw(owner, mint) {
    const r = await this.call('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    let total = 0n;
    for (const a of r.value || []) total += BigInt(a.account.data.parsed.info.tokenAmount.amount);
    return total;
  }
  async latestBlockhash() {
    return (await this.call('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
  }
  async sendRaw(bytes) {
    const b64 = btoa(String.fromCharCode(...bytes));
    return this.call('sendTransaction', [b64, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]);
  }
  /** Envoie et rediffuse jusqu'à confirmation ou expiration. */
  async sendAndConfirm(bytes, lastValidBlockHeight, timeoutMs = 60_000) {
    const sig = await this.sendRaw(bytes);
    return this.confirm(sig, lastValidBlockHeight, timeoutMs, () => this.sendRaw(bytes).catch(() => {}));
  }
  async confirm(sig, lastValidBlockHeight, timeoutMs = 60_000, rebroadcast = () => {}) {
    const start = Date.now();
    for (let i = 0; Date.now() - start < timeoutMs; i++) {
      await sleep(i < 20 ? 700 : 1500); // les memecoins bougent vite : on sait au plus tôt si l'ordre est passé
      const st = (await this.call('getSignatureStatuses', [[sig]])).value[0];
      if (st?.err) throw new Error(`Transaction échouée ${JSON.stringify(st.err)} (${sig})`);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
      if (lastValidBlockHeight && i % 4 === 3) {
        const h = await this.call('getBlockHeight', [{ commitment: 'confirmed' }]);
        if (h > lastValidBlockHeight) throw new Error(`Transaction expirée (${sig})`);
      }
      rebroadcast();
    }
    throw new Error(`Pas de confirmation après ${timeoutMs / 1000}s (${sig})`);
  }
}

export class Jupiter {
  constructor(base, apiKey) { this.base = base.replace(/\/$/, ''); this.apiKey = apiKey; }
  headers(extra = {}) { return this.apiKey ? { 'x-api-key': this.apiKey, ...extra } : extra; }
  async quote(inputMint, outputMint, amountRaw, slippageBps) {
    const q = new URLSearchParams({
      inputMint, outputMint, amount: String(amountRaw), slippageBps: String(slippageBps),
      restrictIntermediateTokens: 'true',
    });
    const r = await fetch(`${this.base}/quote?${q}`, { headers: this.headers() });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(`Jupiter quote: ${j.error || r.status}`);
    return j;
  }
  async swapTx(quoteResponse, userPublicKey, maxLamports) {
    const r = await fetch(`${this.base}/swap`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        quoteResponse, userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports, priorityLevel: 'veryHigh' } },
      }),
    });
    const j = await r.json();
    if (!r.ok || !j.swapTransaction) throw new Error(`Jupiter swap: ${j.error || r.status}`);
    return j;
  }
}

/**
 * Signataires : le wallet du bot (signature locale, 100 % automatique) ou Phantom
 * (fournisseur injecté du navigateur Phantom : chaque transaction est validée dans Phantom).
 */
export const keypairSigner = kp => ({
  kind: 'bot', owner: kp.publicKey.toBase58(), kp,
  async sign(tx) { tx.sign([kp]); return tx; },
  async send(tx, rpc, lastValid) { tx.sign([kp]); return rpc.sendAndConfirm(tx.serialize(), lastValid); },
});
export const phantomSigner = (provider, owner) => ({
  kind: 'phantom', owner,
  async sign(tx) { return provider.signTransaction(tx); },
  async send(tx, rpc, lastValid) {
    const { signature } = await provider.signAndSendTransaction(tx);
    return rpc.confirm(signature, lastValid);
  },
});

/** Trader réel : achète/vend via Jupiter. */
export class LiveTrader {
  constructor(settings, signer) {
    this.s = settings;
    this.signer = signer.send ? signer : keypairSigner(signer);
    this.kp = this.signer.kp;
    this.rpc = new Rpc(settings.rpcUrl);
    this.jup = new Jupiter(settings.jupiterBase, settings.jupiterApiKey);
    this.owner = this.signer.owner;
    this.fetch = (...a) => fetch(...a);
  }

  usePump(mint, dex) { return (this.s.pumpTrade !== false || this.s.pumpOnly !== false) && isPumpToken(mint, dex); }

  /** Transaction PumpPortal prête à signer (+ hauteur de bloc limite pour la confirmation). */
  async pumpTx(action, mint, amount, denominatedInSol, prioLamports = Number(this.s.priorityMaxLamports) || 0) {
    const heightP = this.rpc.call('getBlockHeight', [{ commitment: 'confirmed' }]).catch(() => null);
    const body = {
      publicKey: this.owner, action, mint, amount, denominatedInSol: denominatedInSol ? 'true' : 'false',
      slippage: Math.max(1, Math.round((Number(this.s.slippageBps) || 1500) / 100)),
      priorityFee: Math.max(0, prioLamports) / LAMPORTS_PER_SOL,
      pool: 'auto',
    };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    let r;
    try {
      r = await this.fetch(PUMPPORTAL_TRADE, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw new Error(`PumpPortal ${e.name === 'AbortError' ? 'délai dépassé' : 'injoignable'}`); } finally { clearTimeout(t); }
    if (r.status !== 200) throw new Error(`PumpPortal HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`);
    const tx = VersionedTransaction.deserialize(new Uint8Array(await r.arrayBuffer()));
    const h = await heightP;
    return { tx, lastValid: h ? h + 150 : null };
  }

  /** Solde du token lu sur la blockchain (frais, juste après confirmation). */
  async freshTokenRaw(mint) {
    try { return await this.rpc.tokenBalanceRaw(this.owner, mint); } catch { return this.tokenRaw(mint).catch(() => 0n); }
  }
  /** Solde SOL : via Jupiter (sans RPC), sinon via RPC. */
  async balance() {
    try { return (await J.holdings(this.owner)).sol; } catch { return this.rpc.solBalance(this.owner); }
  }

  async tokenRaw(mint) {
    try {
      const h = await J.holdings(this.owner);
      return h.tokens.get(mint) || 0n;
    } catch { return this.rpc.tokenBalanceRaw(this.owner, mint); }
  }

  /**
   * Swap : 1) Jupiter order → signature locale → Jupiter execute (Jupiter diffuse et confirme, pas de RPC) ;
   * 2) en secours : ancienne API quote/swap + envoi par RPC.
   */
  async swap(inputMint, outputMint, amountRaw, prioLamports = this.s.priorityMaxLamports) {
    let firstErr;
    let submitted = false;
    try {
      const o = await J.order(inputMint, outputMint, amountRaw, this.owner);
      const tx = VersionedTransaction.deserialize(J.b64ToBytes(o.txB64));
      const signed = await this.signer.sign(tx);
      submitted = true;
      const r = await J.execute(o.api, J.bytesToB64(signed.serialize()), o.requestId);
      return { sig: r.signature, outRaw: r.outRaw ?? o.outAmount, via: 'Jupiter ' + o.api };
    } catch (e) {
      if (submitted) throw e; // la transaction a pu partir : ne jamais doubler l'ordre
      firstErr = e;
    }
    try {
      const q = await this.jup.quote(inputMint, outputMint, amountRaw, this.s.slippageBps);
      const { swapTransaction, lastValidBlockHeight } = await this.jup.swapTx(q, this.owner, prioLamports);
      const tx = VersionedTransaction.deserialize(J.b64ToBytes(swapTransaction));
      const sig = await this.signer.send(tx, this.rpc, lastValidBlockHeight);
      return { sig, outRaw: q.outAmount, via: 'Jupiter v1 + RPC' };
    } catch (e) {
      throw new Error(`${firstErr.message} | secours : ${e.message}`);
    }
  }

  async buy(mint, sol, price, { dex, urgent = false } = {}) {
    const prio = priorityLamports(this.s, sol, urgent);
    if (this.usePump(mint, dex)) {
      let submitted = false;
      try {
        const { tx, lastValid } = await this.pumpTx('buy', mint, sol, true, prio);
        submitted = true; // à partir d'ici l'ordre a pu partir : jamais de second achat en secours
        const sig = await this.signer.send(tx, this.rpc, lastValid);
        let raw = 0n;
        for (let i = 0; i < 8 && raw === 0n; i++) { raw = await this.freshTokenRaw(mint); if (raw === 0n) await sleep(600); }
        // Achat confirmé mais solde pas encore visible : estimation au prix payé (pump.fun : 6 décimales), corrigée à la vente.
        if (raw === 0n && price > 0) raw = BigInt(Math.floor((sol / price) * 0.97 * 1e6));
        return { sig, tokenRaw: raw, via: 'pump.fun (PumpPortal)' };
      } catch (e) {
        if (submitted) throw e;
        // « pump.fun seulement » : on achète sur pump.fun ou pas du tout (les ventes gardent Jupiter en secours pour toujours pouvoir sortir)
        if (this.s.pumpOnly !== false) throw new Error(`achat pump.fun impossible : ${e.message}`);
        // PumpPortal indisponible : Jupiter prend le relais
        const r = await this.jupBuy(mint, sol, prio).catch(e2 => { throw new Error(`${e.message} | Jupiter : ${e2.message}`); });
        return { ...r, via: `${r.via} (PumpPortal : ${e.message})` };
      }
    }
    if (this.s.pumpOnly !== false && chainOfMint(mint) === 'solana') throw new Error('pas un memecoin pump.fun : achat refusé (réglage « pump.fun seulement »)');
    return this.jupBuy(mint, sol, prio);
  }

  async jupBuy(mint, sol, prio) {
    const lamports = Math.floor(sol * LAMPORTS_PER_SOL);
    const { sig, outRaw, via } = await this.swap(SOL_MINT, mint, lamports, prio);
    let raw = outRaw != null ? BigInt(outRaw) : 0n;
    if (raw === 0n) {
      for (let i = 0; i < 5 && raw === 0n; i++) {
        raw = await this.tokenRaw(mint).catch(() => 0n);
        if (raw === 0n) await sleep(1200);
      }
    }
    return { sig, tokenRaw: raw, via };
  }

  async sell(mint, pct, price, { dex, stake, urgent = false } = {}) {
    const prio = priorityLamports(this.s, stake, urgent);
    if (this.usePump(mint, dex)) {
      // Solde du token, solde SOL et transaction demandés en même temps : la vente part au plus vite.
      const builtP = this.pumpTx('sell', mint, `${Math.min(100, Math.max(1, Math.round(pct)))}%`, false, prio);
      builtP.catch(() => {});
      const [held, before] = await Promise.all([this.freshTokenRaw(mint), this.rpc.solBalance(this.owner).catch(() => null)]);
      if (held === 0n) return { sig: null, solOut: 0, soldRaw: 0n };
      const amount = pct >= 100 ? held : (held * BigInt(Math.round(pct * 100))) / 10000n;
      let submitted = false;
      try {
        const { tx, lastValid } = await builtP;
        submitted = true;
        const sig = await this.signer.send(tx, this.rpc, lastValid);
        const after = await this.rpc.solBalance(this.owner).catch(() => null);
        // SOL reçu = écart de solde (net des frais) ; à défaut, estimation au prix du moment.
        const solOut = before != null && after != null ? Math.max(0, after - before) : price > 0 ? (Number(amount) / 1e6) * price * 0.97 : 0;
        return { sig, solOut, soldRaw: amount, via: 'pump.fun (PumpPortal)' };
      } catch (e) {
        if (submitted) throw e;
        const r = await this.jupSell(mint, held, amount, prio).catch(e2 => { throw new Error(`${e.message} | Jupiter : ${e2.message}`); });
        return { ...r, via: `${r.via} (PumpPortal : ${e.message})` };
      }
    }
    const held = await this.tokenRaw(mint);
    if (held === 0n) return { sig: null, solOut: 0, soldRaw: 0n };
    const amount = pct >= 100 ? held : (held * BigInt(Math.round(pct * 100))) / 10000n;
    return this.jupSell(mint, held, amount, prio);
  }

  async jupSell(mint, held, amount, prio) {
    const { sig, outRaw, via } = await this.swap(mint, SOL_MINT, amount, prio);
    return { sig, solOut: Number(outRaw || 0) / LAMPORTS_PER_SOL, soldRaw: amount, via };
  }

  /**
   * Ferme les comptes VIDES de ce token (Token ou Token-2022) : le dépôt (~0,002 SOL) revient au wallet du bot.
   * Rien n'est fermé s'il reste ne serait-ce qu'une fraction de token. Wallet du bot seulement (Phantom demanderait une validation).
   */
  async closeEmpty(mint) {
    if (this.s.closeAccounts === false || this.signer.kind !== 'bot') return { closed: 0, sol: 0 };
    let accs = [];
    for (let i = 0; i < 4; i++) {          // juste après la vente, le RPC peut encore montrer l'ancien solde
      const r = await this.rpc.call('getTokenAccountsByOwner', [this.owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
      accs = r.value || [];
      if (accs.length && accs.every(a => a.account.data.parsed.info.tokenAmount.amount === '0')) break;
      await sleep(900);
    }
    const empty = accs.filter(a => a.account.data.parsed.info.tokenAmount.amount === '0');
    if (!empty.length) return { closed: 0, sol: 0 };
    const owner = new PublicKey(this.owner);
    const instructions = empty.map(a => new TransactionInstruction({
      programId: new PublicKey(a.account.owner),             // programme Token ou Token-2022
      keys: [
        { pubkey: new PublicKey(a.pubkey), isSigner: false, isWritable: true },   // compte à fermer
        { pubkey: owner, isSigner: false, isWritable: true },                     // le dépôt revient ici
        { pubkey: owner, isSigner: true, isWritable: false },                     // propriétaire
      ],
      data: Uint8Array.of(9),                                  // instruction CloseAccount
    }));
    const { blockhash, lastValidBlockHeight } = await this.rpc.latestBlockhash();
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions }).compileToV0Message());
    const sig = await this.signer.send(tx, this.rpc, lastValidBlockHeight);
    return { closed: empty.length, sol: empty.reduce((a, x) => a + (Number(x.account.lamports) || 0), 0) / LAMPORTS_PER_SOL, sig };
  }

  async withdraw(to, sol) {
    if (!this.kp) throw new Error('Retrait possible uniquement depuis le wallet du bot');
    const dest = new PublicKey(to);
    const bal = await this.rpc.call('getBalance', [this.owner, { commitment: 'confirmed' }]);
    const lamports = sol === 'max' ? bal.value - 10_000 : Math.floor(sol * LAMPORTS_PER_SOL);
    if (lamports <= 0) throw new Error('Solde insuffisant');
    const { blockhash, lastValidBlockHeight } = await this.rpc.latestBlockhash();
    const tx = new Transaction({ feePayer: this.kp.publicKey, blockhash, lastValidBlockHeight })
      .add(SystemProgram.transfer({ fromPubkey: this.kp.publicKey, toPubkey: dest, lamports }));
    tx.sign(this.kp);
    return this.rpc.sendAndConfirm(tx.serialize(), lastValidBlockHeight);
  }
}

/** Trader simulé : mêmes prix DexScreener, slippage et frais estimés. */
export class PaperTrader {
  constructor(settings, state) {
    this.s = settings;
    this.state = state; // { sol, holdings: {mint: units} }
  }
  async balance() { return this.state.sol; }
  fee(stake, urgent = false) { return 0.000005 + priorityLamports(this.s, stake, urgent) / 1e9; }
  async buy(mint, sol, price, { chain = 'solana', urgent = false } = {}) {
    // Comme en réel : frais de transaction + dépôt du compte du token (Solana) à la première prise de position.
    const rent = chain === 'solana' && !this.state.holdings[mint] ? ACCOUNT_RENT_SOL : 0;
    const fee = this.fee(sol, urgent);
    if (this.state.sol < sol + fee + rent) throw new Error('Solde simulé insuffisant');
    this.state.sol -= sol + fee + rent;
    if (rent) (this.state.rent ||= {})[mint] = rent;
    const units = (sol / price) * 0.97; // ~3 % de slippage + frais de pool
    this.state.holdings[mint] = (this.state.holdings[mint] || 0) + units;
    return { sig: 'paper-' + Date.now().toString(36), tokenRaw: units };
  }
  async sell(mint, pct, price, { stake, urgent = false } = {}) {
    const held = this.state.holdings[mint] || 0;
    const units = pct >= 100 ? held : held * pct / 100;
    const solOut = units * price * 0.97 - this.fee(stake, urgent);
    this.state.holdings[mint] = held - units;
    if (this.state.holdings[mint] <= 1e-12) delete this.state.holdings[mint];
    this.state.sol += Math.max(0, solOut);
    return { sig: 'paper-' + Date.now().toString(36), solOut: Math.max(0, solOut), soldRaw: units };
  }
  /** Comme en réel : compte vide fermé → dépôt rendu, moins une transaction. */
  async closeEmpty(mint) {
    const rent = this.state.rent?.[mint];
    if (this.s.closeAccounts === false || !rent || this.state.holdings[mint]) return { closed: 0, sol: 0 };
    delete this.state.rent[mint];
    this.state.sol += rent - CLOSE_TX_SOL;
    return { closed: 1, sol: rent, sig: 'paper-close-' + Date.now().toString(36) };
  }
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Envoi de SOL depuis Phantom (fournisseur injecté) vers le wallet du bot : une validation dans Phantom. */
export async function fundFromPhantom(provider, rpcUrl, from, to, sol) {
  const rpc = new Rpc(rpcUrl);
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
  const tx = new Transaction({ feePayer: new PublicKey(from), blockhash, lastValidBlockHeight })
    .add(SystemProgram.transfer({ fromPubkey: new PublicKey(from), toPubkey: new PublicKey(to), lamports: Math.floor(sol * LAMPORTS_PER_SOL) }));
  const { signature } = await provider.signAndSendTransaction(tx);
  return rpc.confirm(signature, lastValidBlockHeight);
}
