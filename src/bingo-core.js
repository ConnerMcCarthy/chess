// Tactic Bingo: the squares, which detected events mark which squares, and the card's lines. Pure, for tests.

// icon: piece images (cburnett, e.g. 'wN') or an emoji. tier: how often it turns up in a game, tuned 2026-12-06 from
// 2,979 downloaded Bullet games (share of games it happens in at least once) and the stream's own counts:
//   common     25% of games or more
//   medium     8-25%
//   rare       2-8%
//   legendary  under 2%
// Squares marked "est." have no download count (they need the engine or the game's end): a best guess, to check
// against the stream's counts.
export const SQUARES = [
  // common
  { id: 'pin', tier: 'common', name: 'Pin', icon: ['wB'] },                                    // 79%
  { id: 'fork', tier: 'common', name: 'Fork', icon: '🍴' },                                     // 59%
  { id: 'timeout', tier: 'common', name: 'Time out', icon: '⏳' },                              // 32-54%
  { id: 'discovered', tier: 'common', name: 'Dis­covered attack', icon: ['wB', 'wR'] },          // 38%
  { id: 'sacrifice', tier: 'common', name: 'Sacrifice', icon: '🔥' },                           // 38%
  { id: 'queenFork', tier: 'common', name: 'Queen fork', icon: ['wQ'] },                        // 32%
  { id: 'doubledRooks', tier: 'common', name: 'Doubled rooks', icon: ['wR', 'wR'] },            // 28%
  // medium
  { id: 'skewer', tier: 'common', name: 'Skewer', icon: ['wR'] },                               // 23%; stream 29.4/100 (retiered 2026-12-07)
  { id: 'resign', tier: 'common', name: 'Resignation', icon: '🏳️' },                            // ~23% est.; stream 30.4/100 (retiered 2026-12-07)
  { id: 'checkmate', tier: 'medium', name: 'Checkmate', icon: '🏁' },                           // 22%
  { id: 'knightFork', tier: 'medium', name: 'Knight fork', icon: ['wN'] },                      // 19%
  { id: 'castlingLost', tier: 'medium', name: 'Castling lost', icon: ['bK', 'bR'] },            // 16%
  { id: 'scramble', tier: 'common', name: 'Time scramble', icon: '⏰' },                         // est.; stream 23.5/100 (once a game; retiered 2026-12-08)
  { id: 'knightSac', tier: 'medium', name: 'Knight sac', icon: ['bN'] },                        // 14%
  { id: 'bishopSac', tier: 'medium', name: 'Bishop sac', icon: ['bB'] },                        // 13%
  { id: 'skewerCheck', tier: 'medium', name: 'Skewer with check', icon: ['wQ', 'bK'] },         // 13%
  { id: 'promotion', tier: 'common', name: 'Promotion', icon: '👑' },                           // 13%; stream 25.4/100 (retiered 2026-12-07)
  { id: 'rookFork', tier: 'medium', name: 'Rook fork', icon: ['bR'] },                          // 12%
  { id: 'exchangeSac', tier: 'medium', name: 'The rooook', icon: ['wR', 'bN'] },   // ~16%: any rook sac (exchange 10% + for pawns 7%)
  { id: 'frozen', tier: 'medium', name: 'Frozen pawns', icon: '🥶' },                             // 2.7%; stream 12/100 games (retiered 2026-12-06)
  // rare
  { id: 'counterattack', tier: 'rare', name: 'Counter­attack', icon: '⚔️' },                     // 7.7%
  { id: 'discoveredCheck', tier: 'rare', name: 'Dis­covered check', icon: ['wR', 'bK'] },        // 7.2%
  { id: 'removeDefender', tier: 'rare', name: 'Defender removed', icon: '🛡️' },                 // ~7%
  { id: 'bishopFork', tier: 'rare', name: 'Bishop fork', icon: ['wB', 'bN'] },                  // 6.6%
  { id: 'fThree', tier: 'rare', name: 'Never play f3', icon: ['wP'] },                       // new 2026-12-07: a guess, check the stream's counts
  { id: 'tripleFork', tier: 'rare', name: 'Triple fork', icon: '🔱' },                          // 6.5%
  { id: 'queenTrade', tier: 'rare', name: 'Queen trade', icon: ['wQ', 'bQ'] },                  // 4.6%
  { id: 'enPassant', tier: 'rare', name: 'En passant', icon: ['wP', 'bP'] },                    // 3.4%
  { id: 'draw', tier: 'rare', name: 'Draw', icon: '🤝' },                                       // ~2.8% est.
  { id: 'noEscape', tier: 'rare', name: 'No escape', icon: ['wP'] },                            // 2.5%
  { id: 'pigs', tier: 'rare', name: 'Pigs on the 7th', icon: '🐷' },                            // 2.5%
  { id: 'backRank', tier: 'legendary', name: 'Back-rank mate', icon: ['bR'] },                       // 2.4%; stream 0.5/100 (retiered 2026-12-07)
  { id: 'rookEndgame', tier: 'medium', name: 'Rook endgame', icon: ['wR', 'bR'] },              // 9%; stream 9.5/100 (retiered 2026-12-07)
  { id: 'pawnFork', tier: 'rare', name: 'Pawn fork', icon: ['wP'] },                          // 9%; stream 7.0/100 (retiered 2026-12-06)
  { id: 'royalFork', tier: 'rare', name: 'Royal fork', icon: ['bK', 'bQ'] },                  // 9%; stream 5.7/100 (retiered 2026-12-06)
  { id: 'kingFork', tier: 'rare', name: 'King fork', icon: ['wK'] },                       // 1.5%; stream 3.3/100 (retiered 2026-12-06)
  { id: 'upset', tier: 'rare', name: 'Upset on time', icon: '😱' },                        // est.; stream 2.7/100 (retiered 2026-12-06)
  // legendary
  { id: 'doubleCheck', tier: 'legendary', name: 'Double check', icon: ['wQ', 'wN'] },           // 1.7%
  { id: 'queenEndgame', tier: 'rare', name: 'Queen endgame', icon: ['wQ', 'bQ'] },         // 1.3%; stream 2.1/100 (retiered 2026-12-07)
  { id: 'octopus', tier: 'legendary', name: 'Octopus', icon: '🐙' },                            // 1.2%
  { id: 'trappedQueen', tier: 'legendary', name: 'Trapped queen', icon: ['bQ'] },               // 0.9%
  { id: 'kingsDiscovery', tier: 'legendary', name: "King's discovery", icon: ['wK'] },          // 0.6%
  { id: 'castleCheck', tier: 'legendary', name: 'Castle with check', icon: ['wK', 'wR'] },      // 0.5%
  { id: 'stalemate', tier: 'legendary', name: 'Stalemate', icon: '🧊' },                        // 0.5%
  { id: 'pawnMate', tier: 'legendary', name: 'Pawn mate', icon: ['bP'] },                       // 0.27%
  { id: 'underpromotion', tier: 'legendary', name: 'Under­promotion', icon: ['wP', 'wN'] },     // ~0.16% (the replay page splits it by piece: replays.js UNDER)
  { id: 'smothered', tier: 'legendary', name: 'Smothered mate', icon: ['bN'] },                 // 0.1%
  { id: 'insufficient', tier: 'legendary', name: 'Insuf­ficient material', icon: ['wK', 'bK'] }, // 0.1%
  { id: 'zugzwang', tier: 'legendary', name: 'Zugzwang', icon: '⛓️' },                          // est.
  { id: 'trapped', tier: 'rare', name: 'Trapped piece', icon: '🪤' },                           // 6.7%; stream 2.4/100 (retiered 2026-12-08)
  { id: 'queenSac', tier: 'rare', name: 'Queen sac', icon: ['bQ'] },                            // ~5%; stream 2.4/100 (retiered 2026-12-07)
  { id: 'tripled', tier: 'legendary', name: 'Tripled pawns', icon: ['wP', 'wP', 'wP'] },             // 2.4%; stream 1.1/100 (retiered 2026-12-06)
  { id: 'bishopKnight', tier: 'rare', name: 'Bishop vs knight', icon: ['wB', 'bN'] },           // 2.0%; stream 2.6/100 (retiered 2026-12-07)
];
export const SQUARE_BY_ID = Object.fromEntries(SQUARES.map((s) => [s.id, s]));

