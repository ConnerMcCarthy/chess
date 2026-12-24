import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen, drawStyle, followsFrom, kingSquare, lowClockMs, lowTimeLevel, positionOver, speedOf, watchLowLevel, noLowPulse } from './events.js';
import { limitPerGame } from './moments.js';
import { Effects } from './effects.js';
import { materialDiff } from './material.js';
import { DEMO_GAMES } from './demo.js';
import { BoardStreamAdapter } from './boardstream.js';

// ---------- config: URL params win, then saved settings, then defaults ----------
// Settings can go in the query (?user=…) or after # (#token=…). The # part never reaches the server,
// so it's the safe place for a token when the overlay is hosted. Values after # win.
const params = new URLSearchParams(location.search);
for (const [k, v] of new URLSearchParams(location.hash.slice(1))) params.set(k, v);
const saved = JSON.parse(localStorage.getItem('chessfx') || '{}');
// The board position is saved per canvas size, so a 1080×1920 and a 1920×1080 overlay in the same
// OBS (which share one browser storage) don't overwrite each other. Username/token are shared.
const BOARD_KEY = `chessfx-board:${innerWidth}x${innerHeight}`;
const fits = (b) => b && b.x >= -1 && b.y >= -1 && b.x + b.size <= innerWidth + 1 && b.y + b.size <= innerHeight + 1;
const savedBoard = JSON.parse(localStorage.getItem(BOARD_KEY) || 'null') || (fits(saved.board) ? saved.board : null);

function defaultBoard() {
  // 9:16 default: board spans the full width, centred vertically.
  const size = Math.min(innerWidth, innerHeight);
  return { x: (innerWidth - size) / 2, y: (innerHeight - size) / 2, size };
}
function parseBoard(s) {
  const [x, y, size] = (s || '').split(',').map(Number);
  return [x, y, size].every(Number.isFinite) && size > 0 ? { x, y, size } : null;
}

const cfg = {
  user: (params.get('user') || saved.user || '').trim(),
  // Personal Lichess API token (scope board:play). Unlocks the real-time feed for your own games.
  token: (params.get('token') || saved.token || '').trim(),
  board: parseBoard(params.get('board')) || savedBoard || defaultBoard(),
  flip: params.get('flip') === '1',      // force black-at-bottom view
  game: params.get('game') || '',        // watch one specific game id (handy for testing)
};
function save() {
  localStorage.setItem('chessfx', JSON.stringify({ user: cfg.user, token: cfg.token }));
  localStorage.setItem(BOARD_KEY, JSON.stringify(cfg.board));
}

// ---------- state ----------
let orientation = cfg.flip ? 'black' : 'white';
let myColor = null;      // 'white' | 'black' | null when watching someone else
let prevFen = null;
let gameFens = [];     // every position seen this game, to tell a repetition from an agreed draw
let deadDraw = false;  // a move just reached a dead draw: show it once Lichess ends the game
let recentFens = [];   // positions before prevFen, oldest first (for sacrifices)
let seen = {};         // moments shown this game, for repeat cooldowns (moments.js COOLDOWN)
let gameEnded = false;
let demoRunning = false;
let feedMode = 'waiting for a game';  // shown in the setup panel only, never on stream
let clockAt = null;     // last clock times from Lichess: { wc, bc (seconds), at }
let speed = null;       // the game's speed, for the low-clock threshold
let increment = 0;      // seconds per move (bullet with increment: no low-clock pulse)
let movesSeen = 0;      // moves played in the game (clocks run once both sides have moved)

const fx = new Effects(document.getElementById('fx'), () => cfg.board, () => orientation);
const statusEl = document.getElementById('status');
function status(msg) {
  statusEl.textContent = msg;
  statusEl.style.opacity = msg ? 1 : 0;
}

// ---------- turning stream lines into effects ----------
const END_TEXT = { resign: 'RESIGNED', outoftime: 'TIME OUT', timeout: 'TIME OUT', draw: 'DRAW', aborted: 'ABORTED', noStart: 'ABORTED', variantEnd: 'GAME OVER' };

