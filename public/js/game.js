// Reading PGN and FEN, opening names, and turning games into saved records.
import { Chess } from './chess.js';
import { rate, accuracy, ERRORS } from './rate.js';
let book = new Map();
export async function loadBook() { try { book = new Map((await (await fetch(new URL('../assets/openings.json', import.meta.url))).json()).map(([k, ...v]) => [k, v])); } catch { } }
const epd = fen => fen.split(' ').slice(0, 4).join(' ');
export const inBook = fen => book.has(epd(fen));
export const ended = c => c.isCheckmate() ? (c.turn() === 'w' ? 'b' : 'w') : c.isStalemate() || c.isInsufficientMaterial() ? 'd' : null;
export const SAMPLE = `[Event "Paris Opera"]
[Site "Paris"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl and Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

export function makeMove(c, mv) {
  const legal = c.moves().length, m = c.move(mv);
  return { san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured, promotion: m.promotion, fen: c.fen(), legal, over: ended(c), book: false };
}
export function readGame(text) {
  text = String(text).replace(/\r/g, '').trim().replace(/^\uFEFF/, '');
  if (!text) throw new Error('Paste a game first.');
  const c = new Chess();
  if (/^([1-8pnbrqk]+\/){7}[1-8pnbrqk]+\s+[wb]\b/i.test(text)) {
    const f = text.split(/\s+/);
    try { c.load([f[0], f[1], f[2] || '-', f[3] || '-', f[4] || '0', f[5] || '1'].join(' ')); } catch (e) { throw new Error('That FEN is not a legal position. ' + e.message.replace(/^Invalid FEN:\s*/, '')); }
  } else {
    try { c.loadPgn(text); }
    catch (e) {
      const m = /Invalid move in PGN: (\S+)/.exec(e.message);
      throw new Error(m && /^\s*(\[|1\s*\.)/.test(text) ? `The move ${m[1]} is not legal at that point, so the game could not be read.` : 'That does not look like a PGN or FEN. Check that the whole game was copied.');
    }
  }
  const h = c.getHeaders(), hist = c.history({ verbose: true }), start = hist[0]?.before || c.fen(), t = new Chess(start), plies = [];
  const clk = new Map(c.getComments().map(x => [x.fen, (/%clk\s+([\d:.]+)/.exec(x.comment || '') || [])[1]]));
  let name = null, last = -1;
  hist.forEach((m, i) => { const p = makeMove(t, m.san); p.clk = clk.get(p.fen); plies.push(p); const b = book.get(epd(p.fen)); if (b) { name = b; last = i; } });
  plies.forEach((p, i) => p.book = i <= last);
  const known = k => h[k] && !/^\?+$/.test(h[k]) ? h[k] : '';
  return { text, start, plies, name, headers: h, evals: Array(plies.length + 1).fill(null), rated: Array(plies.length).fill(null), done: false,
    white: known('White') || 'White', black: known('Black') || 'Black', we: known('WhiteElo'), be: known('BlackElo'), result: h.Result && h.Result !== '*' ? h.Result : '' };
}
export const splitGames = t => t.replace(/\r/g, '').split(/\n(?=\s*\[Event\s+")/).map(s => s.trim()).filter(Boolean);

// Opening name and length without replaying the whole game, so big imports stay quick.
export function glance(pgn) {
  const body = pgn.replace(/^\s*\[.*\]\s*$/gm, '').replace(/\{[^}]*\}/g, ' ').replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ');
  const mv = body.split(/\s+/).filter(x => /^[a-hKQRBNO]/.test(x)), c = new Chess(); let name = null;
  try { for (const m of mv.slice(0, 24)) { c.move(m); name = book.get(epd(c.fen())) || name; } } catch { }
  return { eco: name?.[0] || '', op: name?.[1] || '', n: mv.length };
}
// Short stable id, so importing the same game twice keeps one copy (cyrb53).
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 'g' + (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export function toRecord(g) {
  const h = g.headers, d = (h.UTCDate || h.Date || '').replaceAll('.', '-').replace(/-\?\?/g, '-01'), tm = /^\d\d:\d\d:\d\d$/.test(h.UTCTime || '') ? h.UTCTime + 'Z' : '12:00:00Z';
  const link = [h.Link, h.Site].find(x => /^https:\/\/(www\.)?(chess\.com|lichess\.org)\//.test(x || '')) || '';
  const id = /chess\.com\/.*game\/(?:\w+\/)?(\d+)/.exec(link) ? 'c' + RegExp.$1 : /lichess\.org\/(\w{8})/.exec(link) ? 'l' + RegExp.$1 : hash([g.start, g.plies.map(p => p.uci).join(''), h.White, h.Black, d, h.UTCTime].join('|'));
  return { id, url: link, pgn: g.text, w: g.white, b: g.black, we: g.we, be: g.be, res: g.result, t: Date.parse(d + 'T' + tm) || 0, tc: '', u: '', eco: g.name?.[0] || '', op: g.name?.[1] || '', n: g.plies.length };
}

const packScore = s => s.over ? s.over : s.mate !== undefined ? 'm' + s.mate : s.cp;
const openScore = x => typeof x === 'number' ? { cp: x } : x[0] === 'm' ? { mate: +x.slice(1) } : { over: x };
export function reviewOf(g) {
  const bad = c => g.rated.filter((r, i) => ERRORS.includes(r?.kind) && r.kind !== 'inaccuracy' && g.plies[i].color === c).length, ac = c => { const x = accuracy(g.plies, g.evals, g.rated, c); return x == null ? null : +x.toFixed(1); };
  return { done: true, d: g.depth, aw: ac('w'), ab: ac('b'), ew: bad('w'), eb: bad('b'), a: g.evals.map(e => [packScore(e.score), ...e.lines.map(l => [packScore(l.score), l.pv.slice(0, 10).join(' '), l.depth])]) };
}
export function applyReview(g, rec) {
  if (rec.a?.length !== g.evals.length) return;
  g.evals = rec.a.map(([s, ...l]) => ({ score: openScore(s), lines: l.map(([v, pv, depth]) => ({ score: openScore(v), pv: pv.split(' '), depth })) }));
  g.rated = g.plies.map((_, i) => rate(g.plies, g.evals, i)); g.depth = rec.d; g.done = true;
}
