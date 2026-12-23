import { Chess } from './chess.js';
import { Stockfish, maxThreads } from './engine.js';
import { KINDS, ERRORS, win, show, rate, accuracy } from './rate.js';
import { Library } from './library.js';
import { connect } from './sites.js';
import { Board } from './board.js';
import { loadBook, inBook, ended, SAMPLE, makeMove, readGame, splitGames, glance, toRecord, reviewOf, applyReview } from './game.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
const lib = new Library();

let G = null;                       // open game
let at = 0, side = [], redo = [];   // ply on the game line, moves tried from there, moves stepped back over
let flipped = false, retry = false, replyDue = false, liveLines = null, liveTok = 0;
let sf = null, engineError = '', job = null, run = 0, auto = false, feed = null;
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/* ---------- engine ---------- */
async function boot() {
  const kind = $('sKind').value; sf?.close(); const e = sf = new Stockfish(); engineError = ''; job = null; run++;
  $('stName').textContent = 'Stockfish 19 ' + (kind === 'full' ? 'Full' : 'Lite');
  const say = (t, p = 0) => { if (sf === e) { $('stText').textContent = t; $('stBar').style.width = p * 100 + '%'; } };
  say('Starting');
  try {
    await e.start(kind, +$('sTh').value || 1, p => { say(p < 1 ? `Downloading ${Math.round(p * 100)}%` : 'Starting', p); if (sf === e && G) drawEngine(); });
    if (sf !== e) return e.close();
    e.onDeath = err => { engineError = err.message; job = null; auto = false; status(); draw(); };
  } catch (err) { if (sf !== e) return; engineError = err.message; }
  status(); pump(); live(); draw();
}
function status(p) {
  const n = +$('sTh').value;
  $('stText').textContent = engineError ? 'Not running' : !sf?.ready ? $('stText').textContent : job ? `Reviewing ${Math.round((p || 0) * 100)}%` : `Ready, ${n} thread${n === 1 ? '' : 's'}`;
  if (sf?.ready || engineError) $('stBar').style.width = job ? (p || 0) * 100 + '%' : '0';
}
async function review(g) {
  const my = ++run; sf.cancelReview(); job = g; g.done = false; g.evals.fill(null); g.rated.fill(null); g.depth = +$('sDepth').value; status(0);
  const n = g.plies.length, ucis = g.plies.map(p => p.uci); if (G === g) { if (!side.length) sf.cancelLive(); draw(); }
  // Backwards, so the engine's memory of later positions helps with earlier ones.
  for (let i = n; i >= 0; i--) {
    const over = i ? g.plies[i - 1].over : ended(new Chess(g.start)); let r = { score: { over }, lines: [] };
    if (!over) {
      let lines; try { lines = await sf.review({ start: g.start, moves: ucis.slice(0, i), white: (i ? g.plies[i - 1].fen : g.start).split(' ')[1] === 'w', depth: g.depth, multi: 2 }); } catch { return; }
      if (my !== run) return;
      r = { score: lines[0]?.score || { cp: 0 }, lines };
    }
    g.evals[i] = r;
    for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < n) g.rated[k] = rate(g.plies, g.evals, k);
    status((n - i + 1) / (n + 1)); if (G === g) draw();
  }
  job = null; g.done = true;
  if (g.id && lib.has(g.id)) lib.put({ ...lib.get(g.id), ...reviewOf(g) });
  status(); if (G === g) { draw(); if (!side.length) live(); }
  pump();
}
function pump() {
  if (!sf?.ready || job) return;
  if (G && !G.done) return void review(G);
  if (auto) {
    const n = listed().find(g => !g.done && !g.bad);
    if (n) { try { const g = readGame(n.pgn); g.id = n.id; review(g); } catch { lib.put({ ...n, bad: true }); return setTimeout(pump); } } else auto = false;
  }
  drawGames();
}
async function live() {
  const tok = ++liveTok; liveLines = null; if (!sf?.ready || !G) return;
  sf.cancelLive();
  const on = $('live').checked, c = new Chess(fenNow()), over = ended(c), node = side.at(-1);
  if ((job === G && !node) || !(on || node) || $('board').hidden) return;
  if (over) { if (node) { node.ev = { score: { over }, lines: [] }; node.r = rateSide(side.length - 1); draw(); } return; }
  let last = 0;
  const take = l => { liveLines = l.filter(Boolean); if (node && liveLines[0] && (liveLines[0].depth >= 10 || !node.ev)) { node.ev = { score: liveLines[0].score, lines: liveLines.slice() }; if (liveLines[0].depth >= 10) node.r = rateSide(side.length - 1); } };
  const l = await sf.live({ start: G.start, moves: [...G.plies.slice(0, at), ...side].map(m => m.uci), white: c.turn() === 'w', depth: on ? 30 : 15, ms: on ? 15000 : 4000, multi: 3 }, x => {
    if (tok !== liveTok || !x[0]) return; take(x);
    if (replyDue && x[0].depth >= 15) return answer();
    const t = performance.now(); if (t - last > 160) { last = t; drawEngine(); drawEval(); drawBoard(); if (node) drawCoach(); }
  }).catch(() => null);
  if (l && tok === liveTok) { take(l); if (replyDue) answer(); else draw(); }
}
function answer() { replyDue = false; const b = liveLines?.[0]?.pv[0]; if (b) { const m = makeMove(new Chess(fenNow()), b); m.auto = true; go(at, [...side, m]); } }
const joined = j => [[...G.plies.slice(0, at), ...side], [...G.evals.slice(0, at + 1), ...side.map(m => m.ev)], at + j];
function rateSide(j) { const [P, E, i] = joined(j); return E[i]?.lines?.length && E[i + 1] ? rate(P, E, i) : null; }