function handleLine(msg) {
  if (msg.players) {
    // Game description: first line of a stream (and possibly the last one).
    const me = cfg.user.toLowerCase();
    myColor = msg.myColor || (msg.players.white?.user?.id === me ? 'white' : msg.players.black?.user?.id === me ? 'black' : null);
    orientation = cfg.flip ? 'black' : (myColor || 'white');
    speed = msg.speed || speedOf(msg.clock?.initial, msg.clock?.increment);
    increment = msg.clock?.increment || 0;
  }

  if (msg.fen) {
    const fen = msg.fen.includes(' ') ? msg.fen : null;  // stream sends full FENs; guard anyway
    if (fen && prevFen && fen !== prevFen && !(msg.lm && followsFrom(prevFen, fen, msg.lm))) recentFens = [];   // a jump
    if (fen && prevFen && fen !== prevFen && msg.lm) {
      const events = limitPerGame(analyzeMove(prevFen, fen, msg.lm, Chess, { earlier: recentFens }), seen);
      for (const ev of events) fx.play(ev);
      recentFens = [...recentFens, prevFen].slice(-4);
      if (events.some((e) => e.type === 'checkmate' || e.type === 'stalemate')) gameEnded = true;
      else deadDraw = positionOver(fen, Chess);
    }
    if (fen && fen !== prevFen) gameFens.push(fen);
    if (fen && positionOver(fen, Chess)) gameEnded = true;   // also dead draws, and games joined after the end
    if (fen) prevFen = fen;
    if (typeof msg.turns === 'number') movesSeen = msg.turns;
    else if (fen && msg.lm) movesSeen++;
  }

  // Lichess only sends clock times with each move, so remember them and count down locally (see tickLowTime).
  if (typeof msg.wc === 'number') clockAt = { wc: msg.wc, bc: msg.bc, at: performance.now() };
  tickLowTime();

  const st = typeof msg.status === 'string' ? msg.status : msg.status?.name;
  if (st && !['created', 'started'].includes(st) && prevFen && (!gameEnded || (deadDraw && st === 'draw'))) {
    gameEnded = true;
    deadDraw = false;
    fx.lowTime = 0;
    if (st === 'mate' || st === 'stalemate') return;  // already shown from the position
    const winner = msg.winner === 'white' ? 'w' : msg.winner === 'black' ? 'b' : null;
    let text = END_TEXT[st] || 'GAME OVER';
    if (myColor && msg.winner) text = msg.winner === myColor ? 'VICTORY' : text;
    const sub = msg.winner === 'white' ? 'WHITE WINS' : msg.winner === 'black' ? 'BLACK WINS' : null;
    if (st === 'outoftime') {
      const flagged = winner ? (winner === 'w' ? 'b' : 'w') : (prevFen.split(' ')[1] || 'w');
      fx.play({ type: 'timeout', winner, square: kingSquare(prevFen, flagged), text: text === END_TEXT.outoftime ? 'TIME OUT!' : text, sub });
      // No engine in the overlay: an UPSET when the flagged side was up at least 3 points of material.
      const up = winner && materialDiff(boardFromFen(prevFen))[flagged].score;
      if (up >= 3) { const fen = prevFen; setTimeout(() => fx.play({ type: 'upset', winner, square: kingSquare(fen, flagged), sub: `${flagged === 'w' ? 'WHITE' : 'BLACK'} WAS UP ${up}` }), 3600); }
      return;
    }
    if (st === 'resign') {
      fx.play({ type: 'resign', winner, text, square: winner ? kingSquare(prevFen, winner === 'w' ? 'b' : 'w') : null, sub });
      return;
    }
    fx.play({ type: st === 'draw' ? 'draw' : 'gameover', ...(st === 'draw' && { style: drawStyle(gameFens, Chess) }), winner, text, ...(st === 'resign' && { sub }), kings: [kingSquare(prevFen, 'w'), kingSquare(prevFen, 'b')] });
  }
}

// ---------- Lichess connection ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (msg) => { if (!demoRunning) handleLine(msg); };

function lichess(path, signal) {
  const headers = cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {};
  return fetch(`https://lichess.org${path}`, { headers, signal });
}

async function readNdjson(res, onMsg) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;  // keep-alive
      try { onMsg(JSON.parse(line)); } catch (e) { console.warn('bad line', e); }
    }
  }
}

function resetGame() { prevFen = null; gameFens = []; deadDraw = false; recentFens = []; seen = {}; gameEnded = false; fx.lowTime = 0; clockAt = null; speed = null; increment = 0; movesSeen = 0; }

