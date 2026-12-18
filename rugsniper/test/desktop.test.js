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
    assert.match(page.body, /sniper\.js/);                         // tableau de bord Sniper par défaut
    assert.match((await req('/cerveau')).body, /le cerveau du bot/);
    const mod = await req('/src/sniperview.js');                     // module partagé avec l'app mobile
    assert.equal(mod.status, 200); assert.match(mod.body, /mountSniper/);
    assert.equal((await req('/src/series.js')).status, 200);
    assert.equal((await req('/src/../data/wallet.json')).status, 404);
    assert.equal((await req('/src/x/../../desktop/server.js')).status, 404);
    assert.equal((await req('/cerveau.js')).status, 200);
    const expert = await req('/expert');
    assert.match(expert.body, /RÉSEAU NEURONAL/);                  // tableau de bord complet
    assert.equal((await req('/dash.js')).status, 200);
    assert.equal((await req('/../package.json')).status, 404);

    const st = JSON.parse((await req('/api/state')).body);
    assert.equal(st.mode, 'paper');
    assert.equal(st.running, false);
    assert.ok(st.fields.length > 3 && st.themes.length >= 10);
    assert.equal(st.wallet.exists, false);
    assert.equal(st.pnl.total, 0); assert.ok(Array.isArray(st.equityLive)); assert.ok(st.equityNow > 0);   // wallet et PnL en direct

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

    // Choix du marché (vue cerveau) : un seul moteur à la fois
    const post = (name, body) => req(`/api/${name}`, { method: 'POST', headers: H, body: JSON.stringify(body) });
    const state = async () => JSON.parse((await req('/api/state')).body);
    assert.deepEqual((await state()).market, { id: 'sol', on: false });
    assert.equal((await post('market', { id: 'lune' })).status, 400);
    assert.equal((await post('settings', { values: { market: 'forex' } })).status, 200);
    assert.equal((await state()).market.id, 'sol');                // pas via les réglages
    assert.equal((await post('market', { id: 'forex' })).status, 200);
    let s3 = await state();
    assert.deepEqual(s3.market, { id: 'forex', on: false });
    assert.equal(s3.settings.dsOn, false);
    assert.equal((await post('power', { on: true })).status, 200);
    s3 = await state();
    assert.equal(s3.market.on, true);
    assert.equal(s3.settings.dsOn, true);
    assert.equal(s3.settings.stocksOn, false);
    assert.equal((await post('power', { on: false })).status, 200);
    assert.equal((await post('market', { id: 'multi' })).status, 200);
    s3 = await state();
    assert.equal(s3.settings.chain_base, true);
    assert.equal(s3.settings.dsOn, false);
    assert.equal((await post('market', { id: 'stocks' })).status, 200);
    assert.equal((await post('power', { on: true })).status, 200);
    s3 = await state();
    assert.deepEqual(s3.market, { id: 'stocks', on: true });
    assert.equal((await post('market', { id: 'sol' })).status, 200);   // marché en marche → le nouveau démarre aussi
    s3 = await state();
    assert.equal(s3.settings.stocksOn, false);
    assert.equal(s3.settings.chain_base, false);
    assert.equal(s3.settings.chain_solana, true);
    assert.equal(s3.market.id, 'sol');
    assert.equal(s3.market.on, true);
    await post('stop', {});
  } finally {
    child.kill();
    rmSync(data, { recursive: true, force: true });
  }
});
