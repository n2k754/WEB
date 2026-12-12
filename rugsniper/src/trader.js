// Exécution des ordres : Jupiter (agrégateur, route aussi pump.fun / PumpSwap / Raydium / Meteora)
// signé localement avec la clé du bot puis envoyé au RPC Solana. Mode « paper » = simulation.
import { VersionedTransaction, SystemProgram, Transaction, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { SOL_MINT } from './config.js';

export class Rpc {
  constructor(url) { this.url = url; this.id = 0; }
  async call(method, params = []) {
    const r = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
    });
    if (r.status === 429) throw new Error('RPC limité (429) : mets un RPC Helius dans Réglages');
    const j = await r.json();
    if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
    return j.result;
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
    while (Date.now() - start < timeoutMs) {
      await sleep(1500);
      const st = (await this.call('getSignatureStatuses', [[sig]])).value[0];
      if (st?.err) throw new Error(`Transaction échouée ${JSON.stringify(st.err)} (${sig})`);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
      if (lastValidBlockHeight) {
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
  async send(tx, rpc, lastValid) { tx.sign([kp]); return rpc.sendAndConfirm(tx.serialize(), lastValid); },
});
export const phantomSigner = (provider, owner) => ({
  kind: 'phantom', owner,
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
  }
  balance() { return this.rpc.solBalance(this.owner); }

  async swap(inputMint, outputMint, amountRaw) {
    const q = await this.jup.quote(inputMint, outputMint, amountRaw, this.s.slippageBps);
    const { swapTransaction, lastValidBlockHeight } = await this.jup.swapTx(q, this.owner, this.s.priorityMaxLamports);
    const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(swapTransaction), c => c.charCodeAt(0)));
    const sig = await this.signer.send(tx, this.rpc, lastValidBlockHeight);
    return { sig, quote: q };
  }

  async buy(mint, sol) {
    const lamports = Math.floor(sol * LAMPORTS_PER_SOL);
    const { sig, quote } = await this.swap(SOL_MINT, mint, lamports);
    // Solde réel reçu (le quote n'est qu'une estimation)
    let raw = 0n;
    for (let i = 0; i < 5 && raw === 0n; i++) {
      raw = await this.rpc.tokenBalanceRaw(this.owner, mint).catch(() => 0n);
      if (raw === 0n) await sleep(1200);
    }
    if (raw === 0n) raw = BigInt(quote.outAmount);
    return { sig, tokenRaw: raw };
  }

  async sell(mint, pct) {
    const held = await this.rpc.tokenBalanceRaw(this.owner, mint);
    if (held === 0n) return { sig: null, solOut: 0, soldRaw: 0n };
    const amount = pct >= 100 ? held : (held * BigInt(Math.round(pct * 100))) / 10000n;
    const { sig, quote } = await this.swap(mint, SOL_MINT, amount);
    return { sig, solOut: Number(quote.outAmount) / LAMPORTS_PER_SOL, soldRaw: amount };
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
  fee() { return 0.000005 + this.s.priorityMaxLamports / 2 / LAMPORTS_PER_SOL; }
  async buy(mint, sol, price) {
    if (this.state.sol < sol + this.fee()) throw new Error('Solde simulé insuffisant');
    this.state.sol -= sol + this.fee();
    const units = (sol / price) * 0.97; // ~3 % de slippage + frais de pool
    this.state.holdings[mint] = (this.state.holdings[mint] || 0) + units;
    return { sig: 'paper-' + Date.now().toString(36), tokenRaw: units };
  }
  async sell(mint, pct, price) {
    const held = this.state.holdings[mint] || 0;
    const units = pct >= 100 ? held : held * pct / 100;
    const solOut = units * price * 0.97 - this.fee();
    this.state.holdings[mint] = held - units;
    if (this.state.holdings[mint] <= 1e-12) delete this.state.holdings[mint];
    this.state.sol += Math.max(0, solOut);
    return { sig: 'paper-' + Date.now().toString(36), solOut: Math.max(0, solOut), soldRaw: units };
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
