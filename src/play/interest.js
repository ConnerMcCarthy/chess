// What makes a game worth replaying: finds stretches of play with a story (a sacrifice that works, a combination, a
// king hunt, an unusual mate, a promotion to the right piece, a great escape) rather than counting tactics.
// Pure, for the finder script (scripts/find-replays.mjs) and tests.
//
//   findStories(game)            candidates from the moves alone. Bullet games are full of blunders that look like
//                                sacrifices, so a story with `ask` still needs the engine's opinion of that move
//   judgeStory(story, answer)    the story with its final points, or null when the engine says it was a mistake
//   gameScore(stories)           the game's score: its best story, plus a little for others
import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen } from '../events.js';

export const VERSION = 1;      // raise when the scoring changes: the finder then scores every game again
export const LIST_FROM = 50;   // games scoring this or more make the replay list

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
const FILES = 'abcdefgh';
const other = (c) => (c === 'w' ? 'b' : 'w');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const times = (n) => ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'][n] || String(n);
function material(board) {
  const m = { w: 0, b: 0, wp: 0, bp: 0 };   // wp, bp: pieces other than king and pawns
  for (const p of Object.values(board)) { const c = p === p.toUpperCase() ? 'w' : 'b', k = p.toLowerCase(); m[c] += VALUE[k]; if (k !== 'k' && k !== 'p') m[`${c}p`]++; }
  return m;
}
const dist = (a, b) => Math.max(Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])), Math.abs(a[1] - b[1]));

