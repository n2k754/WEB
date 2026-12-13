// Détection des narratives : à partir de l'actualité (titres), des réseaux (Reddit), des tendances
// (CoinGecko, DexScreener) et des performances des memecoins eux-mêmes, on mesure quels thèmes
// « chauffent », puis on donne un bonus aux tokens qui collent à ces thèmes.
// Module pur (pas de réseau) : testable et partagé entre la version mobile et la version PC.

export const THEMES = [
  { id: 'ai', label: 'IA & agents', color: '#22d3ee', words: ['ai', 'agent', 'agents', 'gpt', 'openai', 'chatgpt', 'grok', 'claude', 'llm', 'neural', 'robot', 'agi', 'deepseek', 'gemini', 'sentient', 'bot'] },
  { id: 'politics', label: 'Politique', color: '#f43f5e', words: ['trump', 'maga', 'biden', 'election', 'president', 'melania', 'vance', 'kamala', 'macron', 'putin', 'senate', 'tariff', 'tariffs', 'white house', 'congress', 'zelensky'] },
  { id: 'elon', label: 'Elon & X', color: '#a78bfa', words: ['elon', 'musk', 'tesla', 'spacex', 'starship', 'xai', 'neuralink', 'doge department'] },
  { id: 'dog', label: 'Chiens', color: '#fbbf24', words: ['dog', 'doge', 'shib', 'inu', 'puppy', 'wif', 'bonk', 'pup', 'shiba', 'corgi', 'chien'] },
  { id: 'cat', label: 'Chats', color: '#fb923c', words: ['cat', 'kitty', 'meow', 'popcat', 'mew', 'kitten', 'neko'] },
  { id: 'frog', label: 'Pepe & grenouilles', color: '#4ade80', words: ['pepe', 'frog', 'kek', 'ribbit', 'toad'] },
  { id: 'animals', label: 'Animaux', color: '#facc15', words: ['monkey', 'ape', 'penguin', 'pengu', 'hamster', 'capybara', 'goat', 'fish', 'duck', 'panda', 'bear', 'tiger', 'hippo', 'moodeng', 'otter', 'squirrel'] },
  { id: 'holiday', label: 'Fêtes de fin d’année', color: '#ef4444', words: ['christmas', 'xmas', 'santa', 'noel', 'gift', 'snow', 'reindeer', 'newyear', 'new year', 'elf', 'grinch'] },
  { id: 'celeb', label: 'Célébrités', color: '#ec4899', words: ['kanye', 'drake', 'taylor', 'swift', 'mrbeast', 'celebrity', 'rapper', 'influencer', 'streamer', 'kardashian', 'diddy'] },
  { id: 'sports', label: 'Sport', color: '#10b981', words: ['football', 'soccer', 'nba', 'nfl', 'worldcup', 'world cup', 'messi', 'ronaldo', 'ufc', 'f1', 'olympics', 'superbowl', 'champions league'] },
  { id: 'gaming', label: 'Gaming & anime', color: '#818cf8', words: ['anime', 'waifu', 'game', 'gaming', 'pixel', 'nintendo', 'pokemon', 'gta', 'minecraft', 'roblox', 'fortnite', 'steam'] },
  { id: 'space', label: 'Espace', color: '#60a5fa', words: ['moon', 'mars', 'rocket', 'space', 'alien', 'ufo', 'nasa', 'galaxy', 'astronaut', 'comet'] },
  { id: 'macro', label: 'Macro & ETF', color: '#94a3b8', words: ['fed', 'rate cut', 'etf', 'inflation', 'recession', 'reserve', 'sec', 'blackrock', 'powell', 'treasury', 'stablecoin'] },
  { id: 'solana', label: 'Écosystème Solana', color: '#c084fc', words: ['solana', 'pump.fun', 'pumpfun', 'raydium', 'jupiter', 'phantom', 'meteora', 'pumpswap', 'firedancer'] },
  { id: 'culture', label: 'Culture meme', color: '#f472b6', words: ['chad', 'wojak', 'sigma', 'gigachad', 'based', 'npc', 'rizz', 'skibidi', 'brainrot', 'meme', 'degen'] },
  { id: 'tech', label: 'Big tech', color: '#38bdf8', words: ['apple', 'google', 'nvidia', 'meta', 'quantum', 'microsoft', 'amazon', 'iphone', 'chip'] },
];

const STOP = new Set(('the a an and or of to in on for with by from at as is are was were be been it its this that these those '
  + 'will would can could should may might has have had not no but if then than so just about into over after before new '
  + 'says said say more most other some such what when where who why how all any each few many much own same very via '
  + 'le la les un une des du de et ou en au aux pour par sur dans avec sans est sont plus que qui quoi ce cette ces son sa ses '
  + 'crypto cryptocurrency coin coins token tokens price market markets bitcoin btc ethereum eth news today week year day '
  + 'million billion percent report reports amid could update analysis why how what video live watch top best').split(' '));

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const words = s => norm(s).split(/[^a-z0-9.$]+/).map(w => w.replace(/^\$|\.$/g, '')).filter(Boolean);