/* ---------- moving about ---------- */
const fenAt = i => i ? G.plies[i - 1].fen : G.start, fenNow = () => side.length ? side.at(-1).fen : fenAt(at);
function go(i, line = [], ahead = []) { at = Math.max(0, Math.min(G.plies.length, i)); side = line; redo = ahead; liveLines = null; retry = false; draw(); live(); }
const back = () => { replyDue = false; side.length ? go(at, side.slice(0, -1), [side.at(-1), ...redo]) : go(at - 1); };
const fwd = () => redo.length ? go(at, [...side, redo[0]], redo.slice(1)) : side.length || go(at + 1);
function played(san) {
  const m = makeMove(new Chess(fenNow()), san), vs = $('reply').checked;
  if (!side.length && !vs && !retry && G.plies[at]?.uci === m.uci) return go(at + 1);
  m.book = inBook(m.fen) && side.every(x => x.book) && (!at || G.plies[at - 1].book);
  replyDue = vs && !m.over; go(at, [...side, m]);
}
function playLine(pv, k) { const c = new Chess(fenNow()); replyDue = false; go(at, [...side, ...pv.slice(0, k + 1).map(u => makeMove(c, u))]); }
const jump = test => { const n = G.plies.length; for (let d = 0; d < n; d++) { const i = (at + d) % n; if (G.rated[i] && test(i)) return go(i + 1); } };
const board = new Board($('bd'), played);

