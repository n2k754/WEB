// Versions de l'app = horodatage AAAAMMJJHHMM (voir build.mjs).

/** Vrai seulement si `remote` est strictement plus récente que `local`. */
export function isNewer(remote, local) {
  const r = Number(remote);
  const l = Number(local);
  return Number.isFinite(r) && Number.isFinite(l) && r > l;
}
