// Tactic Bingo overlay (OBS browser source). Follows the game you're playing or watching on the site (through the
// status relay, like the status overlay) or a Lichess TV channel, streams it from Lichess, and spots tactics with
// the same detector as the board effects. The card is kept in localStorage, so reloading OBS keeps today's marks.
import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen } from './events.js';
import { SQUARE_BY_ID, LINES, CARD_SIZE, squaresFor, lineState, dealCard } from './bingo-core.js';

const LICHESS = 'https://lichess.org';
const params0 = new URLSearchParams(location.hash.slice(1));
const embed = __PUBLIC__ || params0.get('embed') === '1';   // public site: only ever inside its own sidebar   // inside the play site's sidebar: fed by the site, its own card
const STORE = embed ? 'chess-bingo-site-v1' : 'chess-bingo-v1';
// big=1 (the Stream setup page): bigger square names for a stream, without the move and player under them.
if (params0.get('big') === '1') document.body.classList.add('big');
const DAY_MS = 24 * 60 * 60 * 1000;     // 24 hours after today's count started: a new day, a new card, count from 0

const params = new URLSearchParams(location.search);
for (const [k, v] of new URLSearchParams(location.hash.slice(1))) params.set(k, v);
const demo = params.get('demo') === '1';

const $ = (s) => document.querySelector(s);
const grid = $('#grid'), card = $('#card'), bigEl = $('#big span'), live = $('#live');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- the card ----------
function newState(resetId = null, total = 0, since = Date.now()) { return { resetId, order: dealCard(), hits: {}, lines: [], at: Date.now(), total, since }; }
function loadState() {
  if (demo) return newState();
  try {
    const s = JSON.parse(localStorage.getItem(STORE));
    if (s?.order?.length === CARD_SIZE && s.order.every((id) => SQUARE_BY_ID[id])) {
      s.since ||= Date.now();   // a card saved before the 24-hour day: its day starts now
      if (Date.now() - s.since < DAY_MS) return s;
    }
  } catch { /* fall through */ }
  return newState();
}
let state = loadState();
const save = () => { if (!demo) localStorage.setItem(STORE, JSON.stringify(state)); };
save();
// Every BINGO ever on this page, kept apart from the card: it survives the 24-hour day and New card. Starts from
// today's count the first time.
const ALL_TIME = `${STORE}-all-time`;
let allTime = Math.max((!demo && Number(localStorage.getItem(ALL_TIME))) || 0, state.total || 0);
const saveAllTime = () => { if (!demo) localStorage.setItem(ALL_TIME, String(allTime)); };
saveAllTime();

// White pieces only: black ones are hard to see on the dark card.
const icon = (sq) => (Array.isArray(sq.icon) ? sq.icon.map((p) => `<img src="/assets/pieces/cburnett/w${p.slice(1)}.svg" alt="">`).join('') : esc(sq.icon));
function renderCard() {
  grid.innerHTML = state.order.map((id, i) => {
    const sq = SQUARE_BY_ID[id], h = state.hits[id];
    return `<div class="cell${h ? ' hit' : ''}${sq.tier === 'legendary' || sq.tier === 'rare' ? ` ${sq.tier}` : ''}" data-i="${i}" data-id="${id}">
      <div class="ico">${icon(sq)}</div><div class="name">${esc(sq.name).replace(/\n/g, '<br>')}</div>
      <div class="where">${h ? esc(h.where) : ''}</div><div class="count${h?.n > 1 ? ' show' : ''}">×${h?.n || 0}</div></div>`;
  }).join('');
  renderFooter();
}
// The footer: today's BINGO count (it starts over every 24 hours and with New card), and every BINGO ever.
function renderFooter() {
  const today = state.total || 0;
  $('#bingos').innerHTML = `<span class="today">${today} BINGO${today === 1 ? '' : 'S'} TODAY</span> · ${allTime} TOTAL`;
}
const cellEl = (id) => grid.querySelector(`.cell[data-id="${id}"]`);

