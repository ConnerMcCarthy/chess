// Snapshot of the stream's tactic counts for the rarity page (chess.connermccarthy.com/rarity/).
// Run: npm run rarity   (reads the stream's tally, writes server/data/rarity.json and dist/rarity/data.json)
// The page is static: it changes only when this runs. The tally key itself is never written out.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SQUARES } from '../src/bingo-core.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = join(root, 'server', 'data');
const { tallyKey } = JSON.parse(readFileSync(join(data, 'stream-control.json'), 'utf8'));
const tally = JSON.parse(readFileSync(join(data, `tally-${tallyKey}.json`), 'utf8'));

// Which count each square uses. The "every tactic" counts (all) are complete since counting began; the square counts
// (tactics) missed several squares before 2026-12-06, so squares are read from all.
const KEY = {
  knightFork: 'forkByKnight', rookFork: 'forkByRook', pawnFork: 'forkByPawn', bishopFork: 'forkByBishop', kingFork: 'forkByKing',
  queenFork: 'forkByQueen', royalFork: 'forkRoyal', tripleFork: 'forkTriple', knightSac: 'sacKnight', bishopSac: 'sacBishop',
  queenSac: 'sacQueen', noEscape: 'pinAttack', castlingLost: 'uncastled', pigs: 'rooksSeventh', backRank: 'mateBackrank',
  pawnMate: 'matePawn', smothered: 'mateSmothered', doubleCheck: 'doublecheck', kingsDiscovery: 'discoveredKing',
  rookEndgame: 'endgameRook', queenEndgame: 'endgameQueen', bishopKnight: 'endgameBishopKnight', insufficient: 'endgameInsufficient',
};
const count = (all, id) => id === 'exchangeSac' ? (all.sacExchange || 0) + (all.sacRook || 0)
  : id === 'underpromotion' ? (all.promotion || 0) - (all.promoteQueen || 0)
  : all[KEY[id] || id] || 0;

const speeds = Object.entries(tally.speeds || {}).map(([speed, s]) => ({
  speed, games: s.games, moves: s.moves,
  squares: SQUARES.map((sq) => ({ id: sq.id, name: sq.name.replace(/­/g, ''), tier: sq.tier, n: count(s.all || {}, sq.id) })),
  all: Object.entries(s.all || {}).sort((a, b) => b[1] - a[1]),
})).filter((s) => s.games > 0).sort((a, b) => b.games - a.games);

const out = JSON.stringify({ made: new Date().toISOString(), since: tally.since, updated: tally.updated, speeds });
writeFileSync(join(data, 'rarity.json'), out);
if (existsSync(join(root, 'dist'))) { mkdirSync(join(root, 'dist', 'rarity'), { recursive: true }); writeFileSync(join(root, 'dist', 'rarity', 'data.json'), out); }
console.log(`rarity: ${speeds.map((s) => `${s.speed} ${s.games} games`).join(', ')}`);
