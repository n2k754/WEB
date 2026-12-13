// Moteur du bot : découverte → analyse → achat → suivi → vente (TP / SL / trailing / anti-rug).
import { discoverTokens, fetchPairs, priceInSol, solUsd } from './dex.js';
import { marketCheck, safetyCheck, exitDecision } from './risk.js';
import { Rpc, LiveTrader, PaperTrader } from './trader.js';
import { rugcheckSummary } from './services.js';
import { tokenInfo, configureJupiter } from './jupiter.js';

const STATE_KEY = 'rs.state.v1';
const today = () => new Date().toISOString().slice(0, 10);

export function loadState() {
  let st;
  try { st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch { st = null; }
  st ||= {};
  st.positions ||= [];
  st.trades ||= [];
  st.paper ||= null;
  st.blacklist ||= [];
  if (st.day !== today()) { st.day = today(); st.dayPnl = 0; }
  return st;
}

export class Engine {
  /**
   * hooks (optionnels, utilisés par la version PC) :
   *  - extraTokens() → Map(mint → source) : flux supplémentaires (ex. pump.fun en direct) ;
   *  - scoreBoost(pair, m) → { bonus, tags, theme } : bonus de narrative/actualité.
   */
  constructor({ settings, signer, onUpdate, onLog, onTrade, hooks = {} }) {
    this.hooks = hooks;
    this.stats = { analyzed: 0, filtered: 0, candidates: 0, checked: 0, rejected: 0, bought: 0, scanMs: 0, checkMs: 0 };
    this.s = settings;
    configureJupiter(settings);
    this.signer = signer; // keypairSigner (bot) ou phantomSigner, null en simulation
    this.onUpdate = onUpdate || (() => {});
    this.onLog = onLog || (() => {});
    this.onTrade = onTrade || (() => {});
    this.state = loadState();
    if (!this.state.paper) this.resetPaper();
    this.rpc = new Rpc(settings.rpcUrl);
    this.watch = new Map();      // mint -> { src, firstSeen, nextCheck }
    this.radar = [];             // dernières analyses
    this.blacklist = new Set(this.state.blacklist);
    this.running = false;
    this.busy = new Set();
    this.balance = null;
    this.lastScan = null;
    this.alive = true;
    this.timers = {};
    this.makeTrader();
    this.ensureMonitor(); // reprend la surveillance des positions ouvertes (ex. après rechargement)
  }

  /** Arrête définitivement ce moteur (remplacé par un nouveau). */
  dispose() {
    this.alive = false;
    this.running = false;
    Object.values(this.timers).forEach(clearTimeout);
    this.timers = {};
  }

  makeTrader() {
    this.trader = this.s.mode === 'live'
      ? (this.signer ? new LiveTrader(this.s, this.signer) : null)
      : new PaperTrader(this.s, this.state.paper);
  }

  resetPaper() {
    this.state.paper = { sol: Number(this.s.paperStartSol) || 1, holdings: {} };
    this.state.positions = this.state.positions.filter(p => p.mode !== 'paper');
    this.save();
  }

  save() {
    this.state.blacklist = [...(this.blacklist || [])].slice(-2000);
    localStorage.setItem(STATE_KEY, JSON.stringify(this.state));
  }

  /** svc : 'bot' | 'dex' | 'rug' | 'phantom' | 'tv' — sert à l'affichage par service. */
  log(msg, level = 'info', svc = 'bot') { this.onLog({ t: Date.now(), msg, level, svc }); }

  get positions() { return this.state.positions.filter(p => p.mode === this.s.mode && p.open); }

  // ------------------------------------------------------------------ cycle de vie
  async start() {
    if (this.running) return;
    if (this.s.mode === 'live' && !this.trader) throw new Error(this.s.signer === 'phantom' ? 'Connecte Phantom pour trader en réel' : 'Déverrouille le wallet du bot pour trader en réel');
    if (this.state.day !== today()) { this.state.day = today(); this.state.dayPnl = 0; }
    this.running = true;
    this.log(`Bot démarré (${this.s.mode === 'live' ? 'RÉEL' : 'simulation'})`, 'ok');
    this.loop('scan', () => this.scan(), Math.max(5, Number(this.s.scanSec) || 10) * 1000, () => this.running);
    this.ensureMonitor();
    await this.refreshBalance();
  }

  /** Stoppe les nouveaux achats. Les positions ouvertes restent surveillées et vendues selon les règles. */
  stop(reason = 'arrêt manuel') {
    if (!this.running) return;
    this.running = false;
    clearTimeout(this.timers.scan); delete this.timers.scan;
    this.log(`Bot arrêté : ${reason}${this.positions.length ? ' — les positions ouvertes restent surveillées' : ''}`, 'warn');
    this.onUpdate();
  }

  /** Surveillance des positions : tourne tant qu'il y a des positions, que le bot soit actif ou non. */
  ensureMonitor() {
    if (this.timers.monitor || !this.trader || !this.positions.length) return;
    this.loop('monitor', () => this.monitor(), Math.max(2, Number(this.s.pollSec) || 3) * 1000, () => this.positions.length > 0);
  }

  get monitoring() { return !!this.timers.monitor; }

  loop(name, fn, every, keepGoing) {
    if (this.timers[name]) return; // jamais deux boucles du même nom
    const tick = async () => {
      if (!this.alive || !keepGoing()) { delete this.timers[name]; return; }
      try { await fn(); } catch (e) { this.log(`${name === 'scan' ? 'Scan' : 'Suivi'} : ${e.message}`, 'err', 'dex'); }
      if (this.alive && keepGoing()) this.timers[name] = setTimeout(tick, every);
      else delete this.timers[name];
      this.onUpdate();
    };
    this.timers[name] = setTimeout(tick, 0);
  }

  async refreshBalance() {
    try { this.balance = this.trader ? await this.trader.balance() : null; } catch (e) { this.log(`solde : ${e.message}`, 'err', this.signer?.kind === 'phantom' ? 'phantom' : 'bot'); }
    this.onUpdate();
  }

  // ------------------------------------------------------------------ scan / entrée
  async scan() {
    const s = this.s;
    const t0 = Date.now();
    const { tokens, errors } = await discoverTokens({ useGecko: s.useGecko });
    errors.forEach(e => this.log(`Source indisponible — ${e}`, 'warn', 'dex'));
    for (const [mint, src] of this.hooks.extraTokens?.() || []) if (!tokens.has(mint)) tokens.set(mint, src);
    const now = Date.now();
    for (const [mint, src] of tokens) {
      if (!this.watch.has(mint) && !this.blacklist.has(mint)) this.watch.set(mint, { src, firstSeen: now, nextCheck: 0, checks: 0 });
    }
    // Purge : vieux tokens et liste trop longue
    const watchMax = Number(s.watchMax) || 150;
    for (const [mint, w] of this.watch) if (now - w.firstSeen > (s.ageMaxMin + 5) * 60000 || w.dead) this.watch.delete(mint);
    while (this.watch.size > watchMax) this.watch.delete(this.watch.keys().next().value);

    // Priorité aux tokens jamais analysés, puis aux plus anciens contrôles.
    const due = [...this.watch].filter(([, w]) => w.nextCheck <= now)
      .sort((a, b) => a[1].checks - b[1].checks || a[1].nextCheck - b[1].nextCheck)
      .map(([m]) => m).slice(0, Number(s.scanBatch) || 90);
    this.lastScan = { t: now, discovered: tokens.size, watching: this.watch.size };
    if (!due.length) return;

    const pairs = await fetchPairs(due);
    const sol = await solUsd();
    const candidates = [];
    let passed = 0;
    for (const mint of due) {
      const pair = pairs.get(mint);
      const w = this.watch.get(mint);
      w.checks++;
      if (!pair) { w.nextCheck = now + 30_000; if (w.checks > 8) w.dead = true; continue; }
      const m = marketCheck(pair, s, now);
      const boost = this.hooks.scoreBoost?.(pair, m);
      if (boost?.bonus) { m.score = Math.min(100, m.score + boost.bonus); m.reasons.push(...boost.tags); }
      m.theme = boost?.theme || null;
      this.stats.analyzed++;
      this.pushRadar({ mint, pair, src: w.src, ...m, stage: m.pass ? 'candidat' : 'filtré' });
      if (m.pass) passed++;
      if (m.pass && m.score >= s.minScore) candidates.push({ mint, pair, m });
      else {
        this.stats.filtered++;
        w.nextCheck = now + 20_000; // ré-analyse plus tard (volume/âge évoluent)
        // Token mort (plus de 10 min, quasi aucun volume) : on arrête de le suivre.
        if (m.ageMin > 10 && (pair.volume?.m5 || 0) < 100 && w.checks > 3) w.dead = true;
      }
    }
    this.stats.candidates += candidates.length;
    this.stats.scanMs = Date.now() - t0;

    this.log(`Scan : ${tokens.size} tokens découverts, ${due.length} analysés, ${passed} passent les filtres, ${candidates.length} candidat${candidates.length > 1 ? 's' : ''}`, 'info', 'dex');
    candidates.sort((a, b) => b.m.score - a.m.score);
    // Contrôles anti-rug en parallèle (par lots), puis achats dans l'ordre du score.
    const par = Math.max(1, Number(s.parallelChecks) || 1);
    const queue = candidates.filter(c => !this.positions.some(p => p.mint === c.mint) && !this.busy.has(c.mint));
    while (queue.length && this.running) {
      if (this.positions.length >= s.maxPositions) break;
      if (-this.state.dayPnl >= s.dailyLossLimitSol) { this.stop('perte max du jour atteinte'); break; }
      const batch = queue.splice(0, par);
      const tc = Date.now();
      const checks = await Promise.all(batch.map(c =>
        safetyCheck({ pair: c.pair, s, rpc: this.rpc, tokenInfo, rugcheck: rugcheckSummary }).catch(e => ({ pass: false, definitive: false, fails: [e.message], reasons: [], sources: [] }))));
      this.stats.checkMs = Math.round((Date.now() - tc) / batch.length);
      for (let i = 0; i < batch.length; i++) {
        if (!this.running || this.positions.length >= s.maxPositions) break;
        await this.tryEnter(batch[i], sol, checks[i]);
      }
    }
  }

  async tryEnter({ mint, pair, m }, solUsdPrice, preChecked = null) {
    const s = this.s;
    const sym = pair.baseToken.symbol;
    const sc = preChecked || await safetyCheck({ pair, s, rpc: this.rpc, tokenInfo, rugcheck: rugcheckSummary });
    this.stats.checked++;
    if (sc.rugcheck) this.log(`${sc.rugcheck.pass ? '✓' : '✗'} ${sym} : ${sc.rugcheck.label}`, sc.rugcheck.pass ? 'ok' : 'warn', 'rug');
    if (!sc.pass) {
      this.stats.rejected++;
      if (sc.definitive) { this.blacklist.add(mint); this.watch.delete(mint); }
      else if (this.watch.get(mint)) this.watch.get(mint).nextCheck = Date.now() + 45_000; // réessai plus tard
      this.pushRadar({ mint, pair, ...m, fails: [...m.fails, ...sc.fails], reasons: [...m.reasons, ...sc.reasons], stage: sc.definitive ? 'anti-rug ✗' : 'vérif en attente' });
      this.log(`✗ ${sym} ${sc.definitive ? 'rejeté' : 'mis en attente'} : ${sc.fails.join(', ')}`, sc.definitive ? 'info' : 'warn');
      return;
    }
    this.pushRadar({ mint, pair, ...m, reasons: [...m.reasons, ...sc.reasons], stage: 'acheté' });
    const bal = await this.trader.balance();
    this.balance = bal;
    if (bal - s.reserveSol < s.tradeSol) {
      this.log(`Fonds insuffisants (${bal.toFixed(3)} SOL) — alimente le wallet depuis Phantom`, 'warn', 'phantom');
      if (this.watch.get(mint)) this.watch.get(mint).nextCheck = Date.now() + 30_000;
      return;
    }
    this.log(`→ Achat ${sym} score ${m.score} · anti-rug ${sc.sources.join('+') || '—'} (${[...m.reasons, ...sc.reasons].join(' · ')})`, 'ok');
    await this.openPosition(pair, priceInSol(pair, solUsdPrice), sc.decimals);
  }

  /** Achat manuel depuis l'onglet Marché (mêmes sorties automatiques ensuite). */
  async manualBuy(pair, sol = this.s.tradeSol) {
    if (!this.trader) throw new Error(this.s.mode === 'live' ? 'Déverrouille le wallet (onglet Wallet)' : 'Simulation indisponible');
    const mint = pair.baseToken.address;
    if (this.positions.some(p => p.mint === mint) || this.busy.has(mint)) throw new Error('Position déjà ouverte sur ce token');
    const bal = await this.trader.balance();
    if (bal - this.s.reserveSol < sol) throw new Error(`Fonds insuffisants (${bal.toFixed(3)} SOL)`);
    this.log(`→ Achat manuel ${pair.baseToken.symbol} : ${sol} SOL`, 'ok');
    const ok = await this.openPosition(pair, priceInSol(pair, await solUsd()), null, sol);
    if (!ok) throw new Error('Achat échoué (voir les actions)');
  }

  /** Décimales d'un token, sans jamais échouer (l'achat est déjà fait à ce stade). */
  async decimalsOf(mint) {
    try { const d = (await tokenInfo(mint)).decimals; if (Number.isInteger(d)) return d; } catch { /* suivant */ }
    try { const d = (await this.rpc.call('getAccountInfo', [mint, { encoding: 'jsonParsed' }]))?.value?.data?.parsed?.info?.decimals; if (Number.isInteger(d)) return d; } catch { /* suivant */ }
    return 6; // pump.fun et la plupart des memecoins Solana
  }

  async openPosition(pair, price, decimals, sol = this.s.tradeSol) {
    const s = this.s;
    const mint = pair.baseToken.address;
    const sym = pair.baseToken.symbol;
    if (!(price > 0) || this.busy.has(mint)) return false;
    this.busy.add(mint);
    if (this.signer?.kind === 'phantom' && s.mode === 'live') this.log(`Valide l’achat de ${sym} dans Phantom…`, 'warn', 'phantom');
    try {
      const r = await this.trader.buy(mint, sol, price);
      if (s.mode === 'live' && decimals == null) decimals = await this.decimalsOf(mint);
      const units = s.mode === 'live' ? Number(r.tokenRaw) / 10 ** decimals : r.tokenRaw;
      const entryPrice = sol / units; // inclut slippage et frais réels
      const pos = {
        id: Date.now().toString(36), mode: s.mode, open: true, mint, sym,
        name: pair.baseToken.name, url: pair.url, pairAddress: pair.pairAddress, dexId: pair.dexId,
        decimals, units, solIn: sol, solOut: 0, entryPrice, peakPrice: entryPrice,
        lastPrice: price, entryLiq: pair.liquidity?.usd || null, openedAt: Date.now(), tp1Done: false,
        buySig: r.sig, sells: [],
      };
      pos.theme = this.radar.find(r => r.mint === mint)?.theme || null;
      this.state.positions.push(pos);
      this.stats.bought++;
      this.blacklist.add(mint); this.watch.delete(mint);
      this.save();
      this.ensureMonitor();
      this.onTrade({ side: 'buy', pos });
      this.log(`✓ Acheté ${sym} : ${sol} SOL${r.via ? ' via ' + r.via : ''} (${String(r.sig).slice(0, 10)}…)`, 'ok', s.mode === 'live' && this.signer?.kind === 'phantom' ? 'phantom' : 'bot');
      this.log(`Graphique ${sym} prêt (touche la position)`, 'info', 'tv');
      return true;
    } catch (e) {
      this.log(`Achat ${sym} échoué : ${e.message}`, 'err');
      return false;
    } finally {
      this.busy.delete(mint);
      this.refreshBalance();
    }
  }

  // ------------------------------------------------------------------ suivi / sortie
  async monitor() {
    const open = this.positions;
    if (!open.length) return;
    const pairs = await fetchPairs(open.map(p => p.mint));
    const sol = await solUsd();
    this.dexTicks = (this.dexTicks || 0) + 1;
    for (const pos of open) {
      const pair = pairs.get(pos.mint);
      if (!pair || this.busy.has(pos.mint)) continue;
      const price = priceInSol(pair, sol);
      if (!(price > 0)) continue;
      pos.peakPrice = Math.max(pos.peakPrice, price);
      pos.pnlPct = (price / pos.entryPrice - 1) * 100;
      pos.valueSol = pos.units * price;
      const d = exitDecision(pos, pair, price, this.s);
      pos.lastPrice = price;
      pos.liq = pair.liquidity?.usd ?? null;
      if (d) await this.exit(pos, d, price);
    }
    this.save();
  }

  async exit(pos, d, price) {
    if (this.busy.has(pos.mint)) return;
    this.busy.add(pos.mint);
    this.log(`← Vente ${d.pct}% ${pos.sym} : ${d.reason}`, d.urgent ? 'err' : 'info', d.urgent && /RUG/.test(d.reason) ? 'rug' : 'bot');
    if (this.signer?.kind === 'phantom' && this.s.mode === 'live') this.log(`Valide la vente de ${pos.sym} dans Phantom…`, 'warn', 'phantom');
    try {
      const r = await this.trader.sell(pos.mint, d.pct, price);
      pos.solOut += r.solOut;
      pos.units = d.pct >= 100 ? 0 : pos.units * (1 - d.pct / 100);
      pos.sells.push({ t: Date.now(), pct: d.pct, reason: d.reason, sol: r.solOut, sig: r.sig });
      if (d.tp1) pos.tp1Done = true;
      if (d.pct >= 100 || r.soldRaw === 0n) this.close(pos, d.reason);
      this.onTrade({ side: 'sell', pos, reason: d.reason });
    } catch (e) {
      this.log(`Vente ${pos.sym} échouée : ${e.message} — nouvel essai au prochain tick`, 'err');
    } finally {
      this.busy.delete(pos.mint);
      this.save();
      this.refreshBalance();
    }
  }

  close(pos, reason) {
    pos.open = false;
    pos.closedAt = Date.now();
    pos.closeReason = reason;
    pos.pnlSol = pos.solOut - pos.solIn;
    this.state.dayPnl = (this.state.dayPnl || 0) + pos.pnlSol;
    this.state.trades.unshift({ ...pos });
    this.state.trades = this.state.trades.slice(0, 300);
    this.state.positions = this.state.positions.filter(p => p !== pos);
    this.log(`Position ${pos.sym} fermée : ${pos.pnlSol >= 0 ? '+' : ''}${pos.pnlSol.toFixed(4)} SOL (${reason})`, pos.pnlSol >= 0 ? 'ok' : 'warn');
    if (-this.state.dayPnl >= this.s.dailyLossLimitSol && this.running) this.stop('perte max du jour atteinte');
  }

  async panicSellAll() {
    const sol = await solUsd();
    const pairs = await fetchPairs(this.positions.map(p => p.mint)).catch(() => new Map());
    for (const pos of this.positions) {
      const pair = pairs.get(pos.mint);
      await this.exit(pos, { pct: 100, reason: 'vente manuelle', urgent: true }, pair ? priceInSol(pair, sol) : pos.lastPrice);
    }
  }

  pushRadar(entry) {
    this.radar = [{ ...entry, t: Date.now() }, ...this.radar.filter(r => r.mint !== entry.mint)].slice(0, 60);
  }
}
