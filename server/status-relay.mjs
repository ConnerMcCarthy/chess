// Status relay for the "what I'm doing" OBS overlay.
// The play site POSTs its current activity; the overlay in OBS listens with Server-Sent Events.
// Channels are keyed by a long random secret made on the site. Everything is in memory: nothing is stored.
//
//   POST /status/api/<key>          body: small JSON object (the status)
//   GET  /status/api/<key>/events   text/event-stream; sends the current status, then every change
//   POST /status/api/<key>/tally    Tactic Bingo counts to add: { speed, add: { fork: 2, ... }, games, moves }
//   GET  /status/api/<key>/tally    the running totals, per game speed
//
// Statuses live in memory only. Tactic counts (numbers only: tactic ids, games, moves, per speed) are kept in
// TALLY_DIR (default server/data/) so they survive restarts, for tuning how rare each bingo square is.
//
// Run: PORT=3008 node server/status-relay.mjs   (PM2 name: chess-status; nginx proxies /status/api/)

import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { flushTallies(); } finally { process.exit(0); } });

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

http.createServer((req, res) => {
  const m = (req.url || '').split('?')[0].match(/^\/status\/api\/([^/]+)(\/events|\/tally)?$/);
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
