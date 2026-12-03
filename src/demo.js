// Scripted games for the demo replay (press D). Each shows off different effects.
export const DEMO_GAMES = [
  {
    // Blackburne Shilling trap: captures, a check, and a smothered-style mate.
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5', 'Qg5', 'Nxf7', 'Qxg2', 'Rf1', 'Qxe4+', 'Be2', 'Nf3#'],
  },
  {
    // Castling, a queen trade, and a promotion while your clock runs low.
    fen: 'r3k2r/P4ppp/8/3q4/8/8/5PPP/R2QK2R w KQkq - 0 1',
    moves: ['O-O', 'O-O-O', 'Qxd5', 'Rxd5', 'a8=Q+', 'Kd7'],
    lowClock: true,
  },
];