// Low-clock heartbeat from the last clock times, counted down for the side to move. In your own game it follows
// your clock; when watching someone else (TV) it follows whoever is to move.
// Thresholds by speed: 5s bullet / UltraBullet, 10s blitz, 30s rapid, 1 minute classical.
function tickLowTime() {
  if (!clockAt || gameEnded || !prevFen) { fx.lowTime = 0; return; }
  const toMove = (prevFen.split(' ')[1] || 'w') === 'w' ? 'white' : 'black';
  const left = (c) => (c === 'white' ? clockAt.wc : clockAt.bc) * 1000
    - (c === toMove && movesSeen >= 2 ? performance.now() - clockAt.at : 0);   // Lichess starts clocks after both first moves
  if (left(toMove) <= 0) { fx.lowTime = 0; return; }   // flagged: the game is over even before Lichess says so
  fx.lowTime = myColor ? (noLowPulse(speed, increment) ? 0 : lowTimeLevel(left(myColor), lowClockMs(speed))) : watchLowLevel(left('white'), left('black'), toMove, speed, increment);
}
setInterval(tickLowTime, 200);

// Real-time feed for your own game (needs a token with board:play). Returns false if Lichess refuses it.
async function streamBoard(id, color, signal) {
  const res = await lichess(`/api/board/game/stream/${encodeURIComponent(id)}`, signal);
  if (!res.ok) { console.warn('board stream refused', res.status); return false; }
  resetGame();
  feedMode = 'real-time';
  const adapter = new BoardStreamAdapter(Chess, color);
  await readNdjson(res, (m) => adapter.feed(m).forEach(live));
  return true;
}

// Public feed: works for any game, but Lichess delays it by 3 moves (anti-cheat).
async function streamPublic(id, signal) {
  const res = await fetch(`https://lichess.org/api/stream/game/${encodeURIComponent(id)}`, { signal });
  if (res.status === 429) { status('Lichess rate limit: waiting 1 min'); await sleep(60000); return; }
  if (!res.ok) throw new Error(`stream ${res.status}`);
  resetGame();
  feedMode = 'delayed 3 moves (public feed)';
  await readNdjson(res, live);
}

let current = null;  // { id, abort }
async function followGame(id, color, boardOk) {
  if (current?.id === id) return;
  current?.abort.abort();
  const me = (current = { id, abort: new AbortController() });
  status('');
  try {
    const realTime = cfg.token && boardOk !== false && (await streamBoard(id, color, me.abort.signal));
    if (!realTime) await streamPublic(id, me.abort.signal);
  } catch (e) {
    if (e.name !== 'AbortError') { console.warn(e); status(`Could not follow game: ${e.message}`); }
  } finally {
    if (current === me) { current = null; clockAt = null; fx.lowTime = 0; feedMode = 'waiting for a game'; }
  }
  return gameEnded;
}

// With a token: Lichess pushes "gameStart" the instant a game begins.
async function watchEvents() {
  for (;;) {
    try {
      const res = await lichess('/api/stream/event');
      if (res.status === 401) { status('Lichess token rejected: press C to fix it'); await sleep(30000); continue; }
      if (res.status === 429) { status('Lichess rate limit: waiting 1 min'); await sleep(60000); continue; }
      if (!res.ok) throw new Error(`events ${res.status}`);
      status('');
      await readNdjson(res, (m) => {
        if (m.type === 'gameStart' && m.game?.gameId) followGame(m.game.gameId, m.game.color, m.game.compat?.board);
      });
    } catch (e) {
      console.warn(e);
      status('Lichess unreachable, retrying…');
    }
    await sleep(5000);
  }
}

// Without a token: poll the user's status every 4 s, then use the (delayed) public feed.
async function watchUser() {
  const finished = new Set();
  for (;;) {
    if (cfg.user && !demoRunning) {
      try {
        const res = await fetch(`https://lichess.org/api/users/status?ids=${encodeURIComponent(cfg.user)}&withGameIds=true`);
        if (res.status === 429) { status('Lichess rate limit: waiting 1 min'); await sleep(60000); continue; }
        const [s] = await res.json();
        if (!s) status(`Lichess user "${cfg.user}" not found`);
        else if (s.playingId && !finished.has(s.playingId)) {
          if (await followGame(s.playingId, null, false)) finished.add(s.playingId);
        } else status('');
      } catch (e) {
        console.warn(e);
        status('Lichess unreachable, retrying…');
      }
    } else if (!cfg.user && !demoRunning) {
      status('No Lichess username set: press C (Interact) or add ?user=NAME');
    }
    await sleep(4000);
  }
}