/** Thèmes présents dans un texte. `loose` = recherche par sous-chaîne (noms de tokens collés : TRUMPWIF). */
export function themesOf(text, loose = false) {
  const t = norm(text);
  const ws = new Set(words(text));
  const hits = [];
  for (const th of THEMES) {
    const hit = th.words.some(w => (w.includes(' ') || w.includes('.') ? t.includes(w)
      : ws.has(w) || (loose && w.length >= 4 && t.replace(/[^a-z0-9]/g, '').includes(w))));
    if (hit) hits.push(th.id);
  }
  return hits;
}

/**
 * docs : [{ text, source, weight, t }]  (t = horodatage ms)
 * tokens : paires DexScreener récentes (pour la performance par thème)
 * Retourne { themes: [{id,label,color,heat,mentions,perf,tokens}], keywords: [{word,count}], updatedAt }
 */
export function computeNarratives(docs, tokens = [], now = Date.now()) {
  const halfLifeH = 12;
  const acc = Object.fromEntries(THEMES.map(t => [t.id, { heat: 0, mentions: 0, perfSum: 0, perfN: 0, volume: 0, tokens: [] }]));
  const kw = new Map();

  for (const d of docs) {
    const ageH = d.t ? Math.max(0, (now - d.t) / 3600000) : 6;
    const w = (d.weight || 1) * Math.pow(0.5, ageH / halfLifeH);
    for (const id of themesOf(d.text)) { acc[id].heat += w; acc[id].mentions++; }
    // Mots-clés émergents : noms propres / mots rares répétés dans l'actualité
    const seen = new Set();
    for (const word of words(d.text)) {
      if (word.length < 3 || STOP.has(word) || /^\d+$/.test(word) || seen.has(word)) continue;
      seen.add(word);
      kw.set(word, (kw.get(word) || 0) + w);
    }
  }

  for (const p of tokens) {
    const text = `${p.baseToken?.name || ''} ${p.baseToken?.symbol || ''}`;
    const ids = themesOf(text, true);
    const vol = p.volume?.h1 || 0;
    const ch = p.priceChange?.h1;
    for (const id of ids) {
      const a = acc[id];
      a.heat += Math.min(3, Math.log10(1 + vol) / 2); // le marché vote aussi
      a.volume += vol;
      if (Number.isFinite(ch)) { a.perfSum += ch; a.perfN++; }
      const sym = p.baseToken?.symbol;
      if (sym && a.tokens.length < 6 && !a.tokens.includes(sym)) a.tokens.push(sym);
    }
  }

  const maxHeat = Math.max(1e-9, ...Object.values(acc).map(a => a.heat));
  const themes = THEMES.map(t => {
    const a = acc[t.id];
    return {
      id: t.id, label: t.label, color: t.color,
      heat: Math.round((a.heat / maxHeat) * 100),
      mentions: a.mentions,
      perf: a.perfN ? Math.round(a.perfSum / a.perfN) : null,
      volume: Math.round(a.volume),
      tokens: a.tokens,
    };
  }).sort((x, y) => y.heat - x.heat);

  const keywords = [...kw].filter(([, c]) => c >= 1.5).sort((a, b) => b[1] - a[1]).slice(0, 30)
    .map(([word, count]) => ({ word, count: Math.round(count * 10) / 10 }));
  return { themes, keywords, updatedAt: now };
}

/** Bonus de score pour un token selon les narratives chaudes. Retourne { bonus, tags, theme }. */
export function narrativeBoost(pair, narratives, maxBonus = 15) {
  if (!narratives?.themes?.length) return { bonus: 0, tags: [], theme: null };
  const text = `${pair.baseToken?.name || ''} ${pair.baseToken?.symbol || ''}`;
  const ids = themesOf(text, true);
  let best = null;
  for (const id of ids) {
    const th = narratives.themes.find(t => t.id === id);
    if (th && (!best || th.heat > best.heat)) best = th;
  }
  const flat = norm(text).replace(/[^a-z0-9]/g, '');
  const kwHit = (narratives.keywords || []).slice(0, 15).find(k => k.word.length >= 4 && flat.includes(k.word));
  let bonus = 0;
  const tags = [];
  if (best && best.heat >= 25) {
    bonus += Math.round((best.heat / 100) * maxBonus * 0.7);
    tags.push(`narrative ${best.label} ${best.heat}°`);
  }
  if (kwHit) { bonus += Math.round(maxBonus * 0.3); tags.push(`actu « ${kwHit.word} »`); }
  return { bonus: Math.min(maxBonus, bonus), tags, theme: best?.id || null };
}

// ------------------------------------------------------------------ analyse des flux
const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

/** Extrait les articles d'un flux RSS/Atom : [{ title, link, t }]. */
export function parseFeed(xml) {
  const items = [];
  const re = /<(item|entry)\b[\s\S]*?<\/\1>/g;
  let m;
  while ((m = re.exec(xml))) {
    const block = m[0];
    const title = decode((block.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]);
    let link = decode((block.match(/<link[^>]*>([\s\S]*?)<\/link>/) || [])[1]);
    if (!link) link = (block.match(/<link[^>]*href="([^"]+)"/) || [])[1] || '';
    const date = decode((block.match(/<(pubDate|updated|published|dc:date)[^>]*>([\s\S]*?)<\/\1>/) || [])[2]);
    const t = Date.parse(date);
    if (title) items.push({ title, link, t: Number.isFinite(t) ? t : null });
  }
  return items;
}
