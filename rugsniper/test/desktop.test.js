import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

const PORT = 17000 + Math.floor(Math.random() * 2000);
const req = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: PORT, path, method, headers }, res => {
    let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
  });
  r.on('error', reject); if (body) r.write(body); r.end();
});

test('serveur PC : tableau de bord, état, actions protégées', { timeout: 30000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'rs-pc-'));
  const child = spawn(process.execPath, ['desktop/server.js'], {
    env: { ...process.env, PORT: String(PORT), RUGSNIPER_DATA: data, RUGSNIPER_OFFLINE: '1', RUGSNIPER_NO_AUTOSTART: '1' }, stdio: 'pipe',
  });
  try {
    await new Promise((res, rej) => {
      child.stdout.on('data', d => String(d).includes('lancé') && res());
      child.on('exit', c => rej(new Error(`serveur arrêté (${c})`)));
    });
    const page = await req('/');
    assert.equal(page.status, 200);
    assert.match(page.body, /RÉSEAU NEURONAL/);
    assert.equal((await req('/dash.js')).status, 200);
    assert.equal((await req('/../package.json')).status, 404);

    const st = JSON.parse((await req('/api/state')).body);
    assert.equal(st.mode, 'paper');
    assert.equal(st.running, false);
    assert.ok(st.fields.length > 3 && st.themes.length >= 10);
    assert.equal(st.wallet.exists, false);

    // Autre site / autre hôte : refusé
    assert.equal((await req('/api/state', { headers: { host: 'evil.example' } })).status, 403);
    assert.equal((await req('/api/stop', { method: 'POST' })).status, 403);

    const H = { 'x-rugsniper': '1', 'content-type': 'application/json' };
    const bad = await req('/api/mode', { method: 'POST', headers: H, body: '{"mode":"live"}' });
    assert.equal(bad.status, 400);                                  // pas de wallet → pas de mode réel
    const ok = await req('/api/settings', { method: 'POST', headers: H, body: JSON.stringify({ values: { tradeSol: '0.02', mode: 'live', evil: 1 } }) });
    assert.equal(ok.status, 200);
    const st2 = JSON.parse((await req('/api/state')).body);
    assert.equal(st2.settings.tradeSol, 0.02);
    assert.equal(st2.settings.mode, 'paper');                      // non modifiable par les réglages
    assert.equal(st2.settings.evil, undefined);
  } finally {
    child.kill();
    rmSync(data, { recursive: true, force: true });
  }
});
