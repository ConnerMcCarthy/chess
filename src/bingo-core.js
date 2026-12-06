// Tactic Bingo: the squares, which detected events mark which squares, and the card's lines. Pure, for tests.

// icon: piece images (cburnett, e.g. 'wN') or an emoji. tier: how often it turns up (a guess, to be tuned from the
// recorded counts): common most games, medium now and then, rare maybe once a night. Tuned 2026-12-05 from about
// 4,000 games (mostly UltraBullet): trapped queen to rare (1 in 210 games), castling lost to medium (1 in 5).
export const SQUARES = [
  { id: 'fork', tier: 'common', name: 'Fork', icon: ['wN'] },
  { id: 'pin', tier: 'common', name: 'Pin', icon: ['wB'] },
  { id: 'skewer', tier: 'common', name: 'Skewer', icon: ['wR'] },
  { id: 'doubleCheck', tier: 'medium', name: 'Double check', icon: ['wQ', 'wN'] },
  { id: 'royalFork', tier: 'medium', name: 'Royal fork', icon: ['bK', 'bQ'] },
  { id: 'trappedQueen', tier: 'rare', name: 'Trapped queen', icon: ['bQ'] },
  { id: 'noEscape', tier: 'medium', name: 'No escape', icon: ['wP'] },
  { id: 'kingsDiscovery', tier: 'rare', name: "King's discovery", icon: ['wK'] },
  { id: 'smothered', tier: 'rare', name: 'Smothered mate', icon: ['bN'] },
  { id: 'underpromotion', tier: 'rare', name: 'Under­promotion', icon: ['wP', 'wN'] },
  { id: 'castlingLost', tier: 'medium', name: 'Castling lost', icon: ['bK', 'bR'] },
  { id: 'octopus', tier: 'rare', name: 'Octopus', icon: '🐙' },
  { id: 'pawnMate', tier: 'rare', name: 'Pawn mate', icon: ['bP'] },
  { id: 'stalemate', tier: 'rare', name: 'Stalemate', icon: '🧊' },
  { id: 'timeout', tier: 'common', name: 'Time out', icon: '⏳' },
  { id: 'backRank', tier: 'medium', name: 'Back-rank mate', icon: ['bR'] },
];
export const SQUARE_BY_ID = Object.fromEntries(SQUARES.map((s) => [s.id, s]));

// Squares a move's events mark (analyzeMove output). A royal fork or an octopus is also a fork.
export function squaresFor(events) {
  const ids = new Set();
  for (const e of events) {
    switch (e.type) {
      case 'fork': ids.add('fork'); if (e.royal) ids.add('royalFork'); break;
      case 'octopus': ids.add('octopus'); ids.add('fork'); break;
      case 'pin': ids.add('pin'); break;
      case 'skewer': ids.add('skewer'); break;
      case 'doublecheck': ids.add('doubleCheck'); break;
      case 'trappedQueen': ids.add('trappedQueen'); break;
      case 'pinAttack': ids.add('noEscape'); break;
      case 'discovered': if (e.king) ids.add('kingsDiscovery'); break;
      case 'uncastled': ids.add('castlingLost'); break;
      case 'stalemate': ids.add('stalemate'); break;
      case 'timeout': ids.add('timeout'); break;   // not a move event: sent when a flag falls
      case 'promotion': if (e.piece && e.piece !== 'q') ids.add('underpromotion'); break;
      case 'checkmate':
        if (e.kind === 'smothered') ids.add('smothered');
        else if (e.kind === 'pawn') ids.add('pawnMate');
        else if (e.kind === 'backrank') ids.add('backRank');
        break;
    }
  }
  return [...ids];
}

// Rows, columns and both diagonals of a 4x4 card, as cell indexes.
export const LINES = [
  ...[0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => r * 4 + c)),
  ...[0, 1, 2, 3].map((c) => [0, 1, 2, 3].map((r) => r * 4 + c)),
  [0, 5, 10, 15], [3, 6, 9, 12],
];