// ---------- marking ----------
// While a BINGO! plays, the next card isn't dealt yet: moves in that time don't count, so the fresh card starts
// clean (only moves after it appears mark it).
let dealing = false;
function mark(ids, where) {
  if (dealing) return;
  ids = ids.filter((id) => state.order.includes(id));   // squares not on this card don't count
  const toGoBefore = lineState((i) => !!state.hits[state.order[i]]).toGo;
  const fresh = [];
  for (const id of ids) {
    const h = state.hits[id];
    if (h) { h.n++; } else { state.hits[id] = { n: 1, where, at: Date.now() }; fresh.push(id); }
  }
  if (!ids.length) return;
  state.at = Date.now();
  const before = new Set(state.lines);
  const { done, toGo } = lineState((i) => !!state.hits[state.order[i]]);
  const newLines = done.filter((l) => !before.has(l));
  state.lines = done;
  if (newLines.length) { state.total = (state.total || 0) + newLines.length; allTime += newLines.length; saveAllTime(); dealing = true; }
  // Tell the stream page about BINGOs and near misses (it counts them, and the chat bot comments on them).
  if (newLines.length) tellSite(state.order.every((id) => state.hits[id]) ? 'blackout' : newLines.length > 1 ? 'multi' : 'line');
  else if (toGo === 1 && toGoBefore > 1) tellSite('near', missingForBingo());
  save();
  for (const id of ids) {
    const el = cellEl(id), h = state.hits[id];
    el.classList.add('hit');
    el.querySelector('.where').textContent = h.where;
    const c = el.querySelector('.count'); c.textContent = `×${h.n}`; c.classList.toggle('show', h.n > 1);
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    if (fresh.includes(id)) confettiAt(el, 50);   // the square lights up; no pop-up with the name
  }
  renderFooter();
  // The legendary square, hit for the first time: its own pop-up first (a BINGO! from the same move waits for it).
  const legend = fresh.find((id) => SQUARE_BY_ID[id].tier === 'legendary');
  if (legend) showLegendary(legend);
  const wait = legend ? 2700 : 700;
  if (newLines.length) {
    setTimeout(() => celebrate(newLines), wait);
    setTimeout(dealNewCard, wait + 3600);   // after the BINGO! animation: a fresh card
  }
}
const legendEl = $('#legend');
function showLegendary(id) {
  legendEl.querySelector('.n').textContent = SQUARE_BY_ID[id].name.replace(/\u00ad/g, '');
  legendEl.classList.remove('go'); void legendEl.offsetWidth; legendEl.classList.add('go');
  card.classList.remove('legendflash'); void card.offsetWidth; card.classList.add('legendflash');
  const el = cellEl(id);
  confettiAt(el, 40);
  for (let k = 0; k < 2; k++) setTimeout(() => confetti(300 + Math.random() * 120, 330 + Math.random() * 60, 45, LEGEND_COLORS), 150 + k * 300);
}
// Only inside the play site's own page (the stream's Stream setup page listens); never from the demo or OBS.
function tellSite(kind, need = []) {
  if (embed && parent !== window) parent.postMessage({ type: 'bingo-event', kind, need }, location.origin);
}
// The squares that would each finish a line (lines with exactly one square left).
function missingForBingo() {
  const hit = (i) => !!state.hits[state.order[i]];
  return [...new Set(LINES.map((line) => line.filter((c) => !hit(c))).filter((left) => left.length === 1).map(([c]) => state.order[c]))];
}
function celebrate(lineIdxs) {
  const blackout = state.order.every((id) => state.hits[id]);
  const cells = [...new Set(lineIdxs.flatMap((l) => LINES[l]))];
  cells.forEach((i, k) => setTimeout(() => {
    const el = grid.querySelector(`.cell[data-i="${i}"]`);
    el.classList.remove('line'); void el.offsetWidth; el.classList.add('line');
    confettiAt(el, 24);
  }, k * 110));
  bigEl.textContent = blackout ? 'BLACKOUT!' : lineIdxs.length > 1 ? `BINGO ×${lineIdxs.length}!` : 'BINGO!';
  bigEl.style.fontSize = blackout ? '96px' : '';
  bigEl.classList.remove('go'); void bigEl.offsetWidth; bigEl.classList.add('go');
  card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
  for (let k = 0; k < 4; k++) setTimeout(() => confetti(300 + Math.random() * 120, 360 + Math.random() * 80, 120), k * 250);
}
function resetCard(resetId) {
  state = newState(resetId);
  save();
  renderCard();
}
// After a BINGO: the old squares flip away and a fresh shuffled card flips in. Today's bingo count carries over
// (newDay: a fresh count too).
function dealNewCard(newDay = false) {
  grid.classList.add('out');
  setTimeout(() => {
    state = newDay ? newState(state.resetId) : newState(state.resetId, state.total, state.since);
    save();
    renderCard();
    grid.classList.remove('out'); grid.classList.add('in');
    setTimeout(() => {
      grid.classList.remove('in');
      dealing = false;
    }, 900);
  }, 550);
}
// A new day: 24 hours after today's count started, a fresh card and the count back to 0. Checked every minute,
// because the stream's page can stay open for days.
setInterval(() => {
  if (demo || dealing || Date.now() - (state.since || 0) < DAY_MS) return;
  dealing = true;
  dealNewCard(true);
}, 60 * 1000);

