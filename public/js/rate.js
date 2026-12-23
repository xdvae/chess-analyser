// Turns engine scores into winning chances, accuracy and move labels.
import { Chess } from './chess.js';

export const KINDS = {
  brilliant: ['Brilliant', '!!', '#26a69a'],
  great: ['Great', '!', '#5c8bb0'],
  best: ['Best', '★', '#81a94c'],
  excellent: ['Excellent', '✓', '#81a94c'],
  good: ['Good', '✓', '#7d8f72'],
  book: ['Book', '≡', '#a88865'],
  forced: ['Forced', '→', '#7d7d7d'],
  inaccuracy: ['Inaccuracy', '?!', '#d9a441'],
  miss: ['Miss', '×', '#d96a5b'],
  mistake: ['Mistake', '?', '#dd8438'],
  blunder: ['Blunder', '??', '#cf3f35']
};
export const ERRORS = ['inaccuracy', 'miss', 'mistake', 'blunder'];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// White's winning chance in percent, from a White-side score (Lichess formula).
export function win(s) {
  if (s.over) return s.over === 'w' ? 100 : s.over === 'b' ? 0 : 50;
  const cp = s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : clamp(s.cp, -1000, 1000);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
export function show(s) {
  if (s.over) return s.over === 'w' ? '1-0' : s.over === 'b' ? '0-1' : '½';
  if (s.mate !== undefined) return (s.mate < 0 ? '-' : '') + 'M' + Math.abs(s.mate);
  return (s.cp > 0 ? '+' : s.cp < 0 ? '-' : '') + (Math.abs(s.cp) / 100).toFixed(1);
}
const moveAcc = loss => clamp(103.1668 * Math.exp(-0.04354 * loss) - 3.1669 + 1, 0, 100);

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
// Best material the side to move can win on one square by trading there.
function trade(c, sq, depth = 0) {
  if (depth > 8) return 0;
  const caps = c.moves({ verbose: true }).filter(m => m.to === sq && m.captured);
  if (!caps.length) return 0;
  const m = caps.sort((a, b) => VAL[a.piece] - VAL[b.piece])[0];
  c.move(m); const back = trade(c, sq, depth + 1); c.undo();
  return Math.max(0, VAL[m.captured] - back);
}
function sacrifice(p) {
  const c = new Chess(p.fen); let most = 0;
  const seen = new Set(c.moves({ verbose: true }).filter(m => m.captured && m.captured !== 'p').map(m => m.to));
  for (const sq of seen) most = Math.max(most, trade(c, sq));
  return most - (p.captured ? VAL[p.captured] : 0) >= 2;
}

// evals[i] is the position before ply i; evals[i + 1] the one after it.
export function rate(plies, evals, i) {
  const p = plies[i], a = evals[i], b = evals[i + 1];
  if (!a?.lines?.length || !b) return null;
  const side = x => p.color === 'w' ? x : 100 - x;
  const before = side(win(a.score)), after = side(win(b.score));
  const isBest = a.lines[0].pv[0] === p.uci || b.score.over === p.color;
  const loss = isBest ? 0 : Math.max(0, before - after);
  const r = { before, after, loss, isBest, acc: moveAcc(loss) };
  const second = a.lines[1] ? side(win(a.lines[1].score)) : null;
  const prev = plies[i - 1], retake = prev?.captured && prev.to === p.to;
  if (p.book && loss < 10) r.kind = 'book'; // a named opening can still be a bad move
  else if (p.legal === 1) r.kind = 'forced';
  else if (loss >= 5) {
    const gift = i > 0 && evals[i - 1] && (100 - side(win(evals[i - 1].score))) - (100 - before) >= 10;
    r.kind = loss >= 10 && gift && before >= 60 && after >= 45 ? 'miss' : loss >= 15 ? 'blunder' : loss >= 10 ? 'mistake' : 'inaccuracy';
  } else if ((isBest || loss < 1) && after >= 50 && second !== null && second < 97 && !p.promotion && !b.score.over && sacrifice(p)) r.kind = 'brilliant';
  else if (isBest && !retake && second !== null && before - second >= 10) r.kind = 'great';
  else r.kind = isBest ? 'best' : loss < 2 ? 'excellent' : 'good';
  return r;
}

// Whole-game accuracy for one side: mean of a volatility-weighted mean and a harmonic mean.
export function accuracy(plies, evals, rated, color) {
  const w = evals.map(e => win(e.score)), n = plies.length;
  const size = clamp(Math.floor(n / 10), 2, 8), items = [];
  for (let i = 0; i < n; i++) {
    if (plies[i].color !== color || !rated[i]) continue;
    const s = clamp(i + 2 - size, 0, Math.max(0, n + 1 - size)), win_ = w.slice(s, s + size);
    const mean = win_.reduce((x, y) => x + y, 0) / win_.length;
    const sd = Math.sqrt(win_.reduce((x, y) => x + (y - mean) ** 2, 0) / win_.length);
    items.push([rated[i].acc, clamp(sd, 0.5, 12)]);
  }
  if (!items.length) return null;
  const tw = items.reduce((x, y) => x + y[1], 0);
  const weighted = items.reduce((x, y) => x + y[0] * y[1], 0) / tw;
  const harmonic = items.length / items.reduce((x, y) => x + 1 / Math.max(y[0], 1), 0);
  return (weighted + harmonic) / 2;
}
