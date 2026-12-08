// Stream control for the Stream setup page (#/stream): start and stop the stream server's Restream stream, and
// set its Restream key. Runs on the web server and drives the stream server over SSH (deploy/stream-server/).
// Only the stream owner may use it: each request carries the site's Lichess login (Authorization: Bearer <Lichess
// token>, the token the site got from "Log in with Lichess"). This service asks Lichess whose token it is
// (GET /api/account) and allows it only if that account is in "owners". The token is only used for that check,
// never stored (an hour's cache keyed by its hash) or logged.
//
//   GET  /stream/api/status   { server: 'online'|'offline', service, keySet, mode, since, state }
//                             state: 'live' | 'testing' | 'starting' | 'off' | 'failed' | 'offline'
//   POST /stream/api/start    start streaming (needs a key)
//   POST /stream/api/stop     stop streaming
//   POST /stream/api/key      body { key }: save the Restream key (restarts the stream if it's running)
//   GET  /stream/api/tally-key  the stream page's tactic-count key (tallyKey in the settings), only to the stream server
//   POST /stream/api/bingo-new  body { id }: New card on the owner's Stream setup page, for the stream server's card
//   GET  /stream/api/bingo      { id }: the latest New card id (no login: the stream page asks every 20 seconds)
//   GET  /stream/api/requests   { engineUntil, channel, channelUntil }: viewer requests from the chat bot (engine bar,
//                               TV channel for 5 minutes), from server/data/stream-requests.json (no login: nothing secret)
//
// The key goes to the stream server on SSH's stdin, never on a command line, and is never logged or sent back.
//
// Settings (server/data/stream-control.json, git-ignored; created on first run):
//   { "owners": ["<lichess username>", ...], "host": "<stream server IP>" }
// The stream server's public IP changes when the instance is stopped and started (unless it has an Elastic IP):
// update "host" then, and restart (pm2 restart chess-stream-control).
//
// Run: pm2 start server/stream-control.mjs --name chess-stream-control && pm2 save   (nginx proxies /stream/api/)

import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const KEY_RE = /^[A-Za-z0-9_-]{8,200}$/;

// Is this Lichess account one of the owners? Lichess ids are the lowercased usernames.
export function isOwner(account, owners) {
  const id = typeof account?.id === 'string' ? account.id.toLowerCase() : '';
  return !!id && owners.some((o) => String(o).toLowerCase() === id);
}

// Failed-login limit: at most `max` failures per IP in `windowMs`; then locked until the window passes.
export function makeLimiter(max = 10, windowMs = 15 * 60 * 1000, now = () => Date.now()) {
  const fails = new Map();   // ip -> [timestamps]
  const recent = (ip) => (fails.get(ip) || []).filter((t) => now() - t < windowMs);
  return {
    locked: (ip) => recent(ip).length >= max,
    fail: (ip) => { const r = recent(ip); r.push(now()); fails.set(ip, r); if (fails.size > 5000) fails.clear(); },
  };
}

// What the page shows, from the stream server's answers.
export function streamState({ server, service, keySet, mode }) {
  if (server !== 'online') return 'offline';
  if (service === 'active') return keySet && mode !== 'test' ? 'live' : 'testing';
  if (service === 'activating' || service === 'reloading') return 'starting';
  if (service === 'failed') return 'failed';
  return 'off';
}

function loadSettings(file) {
  let s = {};
  try { s = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(s.owners)) {
    s = { owners: ['majormute'], host: s.host || '54.173.17.52' };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  }
  return s;
}

