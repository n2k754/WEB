// RugSniper serveur : le même cerveau que l'app, mais en continu 24 h/24 (téléphone éteint).
// SIMULATION UNIQUEMENT : aucune clé privée n'est jamais chargée sur le serveur.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DASHBOARD_HTML } from './dashboard.js';

/** localStorage de remplacement : un fichier JSON (écriture différée + atomique) dans DATA_DIR. */
function makeStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'storage.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = {}; }
  let timer = null;
  const flush = () => {
    clearTimeout(timer); timer = null;
    try { fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('écriture disque :', e.message); }
  };
  return {
    flush,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); if (!timer) timer = setTimeout(flush, 1500); },
    removeItem: k => { delete data[k]; if (!timer) timer = setTimeout(flush, 1500); },
  };
}

const LOCKED = new Set(['mode', 'signer', 'settingsVersion', 'phantomAddress']); // jamais modifiables à distance

export async function createApp({ dataDir = process.env.DATA_DIR || './data', token = process.env.TOKEN, port = Number(process.env.PORT) || 8080, host = '0.0.0.0', startOnBoot = process.env.START_ON_BOOT === '1' } = {}) {
  const storage = makeStorage(dataDir);
  globalThis.localStorage = storage;
  if (!token) { // jeton généré une fois et conservé
    const f = path.join(dataDir, 'token.txt');
    try { token = fs.readFileSync(f, 'utf8').trim(); } catch { token = crypto.randomBytes(18).toString('base64url'); fs.writeFileSync(f, token, { mode: 0o600 }); }
    console.log(`[rugsniper] JETON D'ACCÈS (non défini dans TOKEN) : ${token}`);
  }
  const { loadSettings, saveSettings, DEFAULTS } = await import('../src/config.js');
  const { Engine } = await import('../src/engine.js');
  const { configureChains } = await import('../src/dex.js');
  const { configureJupiter } = await import('../src/jupiter.js');

  const settings = loadSettings();
  settings.mode = 'paper'; settings.signer = null; // simulation seulement, quoi qu'il arrive
  saveSettings(settings);

  let logs = [];
  const addLog = e => { logs = [e, ...logs].slice(0, 150); if (e.level === 'err') console.error('[bot]', e.msg); };
  const engine = new Engine({ settings, signer: null, onUpdate() {}, onLog: addLog, onTrade() {}, onAlert: (k, t, b) => addLog({ t: Date.now(), msg: `${t}${b ? ' — ' + b : ''}`, level: 'warn', svc: 'bot' }) });
  const setRunning = v => { storage.setItem('rs.server.running', v ? '1' : '0'); };

  const snapshot = () => {
    const closed = engine.state.trades.filter(x => x.mode === 'paper');
    const wins = closed.filter(x => x.pnlSol > 0).length;
    const eq = (engine.state.equity.paper || []);
    const step = Math.max(1, Math.floor(eq.length / 120));
    return {
      running: engine.running, mode: 'simulation', now: Date.now(), uptimeS: Math.round(process.uptime()),
      equity: engine.equityNow(), cash: engine.state.paper?.sol ?? null, startSol: settings.paperStartSol,
      dayPnl: engine.dayPnlLive, dayPnlRealized: engine.state.dayPnl || 0,
      positions: engine.positions.map(p => ({ id: p.id, sym: p.sym, chain: p.chain || 'solana', solIn: p.solIn, valueSol: p.valueSol ?? p.solIn, pnlPct: ((p.valueSol ?? p.solIn) / p.solIn - 1) * 100, openedAt: p.openedAt, target: p.plan?.tp2Pct, stop: p.plan?.stopPct })),
      trades: closed.slice(0, 15).map(x => ({ sym: x.sym, chain: x.chain || 'solana', pnlSol: x.pnlSol, pct: x.solIn ? (x.pnlSol / x.solIn) * 100 : 0, reason: x.closeReason, closedAt: x.closedAt })),
      stats: { trades: closed.length, winRate: closed.length ? wins / closed.length : null, totalPnl: closed.reduce((a, x) => a + (x.pnlSol || 0), 0) },
      gate: { pass: engine.gate.pass, blocks: engine.gate.blocks, info: engine.gate.info },
      funnel: engine.funnel, regime: engine.brainCtx().regime.name,
      scan: engine.lastScan ? { watching: engine.lastScan.watching, chains: engine.lastScan.chains, ms: engine.lastScan.ms, t: engine.lastScan.t } : null,
      curve: eq.filter((_, i) => i % step === 0).map(x => x.v),
      logs: logs.slice(0, 60),
      settings: Object.fromEntries(['paperStartSol', 'tradeSol', 'maxPositions', 'minScore', 'dailyLossLimitSol', 'maxLossTradePct', 'maxTradesPerDay', 'confirmScans', 'maxEntriesPerScan'].map(k => [k, settings[k]])),
    };
  };

  const authed = req => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!m) return false;
    const a = Buffer.from(m[1]), b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const readBody = req => new Promise((ok, ko) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 20_000) { ko(new Error('trop gros')); req.destroy(); } });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ko(e); } });
  });
  let failDelay = 0;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, DASHBOARD_HTML, 'text/html');
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, running: engine.running });
      if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'introuvable' });
      if (!authed(req)) { failDelay = Math.min(failDelay + 250, 3000); await new Promise(r => setTimeout(r, failDelay)); return send(res, 401, { error: 'jeton invalide' }); }
      failDelay = 0;
      if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, snapshot());
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode' });
      if (url.pathname === '/api/start') { await engine.start(); setRunning(true); return send(res, 200, snapshot()); }
      if (url.pathname === '/api/stop') { engine.stop(); setRunning(false); return send(res, 200, snapshot()); }
      if (url.pathname === '/api/panic') { await engine.panicSellAll(); return send(res, 200, snapshot()); }
      if (url.pathname === '/api/settings') {
        const patch = await readBody(req);
        const bad = [];
        for (const [k, v] of Object.entries(patch)) {
          if (LOCKED.has(k) || !(k in DEFAULTS) || typeof v !== typeof DEFAULTS[k] || (typeof v === 'number' && !Number.isFinite(v))) { bad.push(k); continue; }
          settings[k] = v;
        }
        saveSettings(settings); configureChains(settings); configureJupiter(settings);
        return send(res, 200, { ...snapshot(), rejected: bad });
      }
      return send(res, 404, { error: 'introuvable' });
    } catch (e) { send(res, 500, { error: e.message }); }
  });
  await new Promise(r => server.listen(port, host, r));

  if (startOnBoot || storage.getItem('rs.server.running') === '1') {
    engine.start().then(() => setRunning(true)).catch(e => console.error('démarrage :', e.message));
  }
  const close = async () => { engine.stop('arrêt du serveur'); engine.dispose(); engine.save(); storage.flush(); await new Promise(r => server.close(r)); };
  return { server, engine, settings, port: server.address().port, token, close, storage };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const app = await createApp();
  console.log(`[rugsniper] serveur en ligne sur le port ${app.port} (simulation) — reprise automatique : ${app.engine.running ? 'oui' : 'non'}`);
  const bye = async () => { await app.close(); process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
