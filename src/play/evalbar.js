// Engine bar for the stream stage: a slim White/Black bar in the gap left of the board, shown for a few minutes
// when a viewer asks for the engine (the chat bot turns it on through the stream control service).
// It runs its own engine with 1 thread and a small hash, so it doesn't take the CPU the stream's encoder needs,
// and each position gets at most depth 18 (in bullet the next move usually comes first anyway).

import { Engine } from './engine.js';

const DEPTH = 18;

export class EvalBar {
  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'eval-bar';
    this.el.innerHTML = '<div class="eval-fill"></div><span class="eval-num"></span>';
    this.engine = null;
    this.fen = null;
    this.on = false;
  }

  // host: the board's .board-wrap (WatchView rebuilds it on a new channel, so this is called every tick).
  attach(host) { if (host && this.el.parentNode !== host) host.append(this.el); }

  show(on) {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle('on', on);
    if (!on) { this.engine?.stop(); this.fen = null; this.set(50, ''); }
  }

  // watch: the WatchView, for its position, last move, orientation and variant.
  update(watch) {
    if (!this.on || !watch?.fen) return;
    this.el.classList.toggle('flip', watch.orientation === 'black');
    const fen = fullFen(watch.fen, watch.lastMove);
    if (fen === this.fen) return;
    this.fen = fen;
    if (!this.engine) { this.engine = new Engine(); this.engine.threads = 1; this.engine.hash = 32; }
    const variant = watch.variant === 'kingOfTheHill' ? 'kingOfTheHill' : 'standard';
    this.engine.analyze({
      fen, variant, multiPv: 1, depth: DEPTH,
      onInfo: (i) => { if (i.multiPv === 1 && this.fen === fen) this.show1(i); },
    }).catch((e) => console.warn(`eval bar: ${e.message}`));
  }

  show1({ cp, mate }) {
    if (mate != null) return this.set(mate > 0 ? 100 : 0, `M${Math.abs(mate)}`);
    this.set(whitePct(cp), `${cp > 0 ? '+' : cp < 0 ? '−' : ''}${(Math.abs(cp) / 100).toFixed(1)}`);
  }

  // pct: White's share of the bar. The number sits at the leading side's end.
  set(pct, text) {
    this.el.querySelector('.eval-fill').style.height = `${pct}%`;
    const num = this.el.querySelector('.eval-num');
    num.textContent = text;
    num.classList.toggle('white', pct >= 50);
  }
}

// Lichess's winning-chances curve, as a 0-100 share for White.
export const whitePct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

// TV sometimes sends only the piece placement (WatchView then adds " w"): work out whose turn it is from the
// piece that just moved, and guess castling rights from where kings and rooks stand.
export function fullFen(fen, lastMove) {
  const parts = fen.split(' ');
  if (parts.length >= 4) return fen;
  const placement = parts[0];
  const at = squareMap(placement);
  let turn = parts[1] || 'w';
  if (lastMove && lastMove.length >= 4) {
    const piece = at[lastMove.slice(2, 4)] || at[lastMove.slice(0, 2)];
    if (piece) turn = piece === piece.toUpperCase() ? 'b' : 'w';
    else turn = lastMove[1] <= '4' ? 'b' : 'w';          // castling sent as king-takes-rook: an emptied square
  }
  const castle = [
    at.e1 === 'K' && at.h1 === 'R' ? 'K' : '', at.e1 === 'K' && at.a1 === 'R' ? 'Q' : '',
    at.e8 === 'k' && at.h8 === 'r' ? 'k' : '', at.e8 === 'k' && at.a8 === 'r' ? 'q' : '',
  ].join('') || '-';
  return `${placement} ${turn} ${castle} - 0 1`;
}

function squareMap(placement) {
  const at = {};
  placement.split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else { at[`${'abcdefgh'[f]}${8 - r}`] = ch; f++; }
    }
  });
  return at;
}
