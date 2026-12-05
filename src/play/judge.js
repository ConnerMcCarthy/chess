// Quick engine opinions for effects that need one: was the flagged player winning (upset on time), and is the side
// to move in zugzwang (Lichess TV only). Uses the page's one engine, a short search at a time, queued.
//
// Fair play: never while you have a game of your own going. The upset check runs only after a game has ended, and
// zugzwang only for other people's games on Lichess TV, and not while another tab has your game open.
import { sharedEngine } from './engine.js';
import { nullMoveFen, scoreFor, isZugzwang, isUpset, scoreLabel, zugzwangCandidate } from '../moments.js';
import { Chess } from 'chess.js';
import { boardFromFen, withoutCastling } from '../events.js';

let queue = Promise.resolve();
let ownGameAt = 0;   // last time another tab said it has a game of ours open
try { new BroadcastChannel('chess-game').addEventListener('message', (e) => { if (e.data?.type === 'own') ownGameAt = Date.now(); }); } catch { /* no BroadcastChannel */ }
const ownGameElsewhere = () => Date.now() - ownGameAt < 60000;

// The engine's main-line score for fen ({ cp } or { mate }, White's view), or null if it can't say in time.
export function evaluate(fen, { depth = 14, ms = 1200, variant = 'standard' } = {}) {
  const run = async () => {
    try { await sharedEngine().init(); } catch { return null; }   // loading the engine doesn't count against `ms`
    return search();
  };
  const search = () => new Promise((resolve) => {
    let last = null, done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(last); } };
    const timer = setTimeout(() => { sharedEngine().stop(); finish(); }, ms);
    sharedEngine().analyze({ fen, variant, multiPv: 1, depth, onInfo: (i) => { if (i.multiPv === 1) last = i; }, onDone: finish }).catch(finish);
  });
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

// After a time out: { sub } for the UPSET banner if the flagged side ('w'|'b') was clearly winning, else null.
export async function upsetCheck(fen, flagged, variant = 'standard') {
  const info = await evaluate(fen, { depth: 16, ms: 1500, variant }).catch(() => null);
  const score = scoreFor(info, flagged);
  if (!isUpset(score)) return null;
  return { sub: `${flagged === 'w' ? 'WHITE' : 'BLACK'} WAS ${scoreLabel(score, info)}` };
}

// Is the side to move in zugzwang? true / false. Endgames only (see zugzwangCandidate).
export async function zugzwangCheck(fen, variant = 'standard') {
  if (ownGameElsewhere() || !zugzwangCandidate(boardFromFen(fen))) return false;
  try { const c = new Chess(withoutCastling(fen)); if (c.inCheck() || c.isGameOver()) return false; } catch { return false; }
  const turn = fen.split(' ')[1] || 'w';
  const move = scoreFor(await evaluate(fen, { variant }).catch(() => null), turn);
  if (move == null || move > 50) return false;   // moving is fine: skip the second search
  const pass = scoreFor(await evaluate(nullMoveFen(fen), { variant }).catch(() => null), turn);
  return isZugzwang(move, pass);
}