// ---------- confetti (stage coordinates: 600 x 680, canvas has 60px of room on every side) ----------
const cv = $('#fx'), g = cv.getContext('2d');
const RES = 2;
cv.width = 720 * RES; cv.height = 800 * RES;
const parts = [];
const COLORS = ['#ffd36b', '#ff9f6b', '#9b7bff', '#5ee7ff', '#ff5c78', '#ffffff'];
const LEGEND_COLORS = ['#b48cff', '#ffe08a', '#ffffff', '#9b7bff', '#ffd36b'];
function confetti(x, y, n, colors = COLORS) {
  if (document.hidden) return;   // a hidden tab draws nothing: it would all burst at once on return
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 180 + Math.random() * 520;
    parts.push({ x: x + 60, y: y + 60, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 260, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 16,
      w: 6 + Math.random() * 8, h: 4 + Math.random() * 5, c: colors[i % colors.length], life: 1.6 + Math.random() * 1.2, age: 0 });
  }
}
function confettiAt(el, n) {
  const s = $('#stage').getBoundingClientRect(), r = el.getBoundingClientRect(), k = s.width / 600;
  confetti((r.left + r.width / 2 - s.left) / k, (r.top + r.height / 2 - s.top) / k, n);
}
// Back from a hidden tab: drop the animations that were waiting to start (the squares stay marked).
document.addEventListener('visibilitychange', () => {
  parts.length = 0;
  for (const c of ['pop', 'line', 'go', 'flash', 'legendflash']) document.querySelectorAll(`.${c}`).forEach((el) => el.classList.remove(c));
});
let last = performance.now();
const MAX_FPS = /embed=1/.test(location.hash) ? 30 : 0;   // in the stream page: ffmpeg captures 30
let clean = false;
(function loop(now) {
  requestAnimationFrame(loop);
  if (MAX_FPS && now - last < 1000 / MAX_FPS - 4) return;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!parts.length && clean) return;   // idle and already clear: don't redraw the screen for nothing
  clean = !parts.length;
  g.setTransform(RES, 0, 0, RES, 0, 0);
  g.clearRect(0, 0, 720, 800);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.age += dt;
    if (p.age > p.life) { parts.splice(i, 1); continue; }
    p.vx *= 1 - dt * 1.5; p.vy = p.vy * (1 - dt * 1.5) + 900 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
    g.globalAlpha = Math.min(1, (p.life - p.age) / 0.5);
    g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 1.7)) + 1);
    g.restore();
  }
})(last);

// ---------- fit the card to the source ----------
function fit() {
  const k = Math.min(innerWidth / 600, innerHeight / 680);
  $('#stage').style.transform = `scale(${k}) translate(-300px, -340px)`;
}
addEventListener('resize', fit);
fit();
renderCard();

// ---------- following a game ----------
async function ndjson(url, signal, onMsg) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (line) try { onMsg(JSON.parse(line)); } catch (e) { console.warn('bad line', e); }
    }
  }
}

function setLive(on, text) { live.classList.toggle('on', on); live.querySelector('span').textContent = text; }


