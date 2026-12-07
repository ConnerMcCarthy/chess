// Status relay for the "what I'm doing" OBS overlay.
// The play site POSTs its current activity; the overlay in OBS listens with Server-Sent Events.
// Channels are keyed by a long random secret made on the site. Everything is in memory: nothing is stored.
//
//   POST /status/api/<key>          body: small JSON object (the status)
//   GET  /status/api/<key>/events   text/event-stream; sends the current status, then every change
//   POST /status/api/<key>/tally    Tactic Bingo counts to add: { speed, add: { fork: 2, ... }, games, moves }
//   GET  /status/api/<key>/tally    the running totals, per game speed
//   POST /status/api/login          chesseffects.app after a Lichess login, with the token as a Bearer header. The token is
//                                   checked with Lichess and then dropped; only the username and the time go into
//                                   TALLY_DIR/logins.log, one "ISO time<TAB>username" line per login.
//
// Statuses live in memory only. Tactic counts (numbers only: tactic ids, games, moves, per speed) are kept in
// TALLY_DIR (default server/data/) so they survive restarts, for tuning how rare each bingo square is.
//
// Run: PORT=3008 node server/status-relay.mjs   (PM2 name: chess-status; nginx proxies /status/api/)

import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, renameSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SQUARES } from '../src/bingo-core.js';
import { oneIn, ratesFrom, worthReplay } from '../src/play/replays.js';   // the replay page's rarity score

const PORT = Number(process.env.PORT) || 3008;
const HOST = process.env.HOST || '127.0.0.1';
const KEY_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_BODY = 4000;                // a tally batch with every tactic key (nginx allows 4k)
const MAX_CHANNELS = 2000;
const MAX_LISTENERS = 10;            // OBS sources per key
const STALE_MS = 5 * 60 * 1000;      // no heartbeat for this long: the site was closed, go idle
const FORGET_MS = 24 * 60 * 60 * 1000;
const IDLE = { state: 'idle' };

const channels = new Map();          // key -> { status, at, listeners: Set<res> }

// ---------- tactic counts ----------
const TALLY_DIR = process.env.TALLY_DIR || join(dirname(fileURLToPath(import.meta.url)), 'data');
const SPEEDS = new Set(['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence', 'unknown']);
const ID_RE = /^[a-zA-Z]{1,24}$/;
const tallyFile = (key) => join(TALLY_DIR, `tally-${key}.json`);
const tallies = new Map();           // key -> { since, updated, speeds: { bullet: { games, moves, tactics: { fork: n } } } }
const dirty = new Set();
const MAX_TALLIES = 500;
function tally(key) {
  let t = tallies.get(key);
  if (!t) {
    if (tallies.size >= MAX_TALLIES) return null;
    try { t = JSON.parse(readFileSync(tallyFile(key), 'utf8')); } catch { t = { since: new Date().toISOString(), speeds: {} }; }
    tallies.set(key, t);
  }
  return t;
}
const count = (v, max) => (Number.isInteger(v) && v > 0 ? Math.min(v, max) : 0);
function addTally(key, body) {
  const speed = SPEEDS.has(body.speed) ? body.speed : 'unknown';
  const t = tally(key);
  if (!t) return;
  const s = (t.speeds[speed] ||= { games: 0, moves: 0, tactics: {} });
  s.games += count(body.games, 5);
  s.moves += count(body.moves, 2000);
  for (const [id, n] of Object.entries(body.add || {}).slice(0, 40)) if (ID_RE.test(id)) s.tactics[id] = (s.tactics[id] || 0) + count(n, 500);
  // Every tactic key (not just bingo squares), for choosing new squares and their rarity.
  if (body.all && typeof body.all === 'object') {
    s.all ||= {};
    for (const [id, n] of Object.entries(body.all).slice(0, 120)) if (ID_RE.test(id)) s.all[id] = (s.all[id] || 0) + count(n, 5000);
  }
  t.updated = new Date().toISOString();
  dirty.add(key);
}
function flushTallies() {
  if (!dirty.size) return;
  mkdirSync(TALLY_DIR, { recursive: true });
  for (const key of dirty) {
    const tmp = tallyFile(key) + '.tmp';
    writeFileSync(tmp, JSON.stringify(tallies.get(key), null, 1));
    renameSync(tmp, tallyFile(key));
  }
  dirty.clear();
}
setInterval(flushTallies, 10000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { flushTallies(); flushMoments(); } finally { process.exit(0); } });

function channel(key, create) {
  let c = channels.get(key);
  if (!c && create) {
    if (channels.size >= MAX_CHANNELS) return null;
    c = { status: IDLE, at: Date.now(), listeners: new Set() };
    channels.set(key, c);
  }
  return c;
}

