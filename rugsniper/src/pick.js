// Choisir LE meilleur : chaque candidat reçoit un rang, comparé à tous les candidats vus ces dernières minutes.
// Le bot n'achète que ceux qui sont dans le haut du classement. Plus il reste peu de places (capital), plus il est exigeant.
// Pur et testable.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Rang d'un candidat : score final (marché + qualité + technique + cerveau) + qualité du pari + fraîcheur. */
export function rankCandidate(c, plan, s) {
  const base = c.brain?.score ?? c.m.score;
  const minRr = Number(s.minRewardRisk) || 2;
  const rr = plan ? clamp((plan.rr - minRr) * 3, -5, 10) : 0;
  const fresh = c.m.ageMin <= 5 ? 3 : 0;
  return Math.round(base + rr + fresh);
}

/** Historique des rangs récents (un point par token et par minute au plus). */
export class RankBook {
  constructor(windowMs = 20 * 60_000) { this.windowMs = windowMs; this.items = []; this.last = new Map(); }
  add(mint, rank, now = Date.now()) {
    if (now - (this.last.get(mint) ?? -Infinity) < 60_000) return;
    this.last.set(mint, now);
    this.items.push({ t: now, rank });
    this.prune(now);
  }
  prune(now = Date.now()) {
    while (this.items.length && now - this.items[0].t > this.windowMs) this.items.shift();
    if (this.items.length > 600) this.items.splice(0, this.items.length - 600);
    if (this.last.size > 2000) for (const [k, t] of this.last) if (now - t > 60_000) this.last.delete(k);
  }
  get size() { return this.items.length; }
  quantile(q) {
    const v = this.items.map(x => x.rank).sort((a, b) => a - b);
    if (!v.length) return null;
    return v[Math.min(v.length - 1, Math.max(0, Math.floor(q * v.length)))];
  }
}

/**
 * Barre à franchir pour acheter. top = « top X % » exigé quand toutes les places sont libres ;
 * l'exigence monte quand les places se remplissent (dernière place : ~top × 0,4).
 * → { bar, topPct, n } ; bar = null tant qu'il n'y a pas assez de comparaisons (10).
 */
export function pickBar(book, { free, slots, top = 50 }) {
  const n = book.size;
  const share = clamp(free / Math.max(1, slots), 0, 1);
  const topPct = Math.max(5, Math.round(top * (0.4 + 0.6 * share)));
  if (n < 10 || !(top < 100)) return { bar: null, topPct, n };
  return { bar: book.quantile(1 - topPct / 100), topPct, n };
}
