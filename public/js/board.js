// The board: drawing, dragging, click-to-move, promotion and move animation.
import { Chess } from './chess.js';
export class Board {
  constructor(el, onMove) {
    this.el = el; this.onMove = onMove; this.s = { fen: new Chess().fen(), flip: false }; this.pick = null; let d = null;
    const at = e => document.elementsFromPoint(e.clientX, e.clientY).find(x => x.dataset?.s)?.dataset.s;
    el.onpointerdown = e => {
      const s = at(e); if (!s || e.button || this.promo) return; e.preventDefault(); document.activeElement?.blur?.();
      const c = new Chess(this.s.fen), p = c.get(s), was = this.pick;
      if (was && was !== s && this.play(was, s)) return;
      this.pick = p && p.color === c.turn() ? s : null; this.draw();
      if (this.pick) { d = { s, was, x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); }
    };
    el.onpointermove = e => {
      if (!d) return; const x = e.clientX - d.x, y = e.clientY - d.y; if (!d.on && Math.hypot(x, y) < 5) return;
      const p = el.querySelector(`[data-s=${d.s}] .pc`); if (!p) return; d.on = true; p.classList.add('drag'); p.parentNode.style.zIndex = 5; p.style.transform = `translate(${x}px,${y}px)`;
      const o = at(e); if (o !== d.over) { el.querySelector('.over')?.classList.remove('over'); el.querySelector(`[data-s=${o}]`)?.classList.add('over'); d.over = o; }
    };
    el.onpointerup = e => { if (!d) return; const o = d, s = at(e); d = null; if (o.on) { if (!s || s === o.s || !this.play(o.s, s, true)) { this.pick = null; this.draw(); } } else if (o.was === o.s) { this.pick = null; this.draw(); } };
    el.onpointercancel = () => { d = null; this.pick = null; this.draw(); };
    this.busy = () => !!d;
  }
  play(from, to, dragged) {
    const c = new Chess(this.s.fen), ok = c.moves({ verbose: true }).filter(m => m.from === from && m.to === to);
    if (!ok.length) return false;
    this.noSlide = dragged; this.pick = null;
    if (ok.length === 1) { this.onMove(ok[0].san); return true; }
    const p = this.promo = document.createElement('div'); p.className = 'promo'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Promote to');
    p.innerHTML = [['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']].map(([k, n]) => `<button data-p="${k}" aria-label="${n}"><span class="pc ${c.turn()}${k}"></span></button>`).join('');
    p.onpointerdown = e => e.stopPropagation();
    p.onclick = e => { const b = e.target.closest('button'); this.closePromo(); if (b) this.onMove(ok.find(m => m.promotion === b.dataset.p).san); else this.draw(); };
    this.el.append(p); p.querySelector('button').focus(); return true;
  }
  closePromo() { this.promo?.remove(); this.promo = null; }
  // s: { fen, flip, last: {from,to}, tag: [symbol, colour], arrows: [[uci, colour]] }
  set(s) {
    const old = this.s; this.s = s;
    if (old.fen !== s.fen) { this.pick = null; this.closePromo(); }
    if (this.busy()) return;
    this.draw();
    const m = s.last;
    if (old.fen !== s.fen && m && !this.noSlide && old.flip === s.flip && new Chess(old.fen).get(m.from) && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
      const a = this.el.querySelector(`[data-s=${m.from}]`), b = this.el.querySelector(`[data-s=${m.to}]`), p = b?.querySelector('.pc');
      if (p) { b.style.zIndex = 4; p.animate([{ transform: `translate(${a.offsetLeft - b.offsetLeft}px,${a.offsetTop - b.offsetTop}px)` }, { transform: 'none' }], { duration: 140, easing: 'ease-out' }); }
    }
    this.noSlide = false;
  }
  draw() {
    const { fen, flip, last, tag, arrows = [] } = this.s, c = new Chess(fen), can = this.pick ? c.moves({ square: this.pick, verbose: true }).map(m => m.to) : []; let h = '';
    for (let i = 0; i < 64; i++) {
      const r = i >> 3, f = i & 7, s = 'abcdefgh'[flip ? 7 - f : f] + (flip ? r + 1 : 8 - r), p = c.get(s);
      const cl = ['sq', (r + f) % 2 && 'd', last && (s === last.from || s === last.to) && 'last', s === this.pick && 'on', can.includes(s) && 'can', p && 'has', p?.type === 'k' && p.color === c.turn() && c.inCheck() && 'chk'].filter(Boolean).join(' ');
      h += `<div class="${cl}" data-s="${s}">${f ? '' : `<small class="r">${s[1]}</small>`}${r < 7 ? '' : `<small class="f">${s[0]}</small>`}${p ? `<div class="pc ${p.color}${p.type}"></div>` : ''}${tag && s === last?.to ? `<div class="tag" style="background:${tag[1]}">${tag[0]}</div>` : ''}</div>`;
    }
    const xy = s => { const x = s.charCodeAt(0) - 97, y = 8 - +s[1]; return flip ? [7.5 - x, 7.5 - y] : [x + .5, y + .5]; };
    h += `<svg class="arrows" viewBox="0 0 8 8">` + arrows.map(([u, col]) => {
      const [x1, y1] = xy(u.slice(0, 2)), [x2, y2] = xy(u.slice(2, 4)), d = Math.hypot(x2 - x1, y2 - y1), a = (x2 - x1) / d, b = (y2 - y1) / d, x = x2 - a * .4, y = y2 - b * .4;
      return `<path opacity=".8" fill="${col}" d="M${x1 + a * .3 - b * .075} ${y1 + b * .3 + a * .075}L${x - b * .075} ${y + a * .075}L${x - b * .21} ${y + a * .21}L${x2} ${y2}L${x + b * .21} ${y - a * .21}L${x + b * .075} ${y - a * .075}L${x1 + a * .3 + b * .075} ${y1 + b * .3 - a * .075}z"/>`;
    }).join('') + '</svg>';
    this.el.innerHTML = h; if (this.promo) this.el.append(this.promo);
  }
}