function send(res, status) { res.write(`data: ${JSON.stringify(status)}\n\n`); }
function publish(c, status) {
  c.status = status;
  for (const res of c.listeners) send(res, status);
}

// ---------- rare moments: games where rare and legendary tactics happened, for the replay page ----------
//   POST /status/api/<stream tally key>/moment  { gameId, speed, fen, where, ids: [square ids], white, black }
//   GET  /status/api/moments[?all=1|?tactic=id]  the games that make the replay list (all=1: every recorded game;
//                                                tactic: every game with that square), newest
//                                                first, and the total recorded (public: Lichess games are public)
// Only the stream's own key may write (server/data/stream-control.json), so nobody else can add games to the list.
const MOMENTS_FILE = join(TALLY_DIR, 'moments.json');
const MAX_GAMES = 5000, MAX_PER_GAME = 40;   // about 450 bytes a game: 5,000 is about 2.5 MB, several days of streaming
const RARE = new Map(SQUARES.filter((s) => s.tier === 'rare' || s.tier === 'legendary').map((s) => [s.id, s.tier]));
let moments = null, momentsDirty = false;
const TIER = Object.fromEntries(SQUARES.map((s) => [s.id, s.tier]));
function loadMoments() {
  if (!moments) {
    try { moments = JSON.parse(readFileSync(MOMENTS_FILE, 'utf8')); } catch { moments = { games: [] }; }
    // Squares get retiered: label every recorded moment with its tier now, so the list and its odds use today's tiers.
    for (const g of moments.games) for (const m of g.moments) if (TIER[m.id] && m.tier !== TIER[m.id]) { m.tier = TIER[m.id]; momentsDirty = true; }
  }
  return moments;
}
function streamKey() {
  try { return JSON.parse(readFileSync(join(TALLY_DIR, 'stream-control.json'), 'utf8')).tallyKey || null; } catch { return null; }
}
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
function addMoment(b) {
  if (!/^[a-zA-Z0-9]{8}$/.test(b.gameId || '')) return false;
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((id) => RARE.has(id)).slice(0, 8);
  if (!ids.length) return false;
  // The position after the move: the board part is what the replay page looks for (the TV feed may send only that).
  const fen = /^[1-8pnbrqkPNBRQK/]{15,90}( [wb]( [\w -]{1,30})?)?$/.test(b.fen || '') ? b.fen : null;
  const m = loadMoments();
  let g = m.games.find((x) => x.gameId === b.gameId);
  if (!g) {
    g = { gameId: b.gameId, speed: SPEEDS.has(b.speed) ? b.speed : 'unknown', white: str(b.white, 40), black: str(b.black, 40), at: new Date().toISOString(), moments: [] };
    m.games.unshift(g);
    if (m.games.length > MAX_GAMES) dropLeastRare(m.games);
  }
  if (g.moments.length >= MAX_PER_GAME) return true;
  for (const id of ids) {
    if (g.moments.some((x) => x.id === id && x.fen === fen)) continue;   // the same moment sent twice (a draw is announced again)
    g.moments.push({ id, tier: RARE.get(id), fen, where: str(b.where, 80), at: new Date().toISOString() });
  }
  momentsDirty = true;
  return true;
}
// Full: drop the least rare game (the same 1-in-N score as the replay page, from the last rarity snapshot), the oldest
// of equals. Never the game just added (games[0]): it may still get rarer.
let rates = null, ratesAt = 0;
function currentRates() {
  if (!rates || Date.now() - ratesAt > 3600e3) {
    try { rates = ratesFrom(JSON.parse(readFileSync(join(TALLY_DIR, 'rarity.json'), 'utf8'))); } catch { rates = {}; }
    ratesAt = Date.now();
  }
  return rates;
}
function dropLeastRare(games) {
  const r = currentRates();
  let worst = -1, low = Infinity;
  for (let i = games.length - 1; i >= 1; i--) {   // oldest first, so the oldest wins a tie
    const x = oneIn(games[i], r);
    if (x < low) { low = x; worst = i; }
  }
  if (worst > 0) games.splice(worst, 1);
}
function flushMoments() {
  if (!momentsDirty) return;
  momentsDirty = false;
  mkdirSync(TALLY_DIR, { recursive: true });
  writeFileSync(MOMENTS_FILE + '.tmp', JSON.stringify(moments));
  renameSync(MOMENTS_FILE + '.tmp', MOMENTS_FILE);
}
setInterval(flushMoments, 10000);