let following = null, followAbort = null;
// Stream one game's moves from Lichess and mark the card. Only moves seen live count (joining mid-game or
// reloading doesn't replay old ones), and a game's result only counts if we saw it being played.
function follow(id) {
  if (!id || id === following) return;
  following = id;
  followAbort?.abort();
  const ctl = (followAbort = new AbortController());
  let fen = null, ply = 0, names = { w: '', b: '' }, moves = 0, ended = false, speed = 'unknown';
  setLive(true, 'Live');
  ndjson(`${LICHESS}/api/stream/game/${encodeURIComponent(id)}`, ctl.signal, (m) => {
    if (m.players) {
      for (const [c, k] of [['white', 'w'], ['black', 'b']]) {
        const p = m.players[c] || {};
        names[k] = p.user?.name || (p.aiLevel ? `AI level ${p.aiLevel}` : '');
      }
    }
    if (typeof m.turns === 'number') ply = m.turns;
    if (m.speed) speed = m.speed;
    const st = typeof m.status === 'string' ? m.status : m.status?.name;
    if (m.fen && m.lm && fen && m.fen !== fen) {
      const mover = boardFromFen(fen)[m.lm.slice(0, 2)];
      const color = mover && mover === mover.toUpperCase() ? 'w' : 'b';
      let san = m.lm;
      try { san = new Chess(fen.split(' ').length > 2 ? fen : `${fen.split(' ')[0]} ${color} - - 0 1`).move({ from: m.lm.slice(0, 2), to: m.lm.slice(2, 4), promotion: m.lm[4] }).san; } catch { /* keep uci */ }
      const no = Math.floor(ply / 2) + 1;
      const where = `${no}${color === 'w' ? '.' : '…'} ${san}${names[color] ? ` · ${names[color]}` : ''}`;
      try {
        const ids = squaresFor(analyzeMove(fen, m.fen, m.lm, Chess));
        mark(ids, where);
      } catch (e) { console.warn(e); }
      ply++; moves++;
    }
    if (m.fen) fen = m.fen;
    if (st && !['created', 'started'].includes(st) && !ended) {
      ended = true;
      if (st === 'outoftime' && moves > 0) {
        const loser = m.winner === 'white' ? 'b' : m.winner === 'black' ? 'w' : null;
        mark(['timeout'], loser && names[loser] ? `${names[loser]} flagged` : 'Flag fell');
      }
      setLive(false, 'Game over');
    }
  }).catch((e) => { if (e.name !== 'AbortError') console.warn('game stream', e); })
    .finally(() => {
      if (followAbort === ctl) { following = null; if (!ended) setLive(false, 'Waiting'); }
    });
}

// TV channel: Lichess's feed says which game is featured; follow that game's own stream for the moves and result.
async function followTv(channel) {
  for (;;) {
    try {
      await ndjson(`${LICHESS}/api/tv/${encodeURIComponent(channel)}/feed`, undefined, (m) => { if (m.t === 'featured') follow(m.d.id); });
    } catch (e) { console.warn('tv feed', e); }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const msg = $('#msg');
if (demo) {
  setLive(true, 'Demo');
  const names = ['Magnus', 'Hikaru', 'Alireza', 'Fabi'];
  let n = 0;
  setInterval(() => {
    const left = state.order.filter((id) => !state.hits[id]);
    const pick = left.length && Math.random() < 0.85 ? left[Math.floor(Math.random() * left.length)] : state.order[Math.floor(Math.random() * 16)];
    n++;
    mark([pick], `${10 + n}. Nd5 · ${names[n % names.length]}`);
  }, 2600);
} else if (embed) {
  // The play site posts each live move's events; New card (Stream menu) changes chess-bingo-id in localStorage.
  document.body.classList.add('embed');
  setLive(false, 'On');
  const siteCard = () => localStorage.getItem('chess-bingo-id');
  const checkReset = () => { const id = siteCard(); if (id && id !== state.resetId) { if (state.resetId) resetCard(id); else { state.resetId = id; save(); } } };
  checkReset();
  addEventListener('storage', (e) => { if (e.key === 'chess-bingo-id') checkReset(); });
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'bingo') return;
    if (typeof e.data.reset === 'string' && e.data.reset !== state.resetId) resetCard(e.data.reset);   // New card, from the stream page
    if (e.data.live != null) setLive(!!e.data.live, e.data.live ? 'Live' : 'Waiting');
    if (Array.isArray(e.data.events)) mark(squaresFor(e.data.events), String(e.data.where || ''));
  });
} else if (params.get('tv')) {
  followTv(params.get('tv'));
} else if (params.get('game')) {
  follow(params.get('game'));
} else if (params.get('key')) {
  const es = new EventSource(`/status/api/${encodeURIComponent(params.get('key'))}/events`);
  es.onmessage = (e) => {
    let s; try { s = JSON.parse(e.data); } catch { return; }
    if (s.bingo && s.bingo !== state.resetId) {
      // "New card" on the site. The first time we hear of a reset id, just remember it (don't wipe today's card).
      if (state.resetId) resetCard(s.bingo); else { state.resetId = s.bingo; save(); }
    }
    if ((s.state === 'playing' || s.state === 'watching') && s.game) follow(s.game);
  };
} else {
  msg.hidden = false;
  msg.textContent = 'No key: copy the Tactic Bingo link from the site’s “📡 Stream” menu.';
}