// moves: SAN moves separated by spaces. Returns the positions: [{ fen, uci, san, color, ... }], the start first.
export function positions(moves, startFen) {
  const chess = startFen ? new Chess(startFen) : new Chess();
  const nodes = [{ fen: chess.fen(), board: boardFromFen(chess.fen()), uci: null, san: null, events: [] }];
  for (const san of moves.split(' ').filter(Boolean)) {
    const m = chess.move(san);
    nodes.push({ fen: m.after, board: boardFromFen(m.after), uci: m.from + m.to + (m.promotion || ''), san: m.san, color: m.color, piece: m.piece, from: m.from, to: m.to, captured: m.captured, promotion: m.promotion, check: /[+#]/.test(m.san), mate: m.san.endsWith('#') });
  }
  nodes.forEach((n) => { const m = material(n.board); n.mat = m; n.bal = m.w - m.b; });
  return nodes;
}
const balance = (n, c) => (c === 'w' ? n.bal : -n.bal);

// game: { moves, winner: 'white' | 'black' | undefined, status, startFen? }
export function findStories(game, nodes = positions(game.moves, game.startFen)) {
  const stories = [], last = nodes.length - 1, end = nodes[last];
  const winner = game.winner === 'white' ? 'w' : game.winner === 'black' ? 'b' : null;
  const add = (s) => stories.push({ ask: null, ...s });
  const movesTo = (a, b) => Math.floor((b - a) / 2) + 1;   // the same side's moves from ply a to ply b

  // ----- sacrifices: material given up on purpose, still down after the dust settles, and paid back -----
  for (let i = 1; i < last - 1; i++) {
    const S = nodes[i].color, n = nodes[i], start = balance(nodes[i - 1], S);
    const reply = nodes[i + 1], next = nodes[i + 2];
    if (!reply.captured || balance(reply, S) > start - 2) continue;
    if (balance(next, S) > start - 2) continue;                    // simply taken back: a trade
    if (reply.captured === 'p') continue;
    const down = start - balance(next, S);
    const gave = reply.captured === 'r' && down <= 2 ? 'exchange' : PIECE[reply.captured];   // a rook for a knight or bishop
    // What came of it, within the next eight moves.
    const to = Math.min(last, i + 16);
    let pay = null;
    if (end.mate && end.color === S && last <= to) pay = { at: last, mate: true };
    else {
      for (let k = i + 2; k <= to && !pay; k++) {
        const settled = Math.min(balance(nodes[k], S), balance(nodes[Math.min(last, k + 1)], S), balance(nodes[Math.min(last, k + 2)], S));
        if (nodes[k].color === S && settled >= start + 2) pay = { at: k, won: settled - start };
      }
      if (!pay && winner === S && game.status === 'resign' && last - i <= 8) pay = { at: last, resign: true };
    }
    if (!pay) continue;
    // Taken back a move or two later: a slow trade, not a sacrifice.
    if (!pay.mate && [i + 2, i + 4, i + 6].some((k) => k <= last && nodes[k].to === reply.to && VALUE[nodes[k].captured] >= down)) continue;
    const base = { queen: 62, rook: 44, exchange: 36, bishop: 40, knight: 40 }[gave] + (down >= 5 && gave !== 'queen' ? 6 : 0);
    const n2 = movesTo(i, pay.at);
    add({
      kind: 'sacrifice', side: S, from: i, to: pay.at, key: i, ask: i, base: base + (pay.mate ? 16 : pay.resign ? 6 : Math.min(8, pay.won)),
      title: pay.mate ? `${cap(gave)} sacrifice, mate in ${n2}` : pay.resign ? `${cap(gave)} sacrifice forces resignation` : `${cap(gave)} sacrifice wins it back with interest`,
      piece: reply.captured, square: n.to, mate: !!pay.mate,
    });
  }

  // ----- combinations: one side's moves in a row, every one a check, a capture or a tactic, building to a win -----
  const TACTIC = { fork: 'fork', pin: 'pin', skewer: 'skewer', discovered: 'discovered attack', doublecheck: 'double check', trappedQueen: 'trapped queen', removeDefender: 'removed defender', counterattack: 'counterattack', octopus: 'octopus', pinAttack: 'pinned piece', trapped: 'trapped piece' };
  const tacticsAt = (i) => {
    const n = nodes[i];
    if (!n.events) n.events = analyzeMove(nodes[i - 1].fen, n.fen, n.uci, Chess, { earlier: nodes.slice(Math.max(0, i - 4), i - 1).map((x) => x.fen) });
    return [...new Set(n.events.map((e) => (e.type === 'discovered' && e.check ? 'discovered check' : e.type === 'fork' && e.royal ? 'royal fork' : TACTIC[e.type])).filter(Boolean))];
  };
  for (const S of ['w', 'b']) {
    let run = [];
    // Cheap tests first (looking for tactics is slow): did the run win a lot or mate, against a real army?
    const close = () => {
      while (run.length && !forcing(run[run.length - 1])) run.pop();
      const a = run[0], b = run[run.length - 1];
      if (run.length >= 3 && nodes[a - 1].mat[`${other(S)}p`] >= 2) {
        const won = Math.min(balance(nodes[b], S), balance(nodes[Math.min(last, b + 1)], S)) - balance(nodes[a - 1], S);
        const quiet = run.filter((i) => !forcing(i));
        if ((nodes[b].mate || won >= 5) && quiet.every((i) => tacticsAt(i).some((t) => t !== 'pin'))) {
          const names = [];
          for (const i of run) for (const t of tacticsAt(i)) if (!names.includes(t) && t !== 'pin') names.push(t);
          if (names.length >= 2) {
            add({
              kind: 'combination', side: S, from: a, to: b, key: a, ask: a, base: 22 + 7 * Math.min(4, names.length) + (nodes[b].mate ? 14 : Math.min(9, won)),
              title: `${cap(names.slice(0, 3).join(', then '))}${nodes[b].mate ? ' and mate' : ''}`, mate: nodes[b].mate,
            });
          }
        }
      }
      run = [];
    };
    const forcing = (i) => nodes[i].check || !!nodes[i].captured;
    for (let i = nodes[1]?.color === S ? 1 : 2; i <= last; i += 2) {
      if (forcing(i) || (run.length && forcing(run[run.length - 1]) && i + 2 <= last && forcing(i + 2))) run.push(i); else close();   // one quiet move between is fine, if it's a tactic
    }
    close();
  }

  // ----- king hunts: a king chased across the board by checks, and mated -----
  if (end.mate) {
    const S = end.color, king = S === 'w' ? 'k' : 'K', at = (n) => Object.keys(n.board).find((s) => n.board[s] === king);
    let a = last;
    while (a - 2 >= 1 && nodes[a - 2].check) a -= 2;
    const checks = movesTo(a, last), home = at(nodes[a - 1]), died = at(end);
    let walked = 0;
    for (let k = a; k <= last; k++) walked += dist(at(nodes[k - 1]), at(nodes[k]));
    if (checks >= 5 && walked >= 4 && dist(home, died) >= 3 && nodes[a - 1].mat[`${other(S)}p`] >= 2) {
      add({ kind: 'hunt', side: S, from: a, to: last, key: a, base: 46 + 3 * Math.min(8, checks - 5) + 4 * Math.min(5, dist(home, died)), title: `King hunt: ${times(checks).toLowerCase()} checks in a row, ${home} to ${died}`, mate: true });
    } else {
      const rank = S === 'w' ? 9 - died[1] : Number(died[1]);     // how far up the board the king was mated
      if (rank >= 4 && nodes[last].mat[`${other(S)}p`] >= 3) add({ kind: 'hunt', side: S, from: Math.max(1, last - 6), to: last, key: last, base: 44 + 5 * (Math.min(rank, 7) - 4), title: `King mated in the open on ${died}`, mate: true });
    }

    // ----- unusual mates -----
    const ev = nodes[last].events = analyzeMove(nodes[last - 1].fen, end.fen, end.uci, Chess);
    const m = ev.find((e) => e.type === 'checkmate'), special = [];
    if (m?.kind === 'smothered') special.push([80, 'Smothered mate']);
    if (end.san.startsWith('O-O')) special.push([92, 'Mate by castling']);
    if (end.piece === 'p' && end.from[0] !== end.to[0] && end.captured && !nodes[last - 1].board[end.to]) special.push([92, 'Mate by en passant']);
    if (end.promotion && end.promotion !== 'q') special.push([end.promotion === 'n' ? 88 : 56, `Mate by promoting to a ${PIECE[end.promotion]}`]);
    if (end.piece === 'k') special.push([72, 'The king moves and it’s mate']);
    if (m?.kind === 'pawn' && !end.promotion) special.push([54, 'Mate with a pawn']);
    const givers = new Chess(end.fen).attackers(died, S).length;
    if (givers >= 2) special.push([60, 'Double check and mate']);
    for (const [base, title] of special) add({ kind: 'mate', side: S, from: Math.max(1, last - 4), to: last, key: last, base, title, mate: true });

    const behind = -balance(nodes[last - 1], S);
    if (behind >= 5 && !special.length) add({ kind: 'behind', side: S, from: Math.max(1, last - 6), to: last, key: last, base: 40 + 2 * Math.min(12, behind), title: `Mate while down ${behind} points of material`, mate: true });
  }

  // ----- promotions to the right piece -----
  for (let i = 1; i <= last; i++) {
    const n = nodes[i];
    if (!n.promotion || n.promotion === 'q' || n.mate) continue;
    const asQueen = new Chess(nodes[i - 1].fen); asQueen.move({ from: n.from, to: n.to, promotion: 'q' });
    if (asQueen.isStalemate()) add({ kind: 'underpromotion', side: n.color, from: Math.max(1, i - 4), to: i, key: i, base: 76, title: `Promotes to a ${PIECE[n.promotion]}: a queen would be stalemate` });
    else if (n.promotion === 'n' && (n.check || tacticsAt(i).some((t) => /fork/.test(t)))) add({ kind: 'underpromotion', side: n.color, from: Math.max(1, i - 4), to: Math.min(last, i + 3), key: i, ask: i, base: 74, title: `Promotes to a knight with ${tacticsAt(i).some((t) => /fork/.test(t)) ? 'a fork' : 'check'}` });
    else if (n.promotion !== 'r') add({ kind: 'underpromotion', side: n.color, from: Math.max(1, i - 4), to: Math.min(last, i + 2), key: i, base: 52, title: `Promotes to a ${PIECE[n.promotion]}, just because` });   // to a rook happens more, and only shows off
  }

  // ----- stalemate escapes: the losing side gives its last pieces away to be stalemated -----
  if (game.status === 'stalemate') {
    const S = other(end.color);   // the side with no moves
    let a = last - 1, given = 0;
    while (a >= 1 && nodes[a].color === S && nodes[a + 1].captured && nodes[a + 1].to === nodes[a].to && nodes[a].piece !== 'p' && nodes[a].piece !== 'k') { given++; a -= 2; }
    if (given) add({ kind: 'escape', side: S, from: Math.max(1, a + 2), to: last, key: last, base: 70 + 6 * Math.min(4, given), title: 'Sacrifices into stalemate to save the game' });
  }
  return stories;
}

// Lichess's winning chances (0..100) for a score in centipawns; a mate counts as a sure thing.
export const winChance = ({ cp, mate }) => (mate != null ? (mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1));

// answer, for story.ask, all as winning chances for the story's side:
//   best: the best move there; second: the next best move (null if there was only one legal move); played: the move played
export function judgeStory(s, answer = null) {
  if (s.ask == null) return { ...s, points: Math.min(100, s.base) };
  if (!answer) return null;
  const { best, second, played } = answer;
  if (best - played > 8 || played < 45) return null;            // a mistake that happened to work out
  let points = s.base;
  // The only good move there. Worth less for a combination: nothing was given up, so it's easier to see.
  if (second != null && best - played <= 3 && second < 90) points += Math.min(22, Math.round((played - second) * 0.6)) * (s.kind === 'sacrifice' ? 1 : 0.5);
  if (second != null && second >= 95) points -= 14;            // everything was winning
  if (second == null) points -= 25;                            // forced: nothing to find
  const only = second != null && best - played <= 3 && played - second >= 15;
  return { ...s, only, points: Math.max(0, Math.min(100, Math.round(points))) };
}

// Best story first, and one story per stretch of the game (a sacrifice is usually part of a combination too).
export function rankStories(stories) {
  const kept = [];
  for (const s of [...stories].sort((a, b) => b.points - a.points)) {
    const same = kept.find((k) => k.side === s.side && s.from <= k.to && k.from <= s.to);
    if (same) { if (s.kind !== same.kind && s.points >= 35 && !same.also) same.also = s.title; } else kept.push({ ...s });
  }
  return kept;
}
export function gameScore(stories) {
  const kept = rankStories(stories);
  if (!kept.length) return 0;
  const extra = kept.slice(1, 3).reduce((n, s) => n + s.points * 0.12, 0) + (kept[0].also ? 6 : 0);
  return Math.min(100, Math.round(kept[0].points + extra));
}