/* ---------- analysis view ---------- */
const badge = r => `<i style="background:${KINDS[r.kind][2]}">${KINDS[r.kind][1]}</i>`;
const over_ = () => ended(new Chess(fenNow()));
const curEval = () => side.length ? (side.at(-1).ev?.score || liveLines?.[0]?.score) : G.evals[at]?.score || liveLines?.[0]?.score;
function drawBoard() {
  const last = side.length ? side.at(-1) : at ? G.plies[at - 1] : null, r = retry ? null : side.length ? last.r : at ? G.rated[at - 1] : null, arrows = [];
  if (!retry) {
    if (r && ERRORS.includes(r.kind)) { const [, E, i] = joined(side.length - 1); arrows.push([E[i].lines[0].pv[0], '#4f8fd0']); }
    else { const b = liveLines?.[0]?.pv[0] || (!side.length && $('live').checked && G.evals[at]?.lines[0]?.pv[0]); if (b) arrows.push([b, '#4d6b2c']); }
  }
  board.set({ fen: fenNow(), flip: flipped, last, tag: r && [KINDS[r.kind][1], KINDS[r.kind][2]], arrows });
}
function drawEval() {
  const s = curEval(); $('ev').classList.toggle('flip', flipped); if (!s) return;
  const w = win(s), up = w >= 50; $('evw').style.height = w + '%'; $('evt').textContent = show(s).replace(/^[+-]/, '');
  $('evt').classList.toggle('up', up === flipped); $('evt').classList.toggle('lt', !up); $('ev').setAttribute('aria-label', 'Evaluation ' + show(s));
}
function sanLine(fen, pv, max = 10) {
  const c = new Chess(fen), out = [];
  for (const u of pv.slice(0, max)) { const n = c.moveNumber(), w = c.turn() === 'w'; let m; try { m = c.move(u); } catch { break; } out.push((w ? n + '. ' : out.length ? '' : n + '… ') + m.san); }
  return out;
}
function drawEngine() {
  const on = $('live').checked, L = retry ? [] : liveLines || (on && !side.length && G.evals[at]?.lines) || [];
  $('dep').textContent = engineError ? 'Not running' : !sf?.ready ? $('stText').textContent : retry ? 'Hidden' : L[0] ? 'Depth ' + L[0].depth : over_() ? 'Game over' : job === G && !side.length ? 'Reviewing' : on ? 'Thinking' : 'Off';
  $('lines').innerHTML = L.slice(0, 3).map((l, i) => `<div class="ln"><b class="${win(l.score) < 50 ? 'n' : ''}">${show(l.score)}</b><div>${sanLine(fenNow(), l.pv).map((s, k) => `<button data-l="${i}" data-k="${k}">${esc(s)}</button>`).join('')}</div></div>`).join('');
  $('lines').onclick = e => { const b = e.target.closest('button'); if (b) playLine(L[+b.dataset.l].pv, +b.dataset.k); };
}
const pct = x => Math.round(x) + '%', moveNo = i => +fenAt(i).split(' ')[5];
function explain(i, P = G.plies, E = G.evals, r = G.rated[i]) {
  const p = P[i], a = E[i], b = E[i + 1], best = new Chess(i ? P[i - 1].fen : G.start).move(a.lines[0].pv[0]).san;
  const reply = b.lines[0] ? sanLine(p.fen, b.lines[0].pv, 1)[0].replace(/^\d+(\.|…)\s*/, '') : '', sgn = p.color === 'w' ? 1 : -1, ma = (a.score.mate || 0) * sgn, mb = (b.score.mate || 0) * sgn;
  if (b.score.over === p.color) return 'Checkmate.';
  if (b.score.over === 'd') return 'This ends the game in a draw.' + (r.loss >= 5 ? ` ${best} was stronger.` : '');
  if (r.kind === 'book') return 'A known opening move.';
  if (r.kind === 'forced') return 'The only legal move.';
  if (ERRORS.includes(r.kind)) {
    const why = ma > 0 && mb <= 0 ? `Missed a forced mate in ${ma}.` : mb < 0 && ma >= 0 ? `Allows mate in ${-mb}, starting with ${reply}.` : r.kind === 'miss' ? 'Your opponent had just slipped, and this lets the chance go.'.replace('Your', 'The') : `The strongest reply is ${reply}.`;
    return `${why} ${best} was best. Winning chances fell from ${pct(r.before)} to ${pct(r.after)}.`;
  }
  if (r.kind === 'brilliant') return `Gives up material and it works. Winning chances are ${pct(r.after)}.`;
  if (r.kind === 'great') return 'The only move that keeps the position. Every other choice is clearly worse.';
  if (mb > 0) return `Forces mate in ${mb}.` + (r.isBest ? '' : ` ${best} was the engine's first choice.`);
  return r.kind === 'best' ? `The engine's first choice. Winning chances are ${pct(r.after)}.` : `A sound move. The engine slightly prefers ${best}.`;
}
function drawCoach() {
  let h, p, b = ''; const low = r => KINDS[r.kind][0].toLowerCase();
  if (engineError) { h = 'Stockfish is not running'; p = esc(engineError) + '. Try Stockfish Lite in Settings, or reload the page.'; }
  else if (retry) { const m = G.plies[at], k = low(G.rated[at]); h = 'Find a better move'; p = `${esc(m.san)} was ${/^[aeiou]/.test(k) ? 'an' : 'a'} ${k}. Play something stronger for ${m.color === 'w' ? 'White' : 'Black'}.`; b = '<button data-a="answer">Show answer</button><button data-a="skip">Cancel</button>'; }
  else if (side.length) {
    const j = side.at(-1).auto && side.length > 1 ? side.length - 2 : side.length - 1, m = side[j], [P, E, i] = joined(j);
    h = m.r ? `${badge(m.r)}${esc(m.san)} is ${m.r.kind === 'best' ? 'best' : low(m.r)}` : esc(m.san); p = m.r ? esc(explain(i, P, E, m.r)) : 'Checking your move.';
    p += '</p><p class="chips">' + side.map((x, k) => { const n = x.fen.split(' ')[5] - (x.color === 'b' ? 1 : 0); return `<button data-j="${k}"${k === side.length - 1 ? ' aria-current="true"' : ''}>${x.color === 'w' ? n + '. ' : k ? '' : n + '… '}${esc(x.san)}${x.r ? `<em style="color:${KINDS[x.r.kind][2]}">${KINDS[x.r.kind][1]}</em>` : ''}</button>`; }).join('');
    b = G.plies.length ? '<button data-a="undo">Undo</button><button data-a="back">Back to game</button>' : '<button data-a="undo">Undo</button><button data-a="back">Reset</button>';
  } else if (!at) { h = G.plies.length ? 'Start of the game' : 'Analysis board'; p = G.plies.length ? 'Step through with the arrow keys, or move a piece to try your own idea.' : 'Move the pieces to explore any position. Turn on Play vs engine to have Stockfish answer.'; if (!G.plies.length) b = '<button data-a="import">Set up from PGN or FEN</button>'; }
  else {
    const m = G.plies[at - 1], r = G.rated[at - 1];
    if (!r) { h = esc(m.san); p = sf?.ready ? 'Reviewing this move.' : 'The review starts when Stockfish has loaded.'; }
    else { const k = low(r); h = `${badge(r)}${esc(m.san)} is ${['best', 'good', 'excellent', 'brilliant', 'great', 'forced'].includes(k) ? k : k === 'book' ? 'a book move' : (/^[aeiou]/.test(k) ? 'an ' : 'a ') + k}`; p = esc(explain(at - 1)); if (ERRORS.includes(r.kind)) b = '<button data-a="retry" class="pri">Retry</button><button data-a="best">Show best line</button>'; }
  }
  $('coach').innerHTML = `<h2>${h}</h2><p>${p}</p><div class="acts">${b}</div>`;
}
$('coach').onclick = e => {
  const t = e.target.closest('button'); if (!t) return; const a = t.dataset.a;
  if (t.dataset.j) go(at, side.slice(0, +t.dataset.j + 1), side.slice(+t.dataset.j + 1));
  if (a === 'undo') back(); if (a === 'back') go(at); if (a === 'skip') go(at + 1); if (a === 'import') openImport();
  if (a === 'best') { const pv = G.evals[at - 1].lines[0].pv; at--; side = []; playLine(pv, 0); }
  if (a === 'answer') playLine(G.evals[at].lines[0].pv, 0);
  if (a === 'retry') { go(at - 1); retry = true; draw(); }
};
let seen = -1;
function drawMoves() {
  const box = $('moves'); let h = '';
  G.plies.forEach((p, i) => {
    if (p.color === 'w' || !i) h += `<span>${moveNo(i)}</span>` + (p.color === 'b' ? '<span>…</span>' : '');
    const k = G.rated[i] && KINDS[G.rated[i].kind], loud = k && !['good', 'excellent', 'forced', 'book'].includes(G.rated[i].kind);
    h += `<button data-i="${i + 1}"${at === i + 1 ? ' aria-current="true"' : ''} title="${k ? k[0] : ''}"><em style="color:${loud ? k[2] : 'transparent'}">${loud ? k[1] : ''}</em>${esc(p.san)}</button>`;
  });
  const y = box.scrollTop; box.innerHTML = h; box.scrollTop = y;
  if (seen !== at) { seen = at; const c = box.querySelector('[aria-current]'); box.scrollTop = c ? c.offsetTop - box.offsetTop - box.clientHeight / 2 : 0; }
}
$('moves').onclick = e => { const b = e.target.closest('button'); if (b) go(+b.dataset.i); };
function drawGraph() {
  const s = $('graph'), n = G.plies.length; s.style.display = n ? '' : 'none'; const W = s.clientWidth, H = s.clientHeight; if (!n || !W) return;
  s.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const x = i => i / n * W, y = i => H - win(G.evals[i].score) / 100 * H, pts = G.evals.map((e, i) => e && [x(i), y(i)]).filter(Boolean);
  s.innerHTML = (pts.length > 1 ? `<path fill="#e4e4e4" d="M${pts[0][0]} ${H}L${pts.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}L${pts.at(-1)[0]} ${H}z"/>` : '') + `<path d="M0 ${H / 2}H${W}" stroke="#8a8a8a" stroke-width="1"/>` +
    G.rated.map((r, i) => r && G.evals[i + 1] && ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(r.kind) ? `<circle cx="${Math.min(W - 5, x(i + 1))}" cy="${Math.max(5, Math.min(H - 5, y(i + 1)))}" r="4" fill="${KINDS[r.kind][2]}"/>` : '').join('') + `<path d="M${Math.max(1, Math.min(W - 1, x(at)))} 0V${H}" stroke="${'#769a4a'}" stroke-width="2"/>`;
}
{ const s = $('graph'), seek = e => { const b = s.getBoundingClientRect(), i = Math.max(0, Math.min(G.plies.length, Math.round((e.clientX - b.left) / b.width * G.plies.length))); if (i !== at || side.length) go(i); };
  s.onpointerdown = e => { s.setPointerCapture(e.pointerId); seek(e); }; s.onpointermove = e => { if (e.buttons) seek(e); }; const ro = new ResizeObserver(() => { if (G) drawGraph(); }); ro.observe(s); }
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function who(c) {
  const n = c === 'w' ? G.white : G.black, e = c === 'w' ? G.we : G.be, pos = fenNow().split(' ')[0], left = {}; for (const ch of pos) if (/[a-z]/i.test(ch)) left[ch] = (left[ch] || 0) + 1;
  const o = c === 'w' ? 'b' : 'w', own = k => c === 'w' ? k.toUpperCase() : k, opp = k => c === 'w' ? k : k.toUpperCase(); let caps = '', bal = 0;
  for (const [k, full] of [['p', 8], ['n', 2], ['b', 2], ['r', 2], ['q', 1]]) { const m = Math.max(0, full - (left[opp(k)] || 0)); for (let i = 0; i < m; i++) caps += `<i class="${o}${k}${i === m - 1 ? ' gap' : ''}"></i>`; bal += ((left[own(k)] || 0) - (left[opp(k)] || 0)) * VAL[k]; }
  let clk = ''; if (!side.length) for (let i = at - 1; i >= 0; i--) if (G.plies[i].color === c) { clk = G.plies[i].clk || ''; break; }
  return `<div class="av ${c}">${esc(n[0].toUpperCase())}</div><div><p>${esc(n)} <em>${e ? `(${esc(e)})` : ''}</em></p><div class="cap">${caps}${bal > 0 ? `<span>+${bal}</span>` : ''}</div></div>${clk ? `<div class="clk${fenNow().split(' ')[1] === c ? ' on' : ''}">${esc(clk.replace(/^0:/, '').replace(/\.\d+$/, ''))}</div>` : ''}`;
}
function drawReport() {
  const ac = c => { const a = G.done && G.plies.length ? accuracy(G.plies, G.evals, G.rated, c) : null; return a == null ? '–' : a.toFixed(1); };
  $('acc').innerHTML = ['w', 'b'].map(c => `<div class="ab"><span><i class="dot ${c}"></i><span>${esc(c === 'w' ? G.white : G.black)}</span></span><strong>${ac(c)}</strong><span>Accuracy</span></div>`).join('');
  const n = (k, c) => G.rated.filter((r, i) => r?.kind === k && G.plies[i].color === c).length;
  $('counts').innerHTML = Object.entries(KINDS).filter(([k]) => k !== 'forced').map(([k, v]) => { const cell = c => `<button data-k="${k}" data-c="${c}"${n(k, c) ? '' : ' disabled'} aria-label="${v[0]}, ${c === 'w' ? 'White' : 'Black'}: ${n(k, c)}">${n(k, c)}</button>`; return `<div class="ct"><span>${v[0]}</span><span class="k" style="background:${v[2]}">${v[1]}</span>${cell('w')}${cell('b')}</div>`; }).join('');
  $('copyPgn').disabled = $('copySum').disabled = $('again').disabled = !G.done || !G.plies.length;
  const u = G.id && lib.get(G.id)?.url; $('site').hidden = !u; if (u) $('site').href = u;
}
$('counts').onclick = e => { const b = e.target.closest('button'); if (b) { tab('Moves'); jump(i => G.rated[i].kind === b.dataset.k && G.plies[i].color === b.dataset.c); } };
function draw() {
  if (!G || $('board').hidden) return;
  drawBoard(); drawEval(); drawEngine(); drawCoach(); drawMoves(); drawGraph(); if (!$('pReport').hidden) drawReport();
  $('opening').textContent = G.name ? `${G.name[1]} (${G.name[0]})` : ''; $('top').innerHTML = who(flipped ? 'w' : 'b'); $('bot').innerHTML = who(flipped ? 'b' : 'w');
  $('first').disabled = $('prev').disabled = !at && !side.length; $('next').disabled = !redo.length && (at === G.plies.length || side.length > 0); $('last').disabled = at === G.plies.length && !side.length;
  $('nextErr').disabled = !G.rated.some(r => r && ['miss', 'mistake', 'blunder'].includes(r.kind));
}
function tab(t) { for (const x of ['Moves', 'Report']) { $('p' + x).hidden = x !== t; $('t' + x).setAttribute('aria-selected', x === t); } draw(); }
$('tMoves').onclick = () => tab('Moves'); $('tReport').onclick = () => tab('Report');
$('first').onclick = () => go(0); $('prev').onclick = back; $('next').onclick = fwd; $('last').onclick = () => go(G.plies.length);
$('flip').onclick = () => { flipped = !flipped; draw(); };
// Skips to the viewer's own mistakes when it is known which side they played.
$('nextErr').onclick = () => { tab('Moves'); const u = G.id && mine(lib.get(G.id)), bad = i => ['miss', 'mistake', 'blunder'].includes(G.rated[i].kind), own = u && G.rated.some((r, i) => r && bad(i) && G.plies[i].color === u); jump(i => bad(i) && (!own || G.plies[i].color === u)); };
$('live').onchange = () => { keep('live', +$('live').checked); live(); draw(); };
$('again').onclick = () => { if (sf?.ready) { tab('Moves'); review(G); } };
addEventListener('keydown', e => {
  if (/TEXTAREA|SELECT|INPUT/.test(e.target.tagName) && e.target.type !== 'checkbox' || e.ctrlKey || e.metaKey || e.altKey || !G || $('board').hidden || $('imp').open) return;
  const f = { ArrowLeft: back, ArrowRight: fwd, ArrowUp: () => go(0), ArrowDown: () => go(G.plies.length), Home: () => go(0), End: () => go(G.plies.length), f: () => $('flip').click(), Escape: () => side.length && go(at) }[e.key];
  if (f) { e.preventDefault(); f(); }
});

