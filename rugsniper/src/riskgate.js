// Garde-fou de risque (inspiré du skill « trader-risk ») : avant CHAQUE nouvel achat, le bot passe une
// checklist de limites et obtient PASS ou BLOCK. Un BLOCK n'arrête pas le bot : il suspend seulement les entrées.
const startOfDay = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

/**
 * @param {{ trades: object[], investedSol: number, equity: number, dayPnl: number, s: object, now?: number }} p
 * @returns {{ pass: boolean, blocks: string[], info: { tradesToday: number, streak: number, exposurePct: number } }}
 */
export function riskGate({ trades, investedSol = 0, equity = 0, dayPnl = 0, s, now = Date.now() }) {
  const blocks = [];
  const t0 = startOfDay(now);
  const today = trades.filter(x => (x.closedAt || 0) >= t0);
  // Garde-fous désactivés (choix de l'utilisateur) : aucune limite de pertes, de trades ni d'exposition.
  if (s.riskLimits === false) {
    let streak = 0;
    for (const x of trades) { if ((x.pnlSol ?? 0) < 0) streak++; else break; }
    return { pass: true, blocks, off: true, info: { tradesToday: today.length, streak, exposurePct: equity > 0 ? (investedSol / equity) * 100 : 0 } };
  }

  // 1. Perte maximale du jour
  const limit = Number(s.dailyLossLimitSol);
  if (limit > 0 && -dayPnl >= limit) blocks.push(`perte max du jour atteinte (${dayPnl.toFixed(3)} SOL)`);

  // 2. Nombre de trades par jour
  const maxTrades = Number(s.maxTradesPerDay) || 0;
  if (maxTrades > 0 && today.length >= maxTrades) blocks.push(`${today.length}/${maxTrades} trades aujourd'hui`);

  // 3. Série de pertes : pause, puis le bot reprend de lui-même
  let streak = 0;
  for (const x of trades) { if ((x.pnlSol ?? 0) < 0) streak++; else break; }
  const maxStreak = Number(s.maxLossStreak) || 0;
  const pauseMin = Number(s.lossPauseMin) || 0;
  if (maxStreak > 0 && streak >= maxStreak && trades[0]?.closedAt) {
    const left = pauseMin - (now - trades[0].closedAt) / 60000;
    if (left > 0) blocks.push(`${streak} pertes d'affilée : pause encore ${Math.ceil(left)} min`);
  }

  // 4. Exposition : part du capital déjà engagée dans des positions
  const maxExp = Number(s.maxExposurePct) || 0;
  const exposurePct = equity > 0 ? (investedSol / equity) * 100 : 0;
  if (maxExp > 0 && exposurePct >= maxExp) blocks.push(`exposition ${exposurePct.toFixed(0)}% ≥ ${maxExp}% du capital`);

  return { pass: blocks.length === 0, blocks, info: { tradesToday: today.length, streak, exposurePct } };
}