// ---------- login log (chesseffects.app) ----------
const LICHESS = process.env.LICHESS_HOST || 'https://lichess.org';
const LOGIN_LIMIT = 30;              // logins checked per minute, all callers together
let loginWindow = 0, loginCount = 0;
async function logLogin(req, res) {
  const token = (req.headers.authorization || '').match(/^Bearer ([A-Za-z0-9_-]{10,200})$/)?.[1];
  if (!token) { res.writeHead(400).end(); return; }
  const now = Date.now();
  if (now - loginWindow > 60000) { loginWindow = now; loginCount = 0; }
  if (++loginCount > LOGIN_LIMIT) { res.writeHead(429).end(); return; }
  try {
    const r = await fetch(`${LICHESS}/api/account`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) { res.writeHead(401).end(); return; }
    const name = String((await r.json()).username || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30);
    if (!name) { res.writeHead(401).end(); return; }
    mkdirSync(TALLY_DIR, { recursive: true });
    appendFileSync(join(TALLY_DIR, 'logins.log'), `${new Date().toISOString()}\t${name}\n`);
    res.writeHead(204).end();
  } catch {
    res.writeHead(502).end();
  }
}

http.createServer((req, res) => {
  if ((req.url || '').split('?')[0] === '/status/api/login') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    req.resume();
    logLogin(req, res);
    return;
  }
  if ((req.url || '').split('?')[0] === '/status/api/moments') {
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    const q = new URLSearchParams((req.url || '').split('?')[1] || '');
    const tactic = /^[a-zA-Z]{1,30}$/.test(q.get('tactic') || '') ? q.get('tactic') : null;
    const games = loadMoments().games, r = currentRates();
    // tactic=<square id>: every recorded game with that tactic. all=1: every recorded game. Neither: the listed ones.
    const shown = tactic ? games.filter((g) => g.moments.some((m) => m.id === tactic)) : q.get('all') === '1' ? games : games.filter((g) => worthReplay(g, r));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ total: games.length, games: shown }));
    return;
  }
  const m = (req.url || '').split('?')[0].match(/^\/status\/api\/([^/]+)(\/events|\/tally|\/moment)?$/);
  if (!m || !KEY_RE.test(m[1])) { res.writeHead(404).end(); return; }
  const key = m[1];

  if (m[2] === '/tally') {
    if (req.method === 'GET') {
      const t = tally(key);
      if (!t) { res.writeHead(503).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(t));
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > MAX_BODY) req.destroy(); });
    req.on('end', () => {
      let b;
      try { b = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      if (!b || typeof b !== 'object' || Array.isArray(b)) { res.writeHead(400).end(); return; }
      addTally(key, b);
      res.writeHead(204).end();
    });
    return;
  }

  if (m[2] === '/moment') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    if (key !== streamKey()) { req.resume(); res.writeHead(403).end(); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > MAX_BODY) req.destroy(); });
    req.on('end', () => {
      let b;
      try { b = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      res.writeHead(b && typeof b === 'object' && addMoment(b) ? 204 : 400).end();
    });
    return;
  }

  if (m[2] === '/events' && req.method === 'GET') {
    const c = channel(key, true);
    if (!c) { res.writeHead(503).end(); return; }
    if (c.listeners.size >= MAX_LISTENERS) { res.writeHead(429).end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    send(res, c.status);
    c.listeners.add(res);
    req.on('close', () => c.listeners.delete(res));
    return;
  }

  if (!m[2] && req.method === 'POST') {
    let body = '';
    let tooBig = false;
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > MAX_BODY) { tooBig = true; req.destroy(); } });
    req.on('end', () => {
      if (tooBig) return;
      let status;
      try { status = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      if (!status || typeof status !== 'object' || Array.isArray(status)) { res.writeHead(400).end(); return; }
      const c = channel(key, true);
      if (!c) { res.writeHead(503).end(); return; }
      c.at = Date.now();
      if (JSON.stringify(status) !== JSON.stringify(c.status)) publish(c, status);
      res.writeHead(204).end();
    });
    return;
  }

  res.writeHead(405).end();
}).listen(PORT, HOST, () => console.log(`status relay on ${HOST}:${PORT}`));

// Housekeeping: keep connections alive through proxies, go idle when the site stops reporting, forget old keys.
setInterval(() => {
  const now = Date.now();
  for (const [key, c] of channels) {
    for (const res of c.listeners) res.write(': ping\n\n');
    if (c.status.state !== 'idle' && now - c.at > STALE_MS) publish(c, IDLE);
    if (!c.listeners.size && now - c.at > FORGET_MS) channels.delete(key);
  }
}, 25000);
