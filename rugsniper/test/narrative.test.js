import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themesOf, computeNarratives, narrativeBoost, parseFeed } from '../src/narrative.js';

const pair = (name, symbol, extra = {}) => ({ baseToken: { name, symbol }, volume: { h1: 50000 }, priceChange: { h1: 40 }, ...extra });

test('themesOf : mots entiers, et sous-chaînes en mode loose', () => {
  assert.deepEqual(themesOf('OpenAI launches a new agent'), ['ai']);
  assert.ok(themesOf('Trump signs crypto order').includes('politics'));
  assert.deepEqual(themesOf('TRUMPWIF'), []);                       // collé : non détecté en strict
  const loose = themesOf('TRUMPWIF', true);
  assert.ok(loose.includes('politics'));
  assert.deepEqual(themesOf('Écosystème: Pump.fun record', false).includes('solana'), true);
});

test('computeNarratives : l’actualité récente chauffe un thème, l’ancienne compte moins', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const docs = [
    { text: 'AI agents are taking over Solana', weight: 2, t: now - 3600e3 },
    { text: 'New AI agent token launches', weight: 1, t: now - 2 * 3600e3 },
    { text: 'Doge rallies', weight: 1, t: now - 72 * 3600e3 },       // vieux : demi-vie 12 h
  ];
  const n = computeNarratives(docs, [pair('Agent Smith', 'SMITH'), pair('Agent Smith', 'SMITH')], now);
  const ai = n.themes.find(t => t.id === 'ai'), dog = n.themes.find(t => t.id === 'dog');
  assert.equal(n.themes[0].id, 'ai');
  assert.equal(ai.heat, 100);
  assert.ok(dog.heat < 10, `dog=${dog.heat}`);
  assert.equal(ai.mentions, 2);
  assert.deepEqual(ai.tokens, ['SMITH']);                          // pas de doublon
  assert.equal(ai.perf, 40);
  assert.equal(n.updatedAt, now);
});

test('computeNarratives : sans données, aucun thème ne chauffe', () => {
  const n = computeNarratives([], []);
  assert.ok(n.themes.every(t => t.heat === 0));
  assert.deepEqual(n.keywords, []);
});

test('narrativeBoost : bonus seulement pour un thème chaud, plafonné', () => {
  const now = Date.now();
  const docs = Array.from({ length: 10 }, () => ({ text: 'Grok AI agent hype', weight: 2, t: now }));
  const n = computeNarratives(docs, [], now);
  const hot = narrativeBoost(pair('Grok Agent', 'GAGENT'), n, 15);
  assert.equal(hot.theme, 'ai');
  assert.ok(hot.bonus > 0 && hot.bonus <= 15, `bonus=${hot.bonus}`);
  const cold = narrativeBoost(pair('Random Thing', 'RNDM'), n, 15);
  assert.equal(cold.theme, null);
  assert.equal(cold.bonus, 0);
  assert.deepEqual(narrativeBoost(pair('Grok', 'GROK'), null), { bonus: 0, tags: [], theme: null });
});

test('parseFeed : RSS et Atom, CDATA et entités', () => {
  const rss = `<rss><channel><item><title><![CDATA[Solana memecoins &amp; AI agents surge]]></title>
    <link>https://ex.com/a</link><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate></item>
    <item><title>Second</title><link>https://ex.com/b</link></item></channel></rss>`;
  const items = parseFeed(rss);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Solana memecoins & AI agents surge');
  assert.equal(items[0].link, 'https://ex.com/a');
  assert.equal(items[0].t, Date.parse('2026-12-12T10:00:00Z'));
  assert.equal(items[1].t, null);
  const atom = `<feed><entry><title>Atom title</title><link href="https://ex.com/c"/><updated>2026-12-12T09:00:00Z</updated></entry></feed>`;
  assert.deepEqual(parseFeed(atom), [{ title: 'Atom title', link: 'https://ex.com/c', t: Date.parse('2026-12-12T09:00:00Z') }]);
  assert.deepEqual(parseFeed('pas du xml'), []);
});
