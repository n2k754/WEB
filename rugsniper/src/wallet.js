// Wallet du bot : une clé Solana chiffrée (AES-GCM, clé dérivée du PIN par PBKDF2) dans le téléphone.
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const KEY = 'rs.wallet.v1';
const enc = new TextEncoder();

async function deriveKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 250_000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function storedWallet() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

export async function saveWallet(keypair, pin) {
  if (!pin || pin.length < 4) throw new Error('PIN de 4 caractères minimum');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, keypair.secretKey));
  localStorage.setItem(KEY, JSON.stringify({
    pubkey: keypair.publicKey.toBase58(), salt: b64(salt), iv: b64(iv), ct: b64(ct),
  }));
}

export async function unlockWallet(pin) {
  const w = storedWallet();
  if (!w) throw new Error('Aucun wallet');
  const key = await deriveKey(pin, unb64(w.salt));
  let raw;
  try {
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, key, unb64(w.ct)));
  } catch {
    throw new Error('PIN incorrect');
  }
  return Keypair.fromSecretKey(raw);
}

export const newKeypair = () => Keypair.generate();

/** Import d'une clé privée exportée de Phantom (base58) ou d'un tableau JSON [12,34,...]. */
export function importSecret(text) {
  const t = text.trim();
  let bytes;
  if (t.startsWith('[')) bytes = Uint8Array.from(JSON.parse(t));
  else bytes = bs58.decode(t);
  if (bytes.length !== 64) throw new Error('Clé privée invalide (64 octets attendus)');
  return Keypair.fromSecretKey(bytes);
}

export const exportSecret = kp => bs58.encode(kp.secretKey);

export function forgetWallet() { localStorage.removeItem(KEY); forgetDevice(); }

// ------------------------------------------------------------------ « Garder déverrouillé sur ce téléphone »
// La clé du bot est rechiffrée avec une clé AES non exportable, conservée dans IndexedDB : le wallet se
// déverrouille tout seul à l'ouverture (indispensable pour un bot 100 % automatique), mais une copie du
// stockage seule ne permet pas de le déchiffrer.
const DEV_KEY = 'rs.wallet.dev.v1';

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('rugsniper', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbOp(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('keys', mode);
    const req = fn(tx.objectStore('keys'));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = () => rej(tx.error);
  });
}

export async function rememberOnDevice(keypair) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, keypair.secretKey));
  await idbOp('readwrite', st => st.put(key, 'device'));
  localStorage.setItem(DEV_KEY, JSON.stringify({ pubkey: keypair.publicKey.toBase58(), iv: b64(iv), ct: b64(ct) }));
}

export function isRemembered() {
  try { const d = JSON.parse(localStorage.getItem(DEV_KEY) || 'null'); return !!d && d.pubkey === storedWallet()?.pubkey; } catch { return false; }
}

export async function autoUnlock() {
  if (!isRemembered()) return null;
  try {
    const d = JSON.parse(localStorage.getItem(DEV_KEY));
    const key = await idbOp('readonly', st => st.get('device'));
    if (!key) return null;
    const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(d.iv) }, key, unb64(d.ct)));
    return Keypair.fromSecretKey(raw);
  } catch { return null; }
}

export async function forgetDevice() {
  localStorage.removeItem(DEV_KEY);
  try { await idbOp('readwrite', st => st.delete('device')); } catch { /* rien */ }
}
