import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => [], text: async () => '[]' }); // aucun vrai réseau
const { createApp } = await import('../server/server.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
// client HTTP minimal (fetch est remplacé par un faux réseau pour le bot)
const req = (port, p, { method = 'GET', body, token } = {}) => new Promise((ok, ko) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const r = http.request({ hostname: '127.0.0.1', port, path: p, method, headers }, res => { let s = ''; res.on('data', c => s += c); res.on('end', () => ok({ status: res.statusCode, text: s, json: () => JSON.parse(s) })); });
  r.on('error', ko); if (body) r.write(JSON.stringify(body)); r.end();
});
const call = (app, p, { method = 'GET', body, token = app.token } = {}) => req(app.port, p, { method, body, token });

test('serveur : page, santé, authentification', async () => {
  const dir = tmp();
  const app = await createApp({ dataDir: dir, token: 'secret', port: 0, host: '127.0.0.1' });
  try {
    const page = await req(app.port, '/');
    assert.equal(page.status, 200); assert.match(page.text, /RugSniper/);
    assert.equal((await req(app.port, '/health')).status, 200);
    assert.equal((await call(app, '/api/state', { token: 'mauvais' })).status, 401);
    const st = await call(app, '/api/state');
    assert.equal(st.status, 200);
    const d = st.json();
    assert.equal(d.running, false); assert.equal(d.mode, 'simulation');
    assert.ok(Array.isArray(d.positions) && d.gate && d.funnel);
  } finally { await app.close(); }
});

test('serveur : démarrer / arrêter, simulation forcée, réglages filtrés', async () => {
  const dir = tmp();
  const app = await createApp({ dataDir: dir, token: 't', port: 0, host: '127.0.0.1' });
  try {
    assert.equal((await call(app, '/api/start', { method: 'POST', body: {} })).json().running, true);
    const r = await call(app, '/api/settings', { method: 'POST', body: { tradeSol: 0.02, mode: 'live', inconnu: 1, minScore: 'x' } });
    const j = r.json();
    assert.equal(app.settings.tradeSol, 0.02);
    assert.equal(app.settings.mode, 'paper', 'le mode réel est impossible à distance');
    assert.deepEqual(j.rejected.sort(), ['inconnu', 'minScore', 'mode']);
    assert.equal((await call(app, '/api/stop', { method: 'POST', body: {} })).json().running, false);
  } finally { await app.close(); }
});

test('serveur : l’état survit à un redémarrage et le bot reprend tout seul', async () => {
  const dir = tmp();
  let app = await createApp({ dataDir: dir, token: 't', port: 0, host: '127.0.0.1' });
  await call(app, '/api/settings', { method: 'POST', body: { tradeSol: 0.033 } });
  await call(app, '/api/start', { method: 'POST', body: {} });
  await app.close();
  assert.ok(fs.existsSync(path.join(dir, 'storage.json')));
  app = await createApp({ dataDir: dir, token: 't', port: 0, host: '127.0.0.1' });
  try {
    assert.equal(app.settings.tradeSol, 0.033);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(app.engine.running, true, 'reprise automatique après redémarrage');
  } finally { await app.close(); }
});