// ---------- demo replay (press D, or ?demo=1) ----------
async function runDemo() {
  if (demoRunning) return;
  demoRunning = true;
  status('');
  const saveState = { orientation, myColor, prevFen, gameEnded };
  for (const g of DEMO_GAMES) {
    const chess = new Chess(g.fen);
    myColor = 'white'; orientation = cfg.flip ? 'black' : 'white';
    prevFen = null; gameFens = []; deadDraw = false; recentFens = []; seen = {}; gameEnded = false;
    handleLine({ fen: chess.fen(), wc: 60, bc: 60 });
    for (const [i, san] of g.moves.entries()) {
      await sleep(g.delay || 900);
      const m = chess.move(san);
      const wc = g.lowClock ? Math.max(1, 12 - i) : 60;
      handleLine({ fen: chess.fen(), lm: m.from + m.to + (m.promotion || ''), wc, bc: 60 });
    }
    await sleep(3500);
    fx.lowTime = 0;
  }
  ({ orientation, myColor, prevFen, gameEnded } = saveState);
  demoRunning = false;
}

// ---------- calibration (press C in OBS "Interact", or ?calibrate=1) ----------
const calib = document.getElementById('calib');
const box = document.getElementById('calib-box');
const userInput = document.getElementById('calib-user');
const readout = document.getElementById('calib-readout');

function drawCalib() {
  const b = cfg.board;
  Object.assign(box.style, { left: b.x + 'px', top: b.y + 'px', width: b.size + 'px', height: b.size + 'px' });
  const files = orientation === 'black' ? 'hgfedcba' : 'abcdefgh';
  const ranks = orientation === 'black' ? '12345678' : '87654321';
  box.querySelector('.files').innerHTML = [...files].map((f) => `<span>${f}</span>`).join('');
  box.querySelector('.ranks').innerHTML = [...ranks].map((r) => `<span>${r}</span>`).join('');
  // Keep the panel out of the way: put it on whichever side of the board has more room.
  const panel = document.getElementById('calib-panel');
  const roomAbove = b.y, roomBelow = innerHeight - (b.y + b.size);
  panel.className = roomBelow > roomAbove ? 'bottom' : 'top';
  for (const [id, v] of [['calib-x', b.x], ['calib-y', b.y], ['calib-size', b.size]]) {
    const el = document.getElementById(id);
    if (document.activeElement !== el) el.value = Math.round(v);
  }
  readout.textContent = `feed: ${cfg.token ? feedMode : 'delayed 3 moves (no token)'} · board=${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.size)}  (page ${innerWidth}×${innerHeight})`;
}
function toggleCalib(on = calib.hidden) {
  calib.hidden = !on;
  userInput.value = cfg.user;
  document.getElementById('calib-token').value = cfg.token;
  if (on) drawCalib();
}

let drag = null;
box.addEventListener('pointerdown', (e) => {
  drag = { mode: e.target.classList.contains('handle') ? 'resize' : 'move', sx: e.clientX, sy: e.clientY, b: { ...cfg.board } };
  box.setPointerCapture(e.pointerId);
});
box.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
  if (drag.mode === 'move') cfg.board = { ...drag.b, x: drag.b.x + dx, y: drag.b.y + dy };
  else cfg.board = { ...drag.b, size: Math.max(80, drag.b.size + Math.max(dx, dy)) };
  drawCalib();
});
box.addEventListener('pointerup', () => { drag = null; save(); });

// Typed numbers (e.g. copied from OBS's Edit Transform of the Window Capture).
for (const [id, key] of [['calib-x', 'x'], ['calib-y', 'y'], ['calib-size', 'size']]) {
  document.getElementById(id).addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (!Number.isFinite(v) || (key === 'size' && v < 40)) return;
    cfg.board = { ...cfg.board, [key]: v };
    save(); drawCalib();
  });
}

