// Runs one Stockfish and shares it between live analysis and game review.
// Live requests go first; an interrupted review search is put back in the queue.
const SIZES = { 'stockfish-19': 99076105, 'stockfish-19-single': 99169054, 'stockfish-19-lite': 1697617, 'stockfish-19-lite-single': 1845971 };
const CACHE = 'stockfish-19.0.2';

async function fetchWasm(url, size, onProgress) {
  let store = null;
  try { store = await caches.open(CACHE); const hit = await store.match(url); if (hit) return await hit.blob(); } catch { }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The engine file could not be downloaded (${res.status})`);
  const parts = [], reader = res.body.getReader(); let got = 0;
  for (; ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(1, got / size)); }
  const blob = new Blob(parts, { type: 'application/wasm' });
  try { await store?.put(url, new Response(blob, { headers: { 'Content-Type': 'application/wasm' } })); } catch { }
  return blob;
}

export const maxThreads = () => self.crossOriginIsolated ? Math.max(1, Math.min(32, navigator.hardwareConcurrency || 2)) : 1;

export class Stockfish {
  constructor() { this.queue = []; this.wait = null; this.cur = null; this.ready = false; }
  async start(kind, threads, onProgress) {
    const name = `stockfish-19${kind === 'lite' ? '-lite' : ''}${self.crossOriginIsolated ? '' : '-single'}`;
    const blob = await fetchWasm(new URL(`../engine/${name}.wasm`, import.meta.url).href, SIZES[name], onProgress);
    const wasm = URL.createObjectURL(blob.type === 'application/wasm' ? blob : new Blob([blob], { type: 'application/wasm' }));
    const w = this.w = new Worker(new URL(`../engine/${name}.js`, import.meta.url).href + '#' + encodeURIComponent(wasm));
    await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('Stockfish took too long to start')), 60000);
      w.onerror = e => { clearTimeout(t); no(new Error(e.message || 'Stockfish could not start')); };
      w.onmessage = e => { if (e.data === 'uciok') { w.postMessage('isready'); } if (e.data === 'readyok') { clearTimeout(t); ok(); } };
      w.postMessage('uci'); w.postMessage('setoption name Hash value ' + (kind === 'lite' ? 64 : 128));
      if (self.crossOriginIsolated) w.postMessage('setoption name Threads value ' + threads);
    });
    w.onmessage = e => this.line(String(e.data));
    w.onerror = e => { const err = new Error(e.message || 'Stockfish stopped'); this.ready = false; for (const j of [this.cur, this.wait, ...this.queue]) j?.no(err); this.cur = this.wait = null; this.queue = []; this.onDeath?.(err); };
    this.name = name; this.ready = true; this.pump();
  }
  close() { this.w?.terminate(); this.ready = false; for (const j of [this.cur, this.wait, ...this.queue]) j?.ok(null); this.cur = this.wait = null; this.queue = []; }
  // Both return the lines found, or null if the request was dropped.
  live(req, onInfo) {
    this.cancelLive();
    return new Promise((ok, no) => { this.wait = { req, onInfo, ok, no, live: true }; if (this.cur) this.halt(); else this.pump(); });
  }
  review(req) { return new Promise((ok, no) => { this.queue.push({ req, ok, no }); this.pump(); }); }
  cancelLive() { if (this.wait) { this.wait.ok(null); this.wait = null; } if (this.cur?.live && !this.cur.drop) { this.cur.drop = true; this.halt(); } }
  cancelReview() { for (const j of this.queue) j.ok(null); this.queue = []; if (this.cur && !this.cur.live) { this.cur.drop = true; this.halt(); } }
  halt() { if (!this.cur.halted) { this.cur.halted = true; this.w.postMessage('stop'); } }
  pump() {
    if (!this.ready || this.cur) return;
    const j = this.cur = this.wait || this.queue.shift() || null; if (!j) return;
    if (j === this.wait) this.wait = null;
    j.halted = false; j.lines = []; const { start, moves, white, depth, ms, multi } = j.req; j.sign = white ? 1 : -1;
    const p = c => this.w.postMessage(c);
    p('setoption name MultiPV value ' + multi);
    p(`position fen ${start}` + (moves.length ? ' moves ' + moves.join(' ') : ''));
    p(`go depth ${depth}` + (ms ? ' movetime ' + ms : ''));
  }
  line(s) {
    const j = this.cur; if (!j) return;
    if (s.startsWith('info') && s.includes(' pv ') && !s.includes('bound')) {
      if (j.drop) return;
      const n = k => +(s.match(new RegExp(' ' + k + ' (-?\\d+)')) || [])[1], mate = s.includes(' score mate '), v = n(mate ? 'mate' : 'cp') * j.sign;
      j.lines[(n('multipv') || 1) - 1] = { score: mate ? { mate: v } : { cp: v }, pv: s.split(' pv ')[1].trim().split(' '), depth: n('depth') };
      j.nps = n('nps'); j.onInfo?.(j.lines, j.nps);
    } else if (s.startsWith('bestmove')) {
      this.cur = null;
      if (j.drop) j.ok(null);
      else if (!j.live && j.halted) this.queue.unshift(j);
      else j.ok(j.lines.filter(Boolean));
      this.pump();
    }
  }
}
