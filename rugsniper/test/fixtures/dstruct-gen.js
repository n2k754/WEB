// Graphique synthétique H1 « Double Structure » à l'achat : rallye, baisse en sommets descendants (structure 1),
// double creux (structure 2) sous une résistance, puis cassure en clôture au-dessus de l'EMA 100.
export function buySetup({ breakout = true, start = Date.UTC(2026, 9, 5, 7) } = {}) { // cassure clôturée à 10 h (Paris)
  const pts = [
    [0, 1.0900], [60, 1.0910], [90, 1.0905], [105, 1.1150],             // base puis rallye (avant la structure 1)
    // structure 1 : baisse en vagues (sommets descendants)
    [112, 1.1080], [117, 1.1115], [124, 1.1030], [129, 1.1062], [136, 1.0985], [141, 1.1012], [148, 1.0940], [152, 1.0962], [158, 1.0900],
    // structure 2 : double creux sous la résistance 1.0985
    [166, 1.0984], [174, 1.0950], [178, 1.0966], [182, 1.0938], [190, 1.0960], [196, 1.0902], [204, 1.0982], [212, 1.0948], [218, 1.0978], [226, 1.0960], [232, 1.0981], [236, 1.0966],
  ];
  if (breakout) pts.push([239, 1.0970], [240, 1.0998]);
  else pts.push([240, 1.0972]);
  const path = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const [i0, p0] = pts[s], [i1, p1] = pts[s + 1];
    for (let i = i0; i < i1; i++) path[i] = p0 + (p1 - p0) * (i - i0) / (i1 - i0);
  }
  path[pts.at(-1)[0]] = pts.at(-1)[1];
  const c = [];
  for (let i = 0; i < path.length; i++) {
    const o = i ? path[i - 1] : path[0], cl = path[i];
    const w = 0.00025 + 0.00015 * ((i * 7) % 3) / 2;
    c.push({ t: start + i * 3600_000, o, h: Math.max(o, cl) + w, l: Math.min(o, cl) - w, c: cl });
  }
  return c;
}
export const mirror = c => c.map(b => ({ t: b.t, o: 2.2 - b.o, h: 2.2 - b.l, l: 2.2 - b.h, c: 2.2 - b.c }));