const tokenInput = document.getElementById('calib-token');
document.getElementById('calib-save').addEventListener('click', () => {
  const tokenChanged = tokenInput.value.trim() !== cfg.token;
  const userChanged = userInput.value.trim() !== cfg.user;
  cfg.user = userInput.value.trim();
  cfg.token = tokenInput.value.trim();
  save();
  toggleCalib(false);
  if (tokenChanged || userChanged) location.reload();  // restart the Lichess connection with the new settings
});
document.getElementById('calib-reset').addEventListener('click', () => { cfg.board = defaultBoard(); save(); drawCalib(); });

// ---------- keyboard (works in OBS via right-click → Interact) ----------
const TEST_SQUARES = ['e4', 'd5', 'f6', 'c3'];
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') { if (e.key === 'Enter') document.getElementById('calib-save').click(); return; }
  const k = e.key.toLowerCase();
  if (k === 'c') toggleCalib();
  else if (k === 'escape') toggleCalib(false);
  else if (k === 'h' && !calib.hidden) { const pn = document.getElementById('calib-panel'); pn.hidden = !pn.hidden; }
  else if (k === 'd') runDemo();
  else if (!calib.hidden && e.key.startsWith('Arrow')) {
    const step = e.shiftKey ? 10 : 1;
    const b = { ...cfg.board };
    if (e.altKey) b.size += e.key === 'ArrowUp' || e.key === 'ArrowRight' ? step : -step;
    else if (e.key === 'ArrowLeft') b.x -= step; else if (e.key === 'ArrowRight') b.x += step;
    else if (e.key === 'ArrowUp') b.y -= step; else b.y += step;
    cfg.board = b; save(); drawCalib();
    e.preventDefault();
  } else {
    const sq = TEST_SQUARES[Math.floor(Math.random() * TEST_SQUARES.length)];
    const tests = {
      1: { type: 'capture', square: sq, color: 'w', victim: 'n', victimColor: 'b' },
      2: { type: 'capture', square: sq, color: 'b', victim: 'q', victimColor: 'w' },
      3: { type: 'check', square: 'e8', color: 'w' },
      4: { type: 'checkmate', square: 'e8', winner: 'w' },
      5: { type: 'castle', color: 'w', kingFrom: 'e1', kingTo: 'g1', rookFrom: 'h1', rookTo: 'f1' },
      6: { type: 'promotion', square: 'a8', color: 'w', piece: 'q' },
      7: { type: 'gameover', winner: 'w', text: 'VICTORY' },
      9: { type: 'fork', square: 'e7', targets: ['g8', 'c8'], color: 'w', piece: 'n' },
      0: { type: 'octopus', square: 'd6', targets: ['e8', 'b7', 'f7', 'b5'], color: 'w' },
      t: { type: 'timeout', winner: 'b', square: 'e1', sub: 'BLACK WINS' },
      r: { type: 'resign', winner: 'w', square: 'e8', sub: 'WHITE WINS' },
      u: { type: 'upset', winner: 'b', square: 'e1', sub: 'WHITE WAS +4.2' },
      z: { type: 'zugzwang', color: 'w', square: 'e1', squares: ['d1', 'f1', 'd2', 'f2'], sub: 'WHITE MUST MOVE' },
      s: { type: 'sacrifice', color: 'w', piece: 'b', square: 'h7', took: 'p', gained: 1, exchange: false },
      o: { type: 'doubledRooks', color: 'w', squares: ['e2', 'e1'], line: 'file', lead: 'e2' },
      f: { type: 'frozen', squares: ['b3', 'b4', 'c4', 'c5', 'd3', 'd4', 'e4', 'e5'], color: 'w' },
      p: { type: 'pin', square: 'b5', pinned: 'c6', behind: 'e8', color: 'w', absolute: true },
    };
    if (tests[k]) fx.play(tests[k]);
    if (k === '8') fx.lowTime = fx.lowTime ? 0 : 1;
  }
});
addEventListener('resize', () => { if (!calib.hidden) drawCalib(); });

// ---------- start ----------
if (params.get('calibrate') === '1') toggleCalib(true);
if (params.get('demo') === '1') runDemo();
if (cfg.game) followGame(cfg.game, null, !!cfg.token);
else if (cfg.token) watchEvents();
else watchUser();
