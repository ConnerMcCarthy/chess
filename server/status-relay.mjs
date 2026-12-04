// Status relay for the "what I'm doing" OBS overlay.
// The play site POSTs its current activity; the overlay in OBS listens with Server-Sent Events.
// Channels are keyed by a long random secret made on the site. Everything is in memory: nothing is stored.
//
//   POST /status/api/<key>          body: small JSON object (the status)
//   GET  /status/api/<key>/events   text/event-stream; sends the current status, then every change
//
// Run: PORT=3008 node server/status-relay.mjs   (PM2 name: chess-status; nginx proxies /status/api/)

import http from 'node:http';

const PORT = Number(process.env.PORT) || 3008;
const HOST = process.env.HOST || '127.0.0.1';
const KEY_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_BODY = 2048;
const MAX_CHANNELS = 2000;
const MAX_LISTENERS = 10;            // OBS sources per key
const STALE_MS = 5 * 60 * 1000;      // no heartbeat for this long: the site was closed, go idle
const FORGET_MS = 24 * 60 * 60 * 1000;
const IDLE = { state: 'idle' };

const channels = new Map();          // key -> { status, at, listeners: Set<res> }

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
  const m = (req.url || '').split('?')[0].match(/^\/status\/api\/([^/]+)(\/events)?$/);
  if (!m || !KEY_RE.test(m[1])) { res.writeHead(404).end(); return; }
  const key = m[1];

  if (m[2] && req.method === 'GET') {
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
