// Converts Lichess Board API stream messages (gameFull / gameState: real-time, your own games only)
// into the same message shape the public game stream uses ({fen, lm, wc, bc} / {players} / {status}),
// so the overlay handles both feeds with one code path.

export class BoardStreamAdapter {
  constructor(Chess, myColor) {
    this.Chess = Chess;
    this.myColor = myColor || null;   // 'white' | 'black' from the gameStart event
    this.chess = null;
    this.initialFen = undefined;
    this.applied = 0;                 // number of moves already turned into events
  }

  feed(msg) {
    if (msg.type === 'gameFull') {
      this.initialFen = !msg.initialFen || msg.initialFen === 'startpos' ? undefined : msg.initialFen;
      const out = [{
        players: { white: { user: { id: msg.white?.id } }, black: { user: { id: msg.black?.id } } },
        myColor: this.myColor,
        speed: msg.speed,
      }];
      return out.concat(this.state(msg.state, true));
    }
    if (msg.type === 'gameState') return this.state(msg, false);
    return [];  // chatLine, opponentGone, …
  }

  state(st, baseline) {
    if (!st) return [];
    const moves = (st.moves || '').split(' ').filter(Boolean);
    const clocks = { wc: st.wtime / 1000, bc: st.btime / 1000 };
    const out = [];

    if (!this.chess || baseline || moves.length < this.applied) {
      // First message, or a takeback: rebuild silently and just set the position.
      this.chess = new this.Chess(this.initialFen);
      for (const uci of moves) if (!this.apply(uci)) break;
      this.applied = moves.length;
      out.push({ fen: this.chess.fen(), turns: this.applied, ...clocks });
    } else {
      for (const uci of moves.slice(this.applied)) {
        const lm = this.apply(uci);
        if (!lm) break;
        out.push({ fen: this.chess.fen(), lm, turns: ++this.applied, ...clocks });
      }
      if (!out.length) out.push(clocks);  // clock-only update
      this.applied = moves.length;
    }

    if (st.status && st.status !== 'started' && st.status !== 'created') {
      out.push({ status: st.status, winner: st.winner });
    }
    return out;
  }

  // Apply a UCI move; returns standard UCI (king-to-rook castling converted) or null if illegal.
  apply(uci) {
    let from = uci.slice(0, 2), to = uci.slice(2, 4);
    const promotion = uci[4];
    const piece = this.chess.get(from);
    const target = this.chess.get(to);
    if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) {
      to = (to[0] > from[0] ? 'g' : 'c') + from[1];
    }
    try {
      const m = this.chess.move({ from, to, promotion });
      return m.from + m.to + (m.promotion || '');
    } catch {
      console.warn('Could not apply move', uci);
      return null;
    }
  }
}
