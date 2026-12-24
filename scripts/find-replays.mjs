// Finds the stream games worth replaying (chess.connermccarthy.com/#/replays) and scores them (src/play/interest.js).
// Run: npm run replays   (safe to stop and run again: it only looks at games it hasn't scored yet)
//
// Reads the recorded games (server/data/moments.json), gets their moves from Lichess, finds the candidates, asks the
// engine about the sacrifices and combinations, and writes server/data/replays.json plus dist/replays/data.json (what the
// page reads). Moves are kept in server/data/replay-games.json, so a new scoring (VERSION) needs no new download.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findStories, gameScore, judgeStory, LIST_FROM, positions, rankStories, VERSION, winChance } from '../src/play/interest.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), data = join(root, 'server', 'data');
const load = (f, d) => { try { return JSON.parse(readFileSync(join(data, f), 'utf8')); } catch { return d; } };
const save = (path, v) => { writeFileSync(`${path}.tmp`, JSON.stringify(v)); renameSync(`${path}.tmp`, path); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT = Number(process.env.LIMIT) || Infinity;   // LIMIT=200: only the newest 200, for trying things out
const NODES = 90000;                                   // engine positions per question: about half a second

const recorded = load('moments.json', { games: [] }).games.slice(0, LIMIT);
const games = load('replay-games.json', {});           // id -> { moves, winner, status, white: rating, black: rating }
let done = load('replays.json', { version: VERSION, games: {} });
if (done.version !== VERSION) done = { version: VERSION, games: {} };

// ---------- moves from Lichess ----------
const missing = recorded.filter((g) => !games[g.gameId] && !done.games[g.gameId]).map((g) => g.gameId);
for (let i = 0; i < missing.length; i += 300) {
  const res = await fetch('https://lichess.org/api/games/export/_ids?moves=true&clocks=false&evals=false&opening=false', { method: 'POST', headers: { Accept: 'application/x-ndjson', 'Content-Type': 'text/plain' }, body: missing.slice(i, i + 300).join(',') });
  if (res.status === 429) { console.log('Lichess asks to slow down: waiting a minute'); await sleep(65000); i -= 300; continue; }
  if (!res.ok) throw new Error(`Lichess ${res.status}`);
  for (const l of (await res.text()).split('\n').filter(Boolean)) {
    const g = JSON.parse(l);
    if (g.variant !== 'standard' || ['started', 'created'].includes(g.status)) continue;
    games[g.id] = { moves: g.moves, winner: g.winner, status: g.status, white: g.players?.white?.rating, black: g.players?.black?.rating };
  }
  save(join(data, 'replay-games.json'), games);
  await sleep(1500);
}

// ---------- the engine (Hill Lab's Fairy-Stockfish), started the first time it's needed ----------
// Its script is CommonJS and this repo isn't, so it runs from a copy in a folder of its own.
let engine = null;
async function startEngine() {
  const dir = join(data, 'engine');
  mkdirSync(dir, { recursive: true });
  for (const f of ['stockfish.js', 'stockfish.wasm', 'stockfish.worker.js']) copyFileSync(join(root, 'hill', 'engine', f), join(dir, f));
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}');
  const sf = await createRequire(import.meta.url)(join(dir, 'stockfish.js'))({ locateFile: (f) => join(dir, f), wasmBinary: readFileSync(join(dir, 'stockfish.wasm')) });
  let onLine = null;
  sf.addMessageListener((l) => onLine?.(String(l)));
  const until = (word, each) => new Promise((ok) => { onLine = (l) => { if (l.startsWith(word)) ok(l); else each?.(l); }; });
  for (const c of ['uci', 'setoption name Threads value 1', 'setoption name Hash value 32', 'setoption name MultiPV value 2']) sf.postMessage(c);
  const ready = until('readyok'); sf.postMessage('isready'); await ready;
  // The best two moves: [{ move, cp | mate }], for the side to move.
  return async (fen) => {
    const lines = [];
    const over = until('bestmove', (l) => {
      const m = /multipv (\d+) score (cp|mate) (-?\d+).* pv (\S+)/.exec(l);
      if (m) lines[m[1] - 1] = { move: m[4], [m[2]]: Number(m[3]) };
    });
    sf.postMessage(`position fen ${fen}`); sf.postMessage(`go nodes ${NODES}`);
    await over;
    return lines;
  };
}
// How good was the move at ply i, against the best and second best there? As winning chances (judgeStory).
async function askAbout(game, nodes, i) {
  game.asked ||= {};   // kept with the moves, so a new scoring asks the engine only what's new
  return (game.asked[i] ||= await ask(nodes, i));
}
async function ask(nodes, i) {
  engine ||= await startEngine();
  const [a, b] = await engine(nodes[i - 1].fen);
  if (!a) return null;
  const uci = nodes[i].uci, best = winChance(a), second = b ? winChance(b) : null;
  if (a.move === uci) return { best, second, played: best };
  if (nodes[i].mate) return { best: 100, second: best, played: 100 };
  const [r] = await engine(nodes[i].fen);
  if (!r) return null;
  const played = 100 - winChance(r);
  return { best: Math.max(best, played), second: best, played };
}

// ---------- score ----------
const todo = recorded.filter((g) => games[g.gameId] && !done.games[g.gameId]), t0 = Date.now();
let asked = 0;
const write = () => {
  save(join(data, 'replays.json'), done);
  save(join(data, 'replay-games.json'), games);
  const list = Object.values(done.games).filter((g) => g.score >= LIST_FROM).sort((a, b) => b.at.localeCompare(a.at));
  save(join(data, 'replays-list.json'), { made: new Date().toISOString(), scored: Object.keys(done.games).length, games: list });
  if (existsSync(join(root, 'dist', 'overlay'))) { mkdirSync(join(root, 'dist', 'replays'), { recursive: true }); copyFileSync(join(data, 'replays-list.json'), join(root, 'dist', 'replays', 'data.json')); }
  return list.length;
};
for (const [k, g] of todo.entries()) {
  const game = games[g.gameId];
  let stories = [];
  try {
    const nodes = positions(game.moves);
    for (const s of findStories(game, nodes)) {
      const j = judgeStory(s, s.ask == null ? null : (asked++, await askAbout(game, nodes, s.ask)));
      if (j) stories.push(j);
    }
    stories = rankStories(stories);
  } catch (e) { console.log(`${g.gameId}: ${e.message}`); }
  const score = gameScore(stories);
  done.games[g.gameId] = score < LIST_FROM ? { score } : {
    score, gameId: g.gameId, speed: g.speed, white: g.white, black: g.black, ratings: [game.white, game.black], at: g.at, moments: g.moments,
    stories: stories.slice(0, 3).map(({ kind, side, from, to, key, title, points, also, only }) => ({ kind, side, from, to, key, title, points, ...(also && { also }), ...(only && { only }) })),
  };
  if (k % 200 === 199) { write(); console.log(`${k + 1} of ${todo.length}, ${asked} engine questions, ${Math.round((Date.now() - t0) / 1000)} s`); }
}
console.log(`replays: ${todo.length} games scored, ${write()} on the list`);
process.exit(0);
