// Flux pump.fun en direct (WebSocket PumpPortal) : chaque nouveau token et chaque migration, à la seconde.
// Fonctionne dans le navigateur (app mobile) comme dans Node 22 (version PC). Optionnel : s'il est coupé, rien ne s'arrête.
export class PumpFeed {
  constructor({ log = () => {}, onCreate = null } = {}) {
    this.log = log;
    this.onCreate = onCreate;     // (m) => void : nom/symbole des nouveaux tokens (narratives sur PC)
    this.status = { state: 'off', total: 0, perMin: 0, migrations: 0 };
    this.tokens = new Map();      // mint -> { t, handed, src }
    this.times = [];
    this.stopped = true;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect(0);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    try { this.ws?.close(); } catch { /* déjà fermé */ }
    this.ws = null;
    this.status.state = 'off';
  }

  connect(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      if (typeof WebSocket === 'undefined') { this.status.state = 'WebSocket absent (Node 22 requis)'; return; }
      let ws;
      try { ws = new WebSocket('wss://pumpportal.fun/api/data'); } catch { this.status.state = 'erreur'; return this.connect(15000); }
      this.ws = ws;
      ws.onopen = () => {
        this.status.state = 'connecté';
        this.retry = 0;
        ws.send(JSON.stringify({ method: 'subscribeNewToken' }));
        ws.send(JSON.stringify({ method: 'subscribeMigration' }));
        this.log('pump.fun en direct : connecté (nouveaux tokens + migrations)', 'ok', 'dex');
      };
      ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (!m?.mint) return;
        const now = Date.now();
        if (m.txType === 'create') {
          this.tokens.set(m.mint, { t: now, handed: false, src: 'pump.fun live' });
          this.status.total++;
          this.times.push(now);
          this.onCreate?.(m);
        } else if (m.txType === 'migrate') {
          // Token qui a fini sa courbe pump.fun : signal de force, on le (ré)injecte en priorité.
          this.tokens.set(m.mint, { t: now, handed: false, src: 'migration pump.fun' });
          this.status.migrations++;
        }
        if (this.tokens.size > 5000) this.tokens.delete(this.tokens.keys().next().value);
      };
      ws.onclose = () => {
        if (this.stopped) return;
        this.status.state = 'reconnexion…';
        this.retry = Math.min(6, (this.retry || 0) + 1);
        this.connect(2000 * 2 ** this.retry);
      };
      ws.onerror = () => { this.status.state = 'injoignable'; };
    }, delay);
  }

  /** Tokens à transmettre au moteur, après ~60 s (le temps que DexScreener les indexe). Chaque token n'est donné qu'une fois. */
  extraTokens(minAgeMs = 60_000) {
    const now = Date.now();
    const out = new Map();
    this.times = this.times.filter(t => now - t < 60_000);
    this.status.perMin = this.times.length;
    for (const [mint, x] of this.tokens) {
      if (!x.handed && now - x.t >= minAgeMs) { x.handed = true; out.set(mint, x.src); }
    }
    return out;
  }
}