/* ---------- copying ---------- */
const NAG = { brilliant: '$3', great: '$1', inaccuracy: '$6', miss: '$2', mistake: '$2', blunder: '$4' };
function annotated() {
  const q = s => String(s).replace(/["\\]/g, ''), std = G.start.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');
  return Object.entries(G.headers).filter(([k, v]) => v && !['Result', 'SetUp', 'FEN'].includes(k)).map(([k, v]) => `[${k} "${q(v)}"]`).join('\n') + `\n[Result "${G.result || '*'}"]\n[Annotator "Stockfish 19"]` + (std ? '' : `\n[SetUp "1"]\n[FEN "${G.start}"]`) + '\n\n' + G.plies.map((p, i) => {
    const r = G.rated[i], s = G.evals[i + 1].score; let o = `${moveNo(i)}${p.color === 'w' ? '.' : '...'} ${p.san}`;
    if (NAG[r?.kind]) o += ' ' + NAG[r.kind]; if (!s.over) o += ` { [%eval ${s.mate !== undefined ? '#' + s.mate : (s.cp / 100).toFixed(2)}] }`;
    if (r && ERRORS.includes(r.kind)) o += ` (${sanLine(fenAt(i), G.evals[i].lines[0].pv, 6).join(' ').replace('…', '...')})`; return o;
  }).join(' ') + ' ' + (G.result || '*');
}
function summary() {
  const a = c => accuracy(G.plies, G.evals, G.rated, c)?.toFixed(1) ?? '–';
  return [`${G.white} vs ${G.black} ${G.result}`, G.name ? `${G.name[1]} (${G.name[0]})` : '', `Accuracy: ${a('w')} / ${a('b')}`, ...G.plies.map((p, i) => ERRORS.includes(G.rated[i]?.kind) ? `${moveNo(i)}${p.color === 'w' ? '.' : '...'} ${p.san}: ${KINDS[G.rated[i].kind][0].toLowerCase()}. ${explain(i)}` : '')].filter(Boolean).join('\n');
}
const copy = async t => { try { await navigator.clipboard.writeText(t); $('copied').textContent = 'Copied'; } catch { $('copied').textContent = 'The browser blocked copying.'; } setTimeout(() => $('copied').textContent = '', 3000); };
$('copyPgn').onclick = () => copy(annotated()); $('copySum').onclick = () => copy(summary());

/* ---------- games list ---------- */
const mine = g => g?.u || (same(g?.w, $('user').value) ? 'w' : same(g?.b, $('user').value) ? 'b' : '');
const outcome = g => { const c = mine(g); return g.res === '1/2-1/2' ? 'draw' : !g.res || !c ? '' : (g.res === '1-0') === (c === 'w') ? 'win' : 'loss'; };
const LET = { win: 'W', loss: 'L', draw: 'D' }; let page = 50, armed = null;
function listed() {
  const q = $('q').value.trim().toLowerCase(), tc = $('fTc').value, r = $('fRes').value, d = $('fDone').value;
  return [...lib.map.values()].filter(g => (!q || `${g.w} ${g.b} ${g.op} ${g.eco}`.toLowerCase().includes(q)) && (!tc || g.tc === tc) && (!r || outcome(g) === r) && (!d || !!g.done === (d === '1'))).sort((a, b) => b.t - a.t);
}
const day = t => t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
function drawGames() {
  if ($('games').hidden) return;
  const any = lib.map.size > 0, tcs = [...new Set([...lib.map.values()].map(g => g.tc).filter(Boolean))].sort(), was = $('fTc').value;
  if ($('fTc').options.length !== tcs.length + 1) { $('fTc').replaceChildren(new Option('All time controls', ''), ...tcs.map(t => new Option(t, t))); $('fTc').value = tcs.includes(was) ? was : ''; }
  $('bar').hidden = $('tableBox').hidden = !any; $('empty').hidden = any || $('loadBtn').disabled;
  const L = listed(), left = L.filter(g => !g.done && !g.bad).length;
  $('batch').textContent = auto ? `Stop (${left} left)` : `Review all (${left})`; $('batch').disabled = !auto && (!left || !sf?.ready);
  $('rows').innerHTML = L.slice(0, page).map(g => {
    const o = outcome(g), now = job?.id === g.id, p = c => `<div><i class="dot ${c}"></i><span>${esc(c === 'w' ? g.w : g.b)}</span><em>${esc((c === 'w' ? g.we : g.be) || '')}</em></div>`;
    return `<tr data-id="${esc(g.id)}"><td><span class="r ${o}">${o ? LET[o] : esc((g.res || '–').replace('1/2-1/2', '½'))}</span></td><td><div class="pl">${p('w')}${p('b')}</div></td><td class="c2"><div class="op" title="${esc(g.op)}">${esc(g.op || '–')}</div></td><td class="c3">${esc(g.tc || '–')}</td><td class="num">${g.done ? `${g.aw ?? '–'}<br>${g.ab ?? '–'}` : `<button class="rv">${g.bad ? 'Unreadable' : now ? 'Reviewing' : 'Review'}</button>`}</td><td class="c3 num">${Math.ceil(g.n / 2)}</td><td class="c2">${day(g.t)}</td><td class="num"><button class="icb del${armed === g.id ? ' arm' : ''}" aria-label="Delete game">${armed === g.id ? 'Delete?' : '<svg class="ic"><use href="assets/icons.svg#trash-2"/></svg>'}</button></td></tr>`;
  }).join('') || '<tr><td colspan="8" class="mute">No games match these filters.</td></tr>';
  $('more').hidden = L.length <= page; $('older').hidden = !feed;
}
$('rows').onclick = e => {
  const id = e.target.closest('tr')?.dataset.id; if (!id) return;
  if (!e.target.closest('.del')) { location.hash = '#/game/' + id; return; }
  if (armed !== id) { armed = id; return drawGames(); }
  armed = null; if (job?.id === id) { run++; sf.cancelReview(); job = null; status(); } if (G?.id === id) G = null; lib.del(id); drawGames(); pump();
};
for (const f of ['q', 'fTc', 'fRes', 'fDone']) $(f).oninput = () => { page = 50; drawGames(); };
$('more').onclick = () => { page += 50; drawGames(); };
$('batch').onclick = () => { auto = !auto; if (!auto && job && job !== G) { run++; sf.cancelReview(); job = null; status(); } pump(); drawGames(); };
const msg = (t, bad) => { $('msg').textContent = t || lib.error; $('msg').classList.toggle('bad', !!bad); };

/* ---------- loading by username ---------- */
const siteNow = () => document.querySelector('[name=site]:checked').value;
let loadTok = 0;
async function load(quiet) {
  const user = $('user').value.trim(), site = siteNow(), tok = ++loadTok; if (!user) return $('user').focus();
  $('loadBtn').disabled = true; feed = null; msg('Loading games.'); $('ratings').innerHTML = ''; drawGames();
  try {
    const f = await connect(site, user); if (tok !== loadTok) return;
    keep('user', user); keep('site', site); feed = f; $('ratings').innerHTML = f.ratings.map(([k, v]) => `<span>${k}<b>${esc(v)}</b></span>`).join('');
    await more(tok, quiet);
  } catch (e) { if (tok === loadTok) msg(e.message, true); }
  finally { if (tok === loadTok) { $('loadBtn').disabled = false; drawGames(); } }
}
async function more(tok, quiet) {
  const got = await feed.more(); if (tok !== loadTok) return;
  if (!got) { feed = null; return msg('No older games to load.'); }
  const fresh = got.filter(g => !lib.has(g.id));
  for (let i = 0; i < fresh.length; i += 25) { lib.put(...fresh.slice(i, i + 25).map(g => ({ ...g, ...glance(g.pgn), done: false }))); if (fresh.length > 60) msg(`Loading games: ${Math.min(i + 25, fresh.length)} of ${fresh.length}`); await new Promise(r => setTimeout(r)); if (tok !== loadTok) return; }
  msg(fresh.length ? `${fresh.length} new game${fresh.length === 1 ? '' : 's'} loaded.` : quiet ? '' : 'You already have the latest games.');
}
$('connect').onsubmit = e => { e.preventDefault(); load(); };
$('older').onclick = async () => { $('older').disabled = true; msg('Loading older games.'); try { await more(loadTok); page += 50; } catch (e) { msg(e.message, true); } $('older').disabled = false; drawGames(); };

/* ---------- importing ---------- */
const openImport = () => { $('err').textContent = ''; $('imp').showModal(); $('pgn').focus(); };
$('importBtn').onclick = openImport;
async function importText(text) {
  const all = splitGames(text); let last = null, add = 0, bad = 0, why = '';
  for (let i = 0; i < all.length; i++) {
    try { const g = readGame(all[i]); if (!g.plies.length) { if (all.length === 1) { $('imp').close(); G = null; openPosition(g); return; } bad++; continue; } const r = toRecord(g); last = r.id; if (!lib.has(r.id)) { lib.put({ ...r, done: false }); add++; } } catch (e) { bad++; why = e.message; }
    if (i % 10 === 9) { $('go').textContent = `${i + 1} of ${all.length}`; await new Promise(r => setTimeout(r)); }
  }
  $('go').textContent = 'Import';
  if (!last) { if (!$('imp').open) openImport(); $('err').textContent = all.length > 1 ? 'None of those games could be read.' : why || 'Paste a game first.'; return; }
  $('pgn').value = ''; if ($('imp').open) $('imp').close();
  if (all.length === 1) location.hash = '#/game/' + last;
  else { location.hash = '#/games'; msg(`${add} game${add === 1 ? '' : 's'} added.` + (all.length - add - bad ? ` ${all.length - add - bad} already here.` : '') + (bad ? ` ${bad} skipped because they are not standard chess or could not be read.` : '')); drawGames(); }
}
$('go').onclick = () => importText($('pgn').value);
$('file').onclick = () => $('fileIn').click();
const files = async fs => { const t = []; for (const f of fs) t.push(await f.text()); if (t.length) importText(t.join('\n\n')); };
$('fileIn').onchange = async e => { await files([...e.target.files]); e.target.value = ''; };
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); files([...e.dataTransfer.files]); });
$('sample').onclick = () => importText(SAMPLE);

