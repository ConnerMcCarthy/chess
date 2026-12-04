// Chess960 on top of chess.js, which only knows standard castling.
// chess.js handles every normal move (it gets the position with castling rights removed); this class keeps
// the castling rights itself and adds 960 castling, written Lichess-style as "king takes own rook" (b1a1).
// It offers the part of the chess.js API the site uses: fen, get, board, turn, inCheck, isCheckmate,
// isStalemate, isDraw, isGameOver, moves, move, history.
//
// Castling rules (FIDE 960): king and rook end on g+f (h-side) or c+d (a-side); every square either piece
// passes over or lands on must be empty apart from those two; the king can't be in check, pass over, or land
// on an attacked square (checked with both pieces lifted off, so the castling rook can't hide an attack).

const FILES = 'abcdefgh';

export class Chess960 {
  constructor(Chess, fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    this.Chess = Chess;
    this.hist = [];
    this.load(fen);
  }

  load(fen) {
    const parts = fen.trim().split(/\s+/);
    while (parts.length < 6) parts.push(['w', '-', '-', '0', '1'][parts.length - 1]);
    const rights = parts[2];
    parts[2] = '-';
    this.c = new this.Chess(parts.join(' '));
    // Rook squares that may still castle, per colour. Accepts X-FEN (KQkq = outermost rook) and Shredder (HAha).
    this.rights = { w: [], b: [] };
    for (const ch of rights === '-' ? '' : rights) {
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      const rank = color === 'w' ? '1' : '8';
      const king = this.kingSquare(color);
      if (!king || king[1] !== rank) continue;
      const kf = FILES.indexOf(king[0]);
      let file = -1;
      const l = ch.toLowerCase();
      if (l === 'k' || l === 'q') {
        const dir = l === 'k' ? 1 : -1;
        for (let f = dir > 0 ? 7 : 0; f !== kf; f -= dir) if (this.isRook(FILES[f] + rank, color)) { file = f; break; }
      } else file = FILES.indexOf(l);
      if (file >= 0 && this.isRook(FILES[file] + rank, color)) this.rights[color].push(FILES[file] + rank);
    }
  }

  isRook(square, color) { const p = this.c.get(square); return !!p && p.type === 'r' && p.color === color; }
  kingSquare(color) { return this.c.board().flat().find((p) => p && p.type === 'k' && p.color === color)?.square || null; }

  castlingField() {
    let s = '';
    for (const color of ['w', 'b']) {
      const king = this.kingSquare(color);
      for (const r of [...this.rights[color]].sort().reverse()) {
        // X-FEN letter when it's the outermost rook on that side, else the rook's file (Shredder).
        const side = r[0] > king[0] ? 1 : -1;
        let outer = true;
        for (let f = FILES.indexOf(r[0]) + side; f >= 0 && f < 8; f += side) if (this.isRook(FILES[f] + r[1], color)) outer = false;
        const ch = outer ? (side > 0 ? 'k' : 'q') : r[0];
        s += color === 'w' ? ch.toUpperCase() : ch;
      }
    }
    return s || '-';
  }

  fen() { const p = this.c.fen().split(' '); p[2] = this.castlingField(); return p.join(' '); }
  get(square) { return this.c.get(square); }
  board() { return this.c.board(); }
  turn() { return this.c.turn(); }
  inCheck() { return this.c.inCheck(); }
  isCheckmate() { return this.c.isCheckmate(); }
  isStalemate() { return this.c.isStalemate() && this.castles().length === 0; }
  isDraw() { return this.c.isDraw() && !(this.c.isStalemate() && this.castles().length); }
  isGameOver() { return this.isCheckmate() || this.isStalemate() || this.c.isInsufficientMaterial() || this.c.isThreefoldRepetition() || this.c.isDrawByFiftyMoves(); }
  history() { return [...this.hist]; }

  // Legal 960 castles for the side to move: [{ from: king, to: rook, kingTo, rookTo, side }]
  castles() {
    const color = this.c.turn();
    const enemy = color === 'w' ? 'b' : 'w';
    if (this.c.inCheck()) return [];
    const king = this.kingSquare(color);
    const out = [];
    for (const rook of this.rights[color]) {
      if (!this.isRook(rook, color)) continue;
      const rank = king[1];
      const kingSide = rook[0] > king[0];
      const kingTo = (kingSide ? 'g' : 'c') + rank, rookTo = (kingSide ? 'f' : 'd') + rank;
      const files = [king, rook, kingTo, rookTo].map((s) => FILES.indexOf(s[0]));
      let ok = true;
      for (let f = Math.min(...files); f <= Math.max(...files) && ok; f++) {
        const s = FILES[f] + rank;
        if (s !== king && s !== rook && this.c.get(s)) ok = false;
      }
      if (!ok) continue;
      const probe = new this.Chess(this.c.fen());
      probe.remove(king); probe.remove(rook);
      const kf = FILES.indexOf(king[0]), kt = FILES.indexOf(kingTo[0]);
      for (let f = Math.min(kf, kt); f <= Math.max(kf, kt) && ok; f++) if (probe.isAttacked(FILES[f] + rank, enemy)) ok = false;
      if (ok) out.push({ from: king, to: rook, kingTo, rookTo, side: kingSide ? 'k' : 'q' });
    }
    return out;
  }

  moves({ verbose = false } = {}) {
    const normal = this.c.moves({ verbose: true });
    const castles = this.castles().map((m) => ({ color: this.c.turn(), from: m.from, to: m.to, piece: 'k', flags: m.side, san: m.side === 'k' ? 'O-O' : 'O-O-O' }));
    const all = [...normal, ...castles];
    return verbose ? all : all.map((m) => m.san);
  }

  // Accepts { from, to, promotion }. A king moving onto its own castling rook castles.
  move({ from, to, promotion }) {
    const color = this.c.turn();
    const castle = this.castles().find((m) => m.from === from && m.to === to);
    if (castle) {
      const parts = this.c.fen().split(' ');
      const probe = new this.Chess(this.c.fen());
      probe.remove(castle.from); probe.remove(castle.to);
      probe.put({ type: 'k', color }, castle.kingTo);
      probe.put({ type: 'r', color }, castle.rookTo);
      const placement = probe.fen().split(' ')[0];
      const next = [placement, color === 'w' ? 'b' : 'w', '-', '-', String(Number(parts[4]) + 1), String(Number(parts[5]) + (color === 'b' ? 1 : 0))];
      this.c = new this.Chess(next.join(' '));
      this.rights[color] = [];
      let san = castle.side === 'k' ? 'O-O' : 'O-O-O';
      if (this.c.isCheckmate()) san += '#'; else if (this.c.inCheck()) san += '+';
      this.hist.push(san);
      return { color, from: castle.from, to: castle.to, piece: 'k', flags: castle.side, san, kingTo: castle.kingTo, rookTo: castle.rookTo };
    }
    const m = this.c.move({ from, to, promotion });   // throws if illegal, like chess.js
    if (m.piece === 'k') this.rights[color] = [];
    const enemy = color === 'w' ? 'b' : 'w';
    this.rights[color] = this.rights[color].filter((r) => r !== m.from);
    this.rights[enemy] = this.rights[enemy].filter((r) => r !== m.to);
    this.hist.push(m.san);
    return m;
  }
}
