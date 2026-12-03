// A small interactive chess board (DOM, no dependencies). Click or drag to move.
import { squareToCell } from '../events.js';

const FILES = 'abcdefgh';
const PIECE_URL = (color, type) => `/assets/pieces/cburnett/${color}${type.toUpperCase()}.svg`;

function cellToSquare(col, row, orientation) {
  return orientation === 'black' ? FILES[7 - col] + (row + 1) : FILES[col] + (8 - row);
}

export class Board {
  // onMove(uci) is called when the user makes a legal move.
  constructor(el, { onMove }) {
    this.el = el;
    this.onMove = onMove;
    this.orientation = 'white';
    this.pieces = new Map();       // square -> {color, type}
    this.dests = new Map();        // from -> [to]
    this.movable = null;           // 'white' | 'black' | null
    this.selected = null;
    this.lastMove = null;
    this.check = null;
    this.drag = null;

    el.classList.add('board');
    el.innerHTML = '<div class="hl-layer"></div><div class="piece-layer"></div><div class="coords"></div><div class="promo" hidden></div>';
    this.hlLayer = el.querySelector('.hl-layer');
    this.pieceLayer = el.querySelector('.piece-layer');
    this.coords = el.querySelector('.coords');
    this.promo = el.querySelector('.promo');

    el.addEventListener('pointerdown', (e) => this.pointerDown(e));
    addEventListener('pointermove', (e) => this.pointerMove(e));
    addEventListener('pointerup', (e) => this.pointerUp(e));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Page-space rectangle of the board, for the effects canvas (which is position: fixed).
  rect() {
    const r = this.el.getBoundingClientRect();
    return { x: r.left, y: r.top, size: r.width };
  }

  // chess: a chess.js instance for the current position.
  set({ chess, orientation, lastMove, movable, hill }) {
    this.hill = !!hill;  // King of the Hill: mark d4, e4, d5, e5
    const flipped = orientation && orientation !== this.orientation;
    if (orientation) this.orientation = orientation;
    const prev = this.pieces;
    this.pieces = new Map();
    for (const row of chess.board()) for (const p of row) if (p) this.pieces.set(p.square, { color: p.color, type: p.type });
    this.lastMove = lastMove || null;
    this.check = chess.inCheck() ? chess.board().flat().find((p) => p && p.type === 'k' && p.color === chess.turn())?.square : null;
    this.movable = movable || null;
    this.dests = new Map();
    if (this.movable && this.movable[0] === chess.turn()) {
      for (const m of chess.moves({ verbose: true })) {
        if (!this.dests.has(m.from)) this.dests.set(m.from, []);
        if (!this.dests.get(m.from).includes(m.to)) this.dests.get(m.from).push(m.to);
      }
    }
    if (this.selected && !this.dests.has(this.selected)) this.selected = null;
    this.render(flipped ? null : prev);
  }

  render(prev) {
    // Pieces. Animate the piece that just moved from its old square.
    const frag = document.createDocumentFragment();
    const [lf, lt] = this.lastMove ? [this.lastMove.slice(0, 2), this.lastMove.slice(2, 4)] : [];
    const movedNow = prev && lf && prev.get(lf) && !this.pieces.has(lf);
    for (const [sq, p] of this.pieces) {
      const img = document.createElement('img');
      img.className = 'piece';
      img.src = PIECE_URL(p.color, p.type);
      img.alt = '';
      img.draggable = false;
      img.dataset.square = sq;
      this.place(img, sq);
      if (movedNow && sq === lt) {
        this.place(img, lf);
        img.classList.add('anim');
        requestAnimationFrame(() => requestAnimationFrame(() => this.place(img, sq)));
      }
      frag.appendChild(img);
    }
    this.pieceLayer.replaceChildren(frag);
    this.renderHighlights();

    // Coordinates along the bottom and left edges.
    const files = this.orientation === 'black' ? [...FILES].reverse() : [...FILES];
    const ranks = this.orientation === 'black' ? '12345678' : '87654321';
    this.coords.innerHTML =
      files.map((f, i) => `<span class="file" style="left:${i * 12.5}%">${f}</span>`).join('') +
      [...ranks].map((r, i) => `<span class="rank" style="top:${i * 12.5}%">${r}</span>`).join('');
  }

  renderHighlights() {
    const marks = [];
    const add = (sq, cls) => {
      const { col, row } = squareToCell(sq, this.orientation);
      marks.push(`<div class="${cls}" style="left:${col * 12.5}%;top:${row * 12.5}%"></div>`);
    };
    if (this.hill) for (const sq of ['d4', 'e4', 'd5', 'e5']) add(sq, 'hl hill');
    if (this.lastMove) { add(this.lastMove.slice(0, 2), 'hl last'); add(this.lastMove.slice(2, 4), 'hl last'); }
    if (this.check) add(this.check, 'hl check');
    if (this.selected) {
      add(this.selected, 'hl selected');
      for (const to of this.dests.get(this.selected) || []) add(to, this.pieces.has(to) ? 'hl dest capture' : 'hl dest');
    }
    this.hlLayer.innerHTML = marks.join('');
  }

  place(img, sq) {
    const { col, row } = squareToCell(sq, this.orientation);
    img.style.transform = `translate(${col * 100}%, ${row * 100}%)`;
  }

  squareAt(clientX, clientY) {
    const r = this.el.getBoundingClientRect();
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return cellToSquare(col, row, this.orientation);
  }

  pointerDown(e) {
    if (e.button !== 0 || !this.promo.hidden) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    // Second click on a destination: move.
    if (this.selected && (this.dests.get(this.selected) || []).includes(sq)) {
      this.tryMove(this.selected, sq);
      return;
    }
    if (this.dests.has(sq)) {
      this.selected = sq;
      this.renderHighlights();
      const img = this.pieceLayer.querySelector(`[data-square="${sq}"]`);
      if (img) {
        this.drag = { from: sq, img, startX: e.clientX, startY: e.clientY, moved: false };
        e.preventDefault();
      }
    } else {
      this.selected = null;
      this.renderHighlights();
    }
  }

  pointerMove(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
    d.moved = true;
    const r = this.el.getBoundingClientRect();
    const s = r.width / 8;
    d.img.classList.add('dragging');
    d.img.style.transform = `translate(${e.clientX - r.left - s / 2}px, ${e.clientY - r.top - s / 2}px) scale(1.1)`;
  }

  pointerUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.img.classList.remove('dragging');
    if (!d.moved) return;  // it was a click: keep the selection
    const to = this.squareAt(e.clientX, e.clientY);
    if (to && (this.dests.get(d.from) || []).includes(to)) this.tryMove(d.from, to);
    else this.place(d.img, d.from);
  }

  tryMove(from, to) {
    const p = this.pieces.get(from);
    this.selected = null;
    if (p?.type === 'p' && (to[1] === '8' || to[1] === '1')) {
      this.askPromotion(from, to, p.color);
      return;
    }
    this.onMove(from + to);
  }

  askPromotion(from, to, color) {
    const { col } = squareToCell(to, this.orientation);
    // The picker covers the board; clicking anywhere but a piece cancels.
    const buttons = ['q', 'n', 'r', 'b']
      .map((t) => `<button data-p="${t}" aria-label="Promote to ${t}"><img src="${PIECE_URL(color, t)}" alt=""></button>`)
      .join('');
    const fromTop = squareToCell(to, this.orientation).row === 0;
    this.promo.innerHTML = `<div class="promo-col ${fromTop ? 'top' : 'bottom'}" style="left:${col * 12.5}%">${buttons}</div>`;
    this.promo.hidden = false;
    const done = (ev) => {
      ev.stopPropagation();
      const b = ev.target.closest('button');
      this.promo.hidden = true;
      this.promo.removeEventListener('pointerdown', done);
      if (b) this.onMove(from + to + b.dataset.p);
      else this.renderHighlights();
    };
    this.promo.addEventListener('pointerdown', done);
  }
}
