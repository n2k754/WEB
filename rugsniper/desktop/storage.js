// « localStorage » pour Node : le moteur partagé avec l'app mobile l'utilise. Sauvegardé dans data/storage.json.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

export function installStorage(file) {
  mkdirSync(dirname(file), { recursive: true });
  let data = {};
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { data = {}; }
  let timer = null;
  const flush = () => {
    timer = null;
    const tmp = file + '.tmp';
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file); // écriture atomique : pas de fichier corrompu si le PC s'éteint
  };
  const schedule = () => { if (!timer) timer = setTimeout(flush, 500); };
  globalThis.localStorage = {
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); schedule(); },
    removeItem: k => { delete data[k]; schedule(); },
  };
  process.on('exit', () => { if (timer) flush(); });
  return { flush };
}