// Squares a move's events mark (analyzeMove output, or a game-end / engine event). A tactic marks its general square
// and its own kind: a queen fork is a Fork and a Queen fork, a knight sacrifice a Sacrifice and a Knight sac.
const FORK_BY = { q: 'queenFork', n: 'knightFork', r: 'rookFork', p: 'pawnFork', b: 'bishopFork', k: 'kingFork' };
const SAC_BY = { n: 'knightSac', b: 'bishopSac', r: 'exchangeSac', q: 'queenSac' };   // every rook sac is The rooook
const ENDGAME = { rook: 'rookEndgame', queen: 'queenEndgame', bishopKnight: 'bishopKnight', insufficient: 'insufficient' };
export function squaresFor(events) {
  const ids = new Set();
  for (const e of events) {
    switch (e.type) {
      case 'fork':
        ids.add('fork');
        if (FORK_BY[e.piece]) ids.add(FORK_BY[e.piece]);
        if (e.royal) ids.add('royalFork');
        if (e.targets?.length >= 3) ids.add('tripleFork');
        break;
      case 'octopus': ids.add('octopus'); ids.add('fork'); ids.add('knightFork'); ids.add('tripleFork'); break;
      case 'pin': ids.add('pin'); break;
      case 'skewer': ids.add('skewer'); if (e.check) ids.add('skewerCheck'); break;
      case 'discovered':
        ids.add('discovered');
        if (e.check) ids.add('discoveredCheck');
        if (e.king) ids.add('kingsDiscovery');
        break;
      case 'doublecheck': ids.add('doubleCheck'); break;
      case 'trappedQueen': ids.add('trappedQueen'); break;
      case 'trapped': ids.add('trapped'); break;
      case 'pinAttack': ids.add('noEscape'); break;
      case 'uncastled': ids.add('castlingLost'); break;
      case 'stalemate': ids.add('stalemate'); break;
      case 'capture': if (e.epSquare) ids.add('enPassant'); break;
      case 'promotion': ids.add('promotion'); if (e.piece && e.piece !== 'q') ids.add('underpromotion'); break;
      case 'checkmate':
        ids.add('checkmate');
        if (e.kind === 'smothered') ids.add('smothered');
        else if (e.kind === 'pawn') ids.add('pawnMate');
        else if (e.kind === 'backrank') ids.add('backRank');
        break;
      case 'sacrifice':
        ids.add('sacrifice');
        if (e.exchange) ids.add('exchangeSac');
        else if (SAC_BY[e.piece]) ids.add(SAC_BY[e.piece]);
        break;
      case 'doubledRooks': ids.add('doubledRooks'); if (e.line === 'seventh') ids.add('pigs'); break;
      case 'frozen': ids.add('frozen'); break;
      case 'tripled': ids.add('tripled'); break;
      case 'endgame': if (ENDGAME[e.kind]) ids.add(ENDGAME[e.kind]); break;
      case 'removeDefender': ids.add('removeDefender'); break;
      case 'castleCheck': ids.add('castleCheck'); break;
      case 'counterattack': ids.add('counterattack'); break;
      case 'queenTrade': ids.add('queenTrade'); break;
      case 'fThree': ids.add('fThree'); break;
      // Not move events: sent when a game ends, or when the engine has judged a position.
      case 'timeout': ids.add('timeout'); break;
      case 'upset': ids.add('upset'); break;
      case 'zugzwang': ids.add('zugzwang'); break;
      case 'resign': ids.add('resign'); break;
      case 'draw': ids.add('draw'); break;
      case 'scramble': ids.add('scramble'); break;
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

// The squares cards are dealt from, and the card size. A card: 5 common, 6 medium, 4 rare and 1 legendary.
export const DEALT = SQUARES;
export const CARD_SIZE = 16;
export const CARD_MIX = { common: 5, medium: 6, rare: 4, legendary: 1 };
// Events that aren't a move (for the move count): sent when a game ends, or when the engine has judged a position.
export const NOT_MOVES = new Set(['timeout', 'upset', 'zugzwang', 'resign', 'draw', 'scramble']);

// Fisher-Yates.
export function shuffled(ids = DEALT.map((s) => s.id), rnd = Math.random) {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// A fair card: shuffled, but long shots can't make a BINGO impossible.
// - Rare and legendary squares only go on the 8 cells that sit on just 2 lines (never a corner, the middle or a
//   diagonal), so both diagonals are always free of them.
// - Four common squares go on the diagonals, two on each.
export const DIAGONAL_CELLS = [[0, 5, 10, 15], [3, 6, 9, 12]];
export const TWO_LINE_CELLS = [1, 2, 4, 7, 8, 11, 13, 14];
// Squares with a voice line on the stream (THE ROOOOK, Never play f3): at most one of them on a card.
export const VOICE_SQUARES = ['exchangeSac', 'fThree'];
export function dealCard(rnd = Math.random) {
  const tiers = Object.keys(CARD_MIX);
  const picked = Object.fromEntries(tiers.map((tier) => [tier, shuffled(SQUARES.filter((s) => s.tier === tier).map((s) => s.id), rnd)]));
  const dealt = () => tiers.flatMap((tier) => picked[tier].slice(0, CARD_MIX[tier]));
  // Both voice squares dealt: drop one at random (its tier's next square takes its place).
  const voiced = dealt().filter((id) => VOICE_SQUARES.includes(id));
  if (voiced.length > 1) {
    const drop = voiced[Math.floor(rnd() * voiced.length) % voiced.length];
    for (const tier of tiers) picked[tier] = picked[tier].filter((id) => id !== drop);
  }
  const pick = (tier) => picked[tier].slice(0, CARD_MIX[tier]);
  const common = pick('common'), medium = pick('medium'), long = [...pick('rare'), ...pick('legendary')];
  const card = new Array(CARD_SIZE).fill(null);
  const edges = shuffled(TWO_LINE_CELLS, rnd);
  long.forEach((id, k) => { card[edges[k]] = id; });
  const [d1, d2] = DIAGONAL_CELLS.map((d) => shuffled(d, rnd));
  [d1[0], d1[1], d2[0], d2[1]].forEach((cell, k) => { card[cell] = common[k]; });
  const rest = shuffled([...common.slice(4), ...medium], rnd);
  const open = shuffled([d1[2], d1[3], d2[2], d2[3], ...edges.slice(long.length)], rnd);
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
      case 'trapped': keys.add(`trapped${PIECE[e.trapped] || ''}`); break;
      case 'endgame': keys.add(`endgame${cap(e.kind)}`); break;
    }
  }
  return [...keys].filter((k) => /^[a-zA-Z]{1,24}$/.test(k));
}