function start() {
  const here = dirname(fileURLToPath(import.meta.url));
  const settings = loadSettings(process.env.STREAM_CONTROL_FILE || join(here, 'data', 'stream-control.json'));
  const PORT = Number(process.env.PORT) || 3009;
  const HOST = process.env.HOST || '127.0.0.1';
  const sshKey = process.env.STREAM_SSH_KEY || join(homedir(), '.ssh', 'chess_stream');
  const limiter = makeLimiter();
  const LICHESS = process.env.LICHESS_HOST || 'https://lichess.org';   // tests only: a mock Lichess
  // The latest New card id (kept across restarts, so a restart doesn't look like a new card).
  const bingoFile = join(dirname(process.env.STREAM_CONTROL_FILE || join(here, 'data', 'stream-control.json')), 'stream-bingo.json');
  const requestsFile = join(dirname(bingoFile), 'stream-requests.json');
  let bingoCard = null;
  try { bingoCard = JSON.parse(readFileSync(bingoFile, 'utf8')).id || null; } catch {}

  // token hash -> { owner: bool, at }. Owners are re-checked hourly, others after a minute.
  const logins = new Map();
  async function ownerLogin(token) {
    if (!token || token.length > 200) return false;
    const h = createHash('sha256').update(token).digest('hex');
    const c = logins.get(h);
    if (c && Date.now() - c.at < (c.owner ? 3600e3 : 60e3)) return c.owner;
    let owner = false;
    try {
      const r = await fetch(`${LICHESS}/api/account`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
      if (r.ok) owner = isOwner(await r.json(), settings.owners);
      else if (r.status !== 401) throw new Error(`Lichess said ${r.status}`);
    } catch (e) {
      console.error(`[stream-control] login check failed: ${e.message}`);
      return null;                        // couldn't ask Lichess: don't cache, don't count as a wrong login
    }
    if (logins.size > 1000) logins.clear();
    logins.set(h, { owner, at: Date.now() });
    return owner;
  }

  // One SSH command at a time (a shared connection keeps them quick). Resolves { code, out }.
  let queue = Promise.resolve();
  function ssh(command, input = '') {
    const run = () => new Promise((resolve) => {
      const p = spawn('ssh', ['-i', sshKey, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6',
        '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ControlMaster=auto', '-o', 'ControlPersist=120',
        '-o', `ControlPath=${join(homedir(), '.ssh', 'cm-stream-%C')}`, `ubuntu@${settings.host}`, command],
      { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => p.kill('SIGKILL'), 25000);
      p.stdout.on('data', (d) => { out += d; });
      p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
      p.on('error', () => { clearTimeout(timer); resolve({ code: -1, out: '' }); });
      p.stdin.end(input);
    });
    const job = queue.then(run, run);
    queue = job;
    return job;
  }

  let cached = null, cachedAt = 0;
  async function status(fresh = false) {
    if (!fresh && cached && Date.now() - cachedAt < 3000) return cached;
    const r = await ssh('systemctl is-active chess-stream; sudo test -s /etc/chess-stream/key && echo key || echo nokey; ' +
      "sudo sed -n 's/^MODE=//p' /etc/chess-stream/env | tail -1; systemctl show -p ActiveEnterTimestamp --value chess-stream");
    const [service = '', key = '', mode = '', since = ''] = r.out.split('\n').map((s) => s.trim());
    const s = r.code === 255 || r.code === -1 || !service
      ? { server: 'offline', service: null, keySet: null, mode: null, since: null }
      : { server: 'online', service, keySet: key === 'key', mode: mode || 'live', since: service === 'active' ? since || null : null };
    s.state = streamState(s);
    cached = s; cachedAt = Date.now();
    return s;
  }

  const send = (res, code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  function readBody(req) {
    return new Promise((resolve) => {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 1024) req.destroy(); });
      req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve(null); } });
      req.on('error', () => resolve(null));
    });
  }

  http.createServer(async (req, res) => {
    // nginx sets X-Real-IP; only trust it from a local connection.
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const ip = (local && req.headers['x-real-ip']) || req.socket.remoteAddress;
    const path = req.url.split('?')[0].replace(/\/+$/, '');
    if (!path.startsWith('/stream/api/')) return send(res, 404, { error: 'not found' });

    // The stream server's own browser (not logged in) asks for its tactic-count key; only its address gets it.
    if (req.method === 'GET' && path === '/stream/api/tally-key') {
      return ip === settings.host && settings.tallyKey ? send(res, 200, { key: settings.tallyKey }) : send(res, 404, { error: 'not found' });
    }
    // The latest New card id for the stream page (just a random id: nothing secret).
    if (req.method === 'GET' && path === '/stream/api/bingo') return send(res, 200, { id: bingoCard });
    if (req.method === 'GET' && path === '/stream/api/requests') {
      let r = {};
      try { r = JSON.parse(readFileSync(requestsFile, 'utf8')); } catch {}
      const n = (v) => (Number.isFinite(v) ? v : 0);
      return send(res, 200, { engineUntil: n(r.engineUntil), channel: typeof r.channel === 'string' ? r.channel : null, channelUntil: n(r.channelUntil) });
    }
    if (limiter.locked(ip)) return send(res, 429, { error: 'Too many tries. Try again in 15 minutes.' });
    const owner = await ownerLogin((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (owner === null) return send(res, 503, { error: "Couldn't check your Lichess login. Try again in a minute." });
    if (!owner) {
      limiter.fail(ip);
      return send(res, 403, { error: 'Only the stream owner can control the stream. Log in with Lichess.' });
    }

    try {
      if (req.method === 'GET' && path === '/stream/api/status') return send(res, 200, await status());

      if (req.method === 'POST' && path === '/stream/api/start') {
        const s = await status(true);
        if (s.server !== 'online') return send(res, 503, { error: 'The stream server is off. Start the instance in EC2 first.', ...s });
        if (!s.keySet) return send(res, 409, { error: 'Add your Restream key first.', ...s });
        const r = await ssh('sudo systemctl start chess-stream');
        console.log(`[stream-control] start from ${ip}: ${r.code === 0 ? 'ok' : `failed (${r.code})`}`);
        return send(res, r.code === 0 ? 200 : 502, await status(true));
      }

      if (req.method === 'POST' && path === '/stream/api/stop') {
        // ffmpeg exits with an error code when told to stop, which marks the service failed: clear that, it was asked to.
        const r = await ssh('sudo systemctl stop chess-stream; sudo systemctl reset-failed chess-stream 2>/dev/null; true');
        console.log(`[stream-control] stop from ${ip}: ${r.code === 0 ? 'ok' : `failed (${r.code})`}`);
        if (r.code === 255 || r.code === -1) return send(res, 503, { error: 'The stream server is off.', ...(await status(true)) });
        return send(res, r.code === 0 ? 200 : 502, await status(true));
      }

      if (req.method === 'POST' && path === '/stream/api/bingo-new') {
        const body = await readBody(req);
        if (!/^[a-z0-9]{4,16}$/.test(body?.id || '')) return send(res, 400, { error: 'bad id' });
        bingoCard = body.id;
        writeFileSync(bingoFile, JSON.stringify({ id: bingoCard }) + '\n');
        console.log(`[stream-control] new bingo card from ${ip}`);
        return send(res, 200, { id: bingoCard });
      }

      if (req.method === 'POST' && path === '/stream/api/key') {
        const body = await readBody(req);
        const key = typeof body?.key === 'string' ? body.key.trim() : '';
        if (!KEY_RE.test(key)) return send(res, 400, { error: "That doesn't look like a stream key (letters, numbers, _ and - only)." });
        // Restart only if it was running, so a new key takes effect; tee keeps the file's owner and mode (600).
        const r = await ssh('sudo tee /etc/chess-stream/key >/dev/null && { ! systemctl is-active -q chess-stream || sudo systemctl restart chess-stream; }', key + '\n');
        console.log(`[stream-control] key updated from ${ip}: ${r.code === 0 ? 'ok' : `failed (${r.code})`}`);
        if (r.code === 255 || r.code === -1) return send(res, 503, { error: 'The stream server is off. Start the instance in EC2 first.' });
        return send(res, r.code === 0 ? 200 : 502, await status(true));
      }

      return send(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(`[stream-control] ${e.message}`);
      return send(res, 500, { error: 'Something went wrong' });
    }
  }).listen(PORT, HOST, () => console.log(`[stream-control] listening on ${HOST}:${PORT}, stream server ${settings.host}`));
}

// Start when run (directly, or by PM2, which runs it from its own wrapper), not when imported by the tests.
const self = fileURLToPath(import.meta.url);
if (process.env.pm_exec_path === self || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) start();
