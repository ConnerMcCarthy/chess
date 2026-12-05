// Test game: a scripted rated 10+5 game played on the real game screen, so clocks, effects, the game end and the
// post-game highlights can be checked without a Lichess game. A stand-in for the Lichess client that streams
// gameFull / gameState messages the way /api/board/game/stream does. Nothing is sent to Lichess.
import { Chess } from 'chess.js';

// Two short games that between them show most effects. Each run alternates.
export const TEST_GAMES = [
  {
    // Légal's mate: pin, discovered attack, check, castling lost, checkmate.
    name: "Légal's mate",
    me: 'white',
    moves: 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Bxf7+ Ke7 Nd5#',
  },
  {
    // Blackburne Shilling trap: three forks, check, smothered mate.
    name: 'Blackburne Shilling trap',
    me: 'black',
    moves: 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#',
  },
];

const INITIAL = 600000, INC = 5000;
const STEP = 2600;                    // ms between moves: room for each move's effects
const THINK = [7100, 11700, 6300, 16200, 9600, 21400, 8900, 13800];   // pretend clock time used per move

export class TestApi {
  // me: { id, username } of whoever is logged in (or a stand-in), shown as the test game's player.
  constructor(game, me) {
    this.game = game;
    this.me = me;
    const c = new Chess();
    this.uci = game.moves.split(' ').map((san) => { const m = c.move(san); return m.from + m.to + (m.promotion || ''); });
    this.finalStatus = c.isCheckmate() ? 'mate' : 'draw';
    this.winner = c.isCheckmate() ? (c.turn() === 'w' ? 'black' : 'white') : undefined;
  }

  async stream(path, onMsg, { signal } = {}) {
    const me = { id: this.me.id, name: this.me.username, rating: 1500 };
    const opp = { id: 'test-opponent', name: 'Test opponent', rating: 1520 };
    const white = this.game.me === 'white' ? me : opp, black = this.game.me === 'white' ? opp : me;
    let wtime = INITIAL, btime = INITIAL;
    const state = (n, status = 'started') => ({
      type: 'gameState', moves: this.uci.slice(0, n).join(' '), wtime, btime, winc: INC, binc: INC, status,
      ...(status !== 'started' && this.winner && { winner: this.winner }),
    });
    const wait = (ms) => new Promise((ok, fail) => {
      const t = setTimeout(ok, ms);
      signal?.addEventListener('abort', () => { clearTimeout(t); fail(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    onMsg({
      type: 'gameFull', id: 'test', rated: true, speed: 'rapid', createdAt: Date.now(),
      variant: { key: 'standard', name: 'Standard', short: 'Std' },
      clock: { initial: INITIAL, increment: INC }, initialFen: 'startpos', white, black, state: state(0),
    });
    for (let i = 0; i < this.uci.length; i++) {
      await wait(i === 0 ? 1500 : STEP);
      // The side that just moved used some time and gets the increment (Lichess doesn't charge the first moves).
      const used = i < 2 ? 0 : THINK[i % THINK.length];
      if (i % 2 === 0) wtime = wtime - used + (i < 2 ? 0 : INC); else btime = btime - used + (i < 2 ? 0 : INC);
      const last = i === this.uci.length - 1;
      onMsg(state(i + 1, last ? this.finalStatus : 'started'));
    }
  }

  // The game screen hides its buttons for a test game; these only make stray calls harmless.
  async move() {}
  async resign() {}
  async abort() {}
  async draw() {}
  async claimVictory() {}
}
