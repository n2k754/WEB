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

export function forgetWallet() { localStorage.removeItem(KEY); }