/* ---------- insights ---------- */
function drawInsights() {
  const my = [...lib.map.values()].filter(mine).sort((a, b) => b.t - a.t), done = my.filter(g => g.done && (mine(g) === 'w' ? g.aw : g.ab) != null), ac = g => mine(g) === 'w' ? g.aw : g.ab, mean = x => x.length ? (x.reduce((a, b) => a + b, 0) / x.length).toFixed(1) : '–', n = o => my.filter(g => outcome(g) === o).length;
  if (!my.length) { $('ins').innerHTML = '<p class="mute">Load games with your username and your results show up here.</p>'; return; }
  const score = Math.round((n('win') + n('draw') / 2) / my.length * 100), rec = done.slice(0, 30).reverse(), ops = new Map();
  for (const g of my) { if (!g.op) continue; const k = g.op.split(':')[0] + '|' + (mine(g) === 'w' ? 'White' : 'Black'), o = ops.get(k) || { win: 0, draw: 0, loss: 0, a: [] }; const r = outcome(g); if (r) o[r]++; if (g.done && ac(g) != null) o.a.push(ac(g)); ops.set(k, o); }
  const top = [...ops].map(([k, o]) => [...k.split('|'), o, o.win + o.draw + o.loss]).sort((a, b) => b[3] - a[3]).slice(0, 12), C = { win: '#5f8a36', draw: '#666', loss: '#b04237' };
  $('ins').innerHTML = `<div class="kp"><div><strong>${my.length}</strong>Games</div><div><strong>${n('win')} / ${n('draw')} / ${n('loss')}</strong>Won, drawn, lost</div><div><strong>${score}%</strong>Score</div><div><strong>${mean(done.map(ac))}</strong>Average accuracy</div><div><strong>${mean(done.map(g => mine(g) === 'w' ? g.ew : g.eb))}</strong>Mistakes per game</div></div>` +
    (rec.length ? `<div class="card"><h2>Accuracy in your last ${rec.length} reviewed games</h2><div class="bars">${rec.map(g => `<a class="${outcome(g)}" href="#/game/${esc(g.id)}" style="height:${ac(g)}%" title="${ac(g)} against ${esc(mine(g) === 'w' ? g.b : g.w)}, ${day(g.t)}" aria-label="${ac(g)} against ${esc(mine(g) === 'w' ? g.b : g.w)}"></a>`).join('')}</div><div class="key"><span><i style="background:#56713a"></i>Won</span><span><i style="background:#666"></i>Drawn</span><span><i style="background:#8e3c33"></i>Lost</span></div></div>` : '<p class="mute" style="margin-bottom:20px">Review some games to see your accuracy over time.</p>') +
    `<div class="card"><h2>Openings</h2><table><thead><tr><th>Opening</th><th class="c2">Played as</th><th class="num">Games</th><th>Won, drawn, lost</th><th class="num">Accuracy</th></tr></thead><tbody>${top.map(([k, c, o, t]) => `<tr><td>${esc(k)}</td><td class="c2">${c}</td><td class="num">${t}</td><td><div class="wdl">${['win', 'draw', 'loss'].map(r => o[r] ? `<i style="flex:${o[r]};background:${C[r]}">${o[r]}</i>` : '').join('')}</div></td><td class="num">${mean(o.a)}</td></tr>`).join('')}</tbody></table></div>`;
}