// hit(i): is cell i marked? Returns the finished line indexes and how many more squares the closest line needs.
export function lineState(hit) {
  const done = [];
  let toGo = 4;
  LINES.forEach((line, i) => {
    const left = line.filter((c) => !hit(c)).length;
    if (left === 0) done.push(i); else toGo = Math.min(toGo, left);
  });
  return { done, toGo: done.length === LINES.length ? 0 : toGo };
}

// Fisher-Yates.
export function shuffled(ids = SQUARES.map((s) => s.id), rnd = Math.random) {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// A fair card: still shuffled, but rare tactics can't make a BINGO impossible.
// - Rare squares only go on the 8 cells that sit on just 2 lines (never a corner, the middle or a diagonal).
// - So both diagonals are always free of rare squares, and each gets at least 2 common ones.
export const DIAGONAL_CELLS = [[0, 5, 10, 15], [3, 6, 9, 12]];
export const TWO_LINE_CELLS = [1, 2, 4, 7, 8, 11, 13, 14];
export function dealCard(rnd = Math.random) {
  const ids = (tier) => shuffled(SQUARES.filter((s) => s.tier === tier).map((s) => s.id), rnd);
  const rare = ids('rare'), common = ids('common'), medium = ids('medium');
  const card = new Array(16).fill(null);
  const edges = shuffled(TWO_LINE_CELLS, rnd);
  rare.forEach((id, k) => { card[edges[k]] = id; });
  const [d1, d2] = DIAGONAL_CELLS.map((d) => shuffled(d, rnd));
  [d1[0], d1[1], d2[0], d2[1]].forEach((cell, k) => { card[cell] = common[k]; });
  const rest = shuffled([...common.slice(4), ...medium], rnd);
  const open = shuffled([d1[2], d1[3], d2[2], d2[3], ...edges.slice(rare.length)], rnd);
  open.forEach((cell, k) => { card[cell] = rest[k]; });
  return card;
}

// Every tactic and moment in a move's events, finer than the squares, for counting how often each turns up (to
// pick new bingo squares and their rarity). Keys are letters only (the tally relay's rule). The plain move and
// capture are counted too, as a baseline.
const PIECE = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
export function tacticKeys(events) {
  const keys = new Set();
  for (const e of events) {
    if (!e?.type || !/^[a-zA-Z]+$/.test(e.type)) continue;
    keys.add(e.type);
    switch (e.type) {
      case 'capture': if (e.epSquare) keys.add('enPassant'); keys.add(`capture${PIECE[e.victim] || ''}`); break;
      case 'castle': keys.add(e.kingTo?.[0] === 'c' ? 'castleLong' : 'castleShort'); break;
      case 'fork': keys.add(`forkBy${PIECE[e.piece] || ''}`); if (e.royal) keys.add('forkRoyal'); if (e.targets?.length >= 3) keys.add('forkTriple'); break;
      case 'pin': keys.add(e.absolute ? 'pinAbsolute' : 'pinRelative'); keys.add(`pinBy${PIECE[e.pinner] || ''}`); break;
      case 'skewer': if (e.check) keys.add('skewerCheck'); keys.add(`skewerBy${PIECE[e.piece] || ''}`); break;
      case 'discovered': if (e.check) keys.add('discoveredCheck'); if (e.king) keys.add('discoveredKing'); break;
      case 'checkmate': keys.add(`mate${cap(e.kind) || 'Other'}`); break;
      case 'promotion': keys.add(`promote${PIECE[e.piece] || ''}`); break;
      case 'sacrifice': keys.add(e.exchange ? 'sacExchange' : `sac${PIECE[e.piece] || ''}`); break;
      case 'doubledRooks': keys.add(e.line === 'seventh' ? 'rooksSeventh' : 'rooksFile'); break;
    }
  }
  return [...keys].filter((k) => /^[a-zA-Z]{1,24}$/.test(k));
}
