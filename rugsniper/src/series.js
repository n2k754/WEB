// Séries temporelles pour les graphiques (aucune dépendance : chargé tel quel par le navigateur sur PC).

/** Points [t, v] d'une série pour une fenêtre de temps (ms) ; Infinity = tout. Garde au plus `max` points. */
export function windowed(points, ms, now = Date.now(), max = 400) {
  const from = Number.isFinite(ms) ? now - ms : -Infinity;
  const p = points.filter(([t, v]) => t >= from && Number.isFinite(v));
  if (p.length <= max) return p;
  const step = p.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(p[Math.floor(i * step)]);
  out.push(p[p.length - 1]);
  return out;
}