/* ---------- settings ---------- */
{ const m = maxThreads(); $('sTh').replaceChildren(...Array.from({ length: m }, (_, i) => new Option(i + 1, i + 1))); $('sTh').value = Math.min(m, +pref('threads', Math.max(1, m > 4 ? m - 2 : m - 1))); if (!$('sTh').value) $('sTh').value = 1; if (m === 1) { $('sTh').disabled = true; $('thNote').textContent = 'This browser or host only allows one thread.'; }
  const phone = matchMedia('(pointer:coarse)').matches && innerWidth < 900; $('sKind').value = pref('kind', phone ? 'lite' : 'full'); $('sDepth').value = pref('depth', '16'); $('live').checked = pref('live', '1') === '1';
  $('sKind').onchange = () => { keep('kind', $('sKind').value); boot(); }; $('sTh').onchange = () => { keep('threads', $('sTh').value); boot(); }; $('sDepth').onchange = () => keep('depth', $('sDepth').value);
  const T = { green: ['#ebecd0', '#739552'], brown: ['#f0d9b5', '#b58863'], blue: ['#dee3e6', '#8ca2ad'], grey: ['#d4d4d4', '#7d7d7d'] };
  const paint = () => { const t = pref('board', 'green'); document.documentElement.dataset.board = t; $('themes').innerHTML = Object.entries(T).map(([k, [a, b]]) => `<button role="radio" aria-checked="${k === t}" aria-label="${k}" data-t="${k}"><svg viewBox="0 0 2 2"><path fill="${a}" d="M0 0h2v2H0z"/><path fill="${b}" d="M1 0h1v1H1zM0 1h1v1H0z"/></svg></button>`).join(''); };
  $('themes').onclick = e => { const b = e.target.closest('button'); if (b) { keep('board', b.dataset.t); paint(); } }; paint();
  $('wipe').onclick = () => { const b = $('wipe'); if (b.dataset.sure) { auto = false; run++; sf?.cancelReview(); job = null; G = null; lib.clear(); delete b.dataset.sure; b.textContent = 'Delete all games'; drawSettings(); status(); } else { b.dataset.sure = 1; b.textContent = 'Click again to delete'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Delete all games'; }, 4000); } }; }
function drawSettings() { const n = lib.map.size, d = [...lib.map.values()].filter(g => g.done).length; $('saved').textContent = `${n} game${n === 1 ? '' : 's'}, ${d} reviewed. Stored in this browser only.`; }

/* ---------- pages ---------- */
function openPosition(g) {
  G = g; at = 0; side = []; redo = []; retry = replyDue = false; liveLines = null; seen = -1; flipped = !g.id && !g.plies.length && g.start.split(' ')[1] === 'b';
  if (location.hash === '#/board') route(); else location.hash = '#/board';
}
function route() {
  const [, p = 'games', id] = location.hash.split('/'); let v = p === 'game' ? 'board' : ['games', 'board', 'insights', 'settings'].includes(p) ? p : 'games';
  if (p === 'game') {
    const rec = lib.get(id); if (!rec) { location.replace('#/games'); return; }
    if (G?.id !== id) {
      if (job?.id === id) G = job; else { try { G = readGame(rec.pgn); } catch (e) { lib.put({ ...rec, bad: true }); location.replace('#/games'); setTimeout(() => msg(e.message, true)); return; } G.id = id; if (rec.done) try { applyReview(G, rec); } catch { } }
      // The site's own names and ratings, where the PGN lacks them.
      G.we ||= rec.we; G.be ||= rec.be; at = 0; side = []; redo = []; retry = replyDue = false; liveLines = null; seen = -1; flipped = mine(rec) === 'b';
    }
  } else if (v === 'board' && !G) G = readGame(new Chess().fen());
  if (v === 'board' && p === 'board' && G?.id) { location.replace('#/game/' + G.id); return; }
  for (const s of document.querySelectorAll('.page')) s.hidden = s.id !== v;
  for (const a of document.querySelectorAll('#nav [data-p]')) a.dataset.p === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  if (v === 'board') {
    if (!G.done && job !== G && sf?.ready) { if (job) { run++; sf.cancelReview(); job = null; } if (G.plies.length) review(G); else { G.done = true; live(); } } else live();
    if (!G.plies.length) G.done = true; draw();
  } else { liveTok++; sf?.cancelLive(); if (v === 'games') drawGames(); if (v === 'insights') drawInsights(); if (v === 'settings') drawSettings(); }
  document.title = v === 'board' && G.plies.length ? `${G.white} vs ${G.black} | Chess Analyser` : 'Chess Analyser';
}
addEventListener('hashchange', route);
$('user').value = pref('user', ''); document.querySelector(`[name=site][value=${pref('site', 'chesscom') === 'lichess' ? 'lichess' : 'chesscom'}]`).checked = true;
await Promise.all([lib.open(), loadBook()]);
route(); msg(''); boot(); if ($('user').value) load(true);
