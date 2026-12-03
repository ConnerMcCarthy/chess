import { Effects } from '../effects.js';
import { Lichess } from './lichess.js';
import { getToken, login, logout, handleRedirect } from './auth.js';
import { GameView } from './game.js';

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Same effects engine as the OBS overlay, drawn over the whole page.
const fx = new Effects($('#fx'), () => ({ x: -9999, y: -9999, size: 1 }), () => game?.orientation || 'white');
fx.bannerOverBoard = true;

let api = null;
let me = null;
let game = null;
let seekAbort = null;
const challenges = new Map();   // id -> challenge (incoming and outgoing)
let notice = '';

// Time controls. Lobby seeks through the API must be rapid or slower (Lichess rule);
// challenges to a friend or the AI can also be blitz.
const SEEKS = [[10, 0], [10, 5], [15, 10], [30, 0], [30, 20]];
const CHALLENGE_TCS = [[3, 0], [3, 2], [5, 0], [5, 3], [10, 0], [10, 5], [15, 10], [30, 0]];
// Lichess's speed rule: estimated game time = initial + 40 × increment. Rapid starts at 8 minutes.
const isRapidPlus = (min, inc) => min * 60 + 40 * inc >= 480;
// King of the Hill is offered only at rapid/classical.
const RAPID_TCS = [[10, 0], [10, 5], [15, 10], [30, 0], [30, 20]];
const VARIANTS = [['standard', 'Standard'], ['kingOfTheHill', 'King of the Hill']];
const tcsFor = (variant) => (variant === 'kingOfTheHill' ? RAPID_TCS : CHALLENGE_TCS);

// ---------- startup ----------
async function start() {
  try {
    await handleRedirect();
  } catch (e) {
    notice = e.message;
  }
  const token = getToken();
  if (!token) return renderLoggedOut();
  api = new Lichess(token);
  try {
    me = await api.account();
  } catch (e) {
    if (e.status === 401) { await logout(); notice = 'Your Lichess login expired. Please log in again.'; return renderLoggedOut(); }
    notice = `Couldn't reach Lichess: ${e.message}`;
    return renderLoggedOut();
  }
  renderHeader();
  watchEvents();
  addEventListener('hashchange', route);
  route();
}

function route() {
  const m = location.hash.match(/^#\/game\/(\w+)/);
  if (m) {
    if (game?.id === m[1] && game.abort) return;
    stopSeek();
    if (!game) game = new GameView(app, { api, me, fx, onExit: goHome, onRematch: rematch });
    game.open(m[1]);
  } else {
    game?.close();
    game = null;
    renderHome();
  }
}
const goHome = () => { location.hash = ''; };

// ---------- event stream: games starting, challenges ----------
async function watchEvents() {
  for (;;) {
    try {
      await api.stream('/api/stream/event', (ev) => {
        if (ev.type === 'gameStart') {
          stopSeek();
          const id = ev.game?.gameId || ev.game?.id;
          for (const [cid, c] of challenges) if (c.id === id || c.outgoing) challenges.delete(cid);
          if (id && game?.id !== id) location.hash = `#/game/${id}`;
        } else if (ev.type === 'challenge') {
          const c = ev.challenge;
          c.outgoing = c.challenger?.id === me.id;
          challenges.set(c.id, c);
          if (!game) renderHome();
        } else if (ev.type === 'challengeCanceled' || ev.type === 'challengeDeclined') {
          const c = challenges.get(ev.challenge?.id);
          challenges.delete(ev.challenge?.id);
          if (ev.type === 'challengeDeclined' && c?.outgoing) notice = `${c.destUser?.name || 'Your opponent'} declined the challenge.`;
          if (!game) renderHome();
        }
      });
    } catch (e) {
      if (e.status === 401) { await logout(); location.reload(); return; }
      console.warn('event stream', e);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// ---------- actions ----------
async function seek(time, increment, rated, variant) {
  stopSeek();
  const ctl = (seekAbort = new AbortController());
  notice = '';
  renderHome();
  try {
    await api.stream('/api/board/seek', () => {}, { method: 'POST', form: { time, increment, rated, variant }, signal: ctl.signal });
  } catch (e) {
    if (e.name !== 'AbortError') notice = `Seek failed: ${e.message}`;
  }
  if (seekAbort === ctl) { seekAbort = null; if (!game) renderHome(); }
}
function stopSeek() { seekAbort?.abort(); seekAbort = null; }

async function rematch(full, myColor) {
  const opp = myColor === 'white' ? full.black : full.white;
  const color = myColor === 'white' ? 'black' : 'white';
  const limit = full.clock.initial / 1000, increment = full.clock.increment / 1000;
  const variant = full.variant?.key === 'kingOfTheHill' ? 'kingOfTheHill' : undefined;
  if (opp.aiLevel) {
    await api.challengeAi({ level: opp.aiLevel, limit, increment, color, variant });
  } else {
    const c = await api.challengeUser(opp.id || opp.name, { limit, increment, rated: full.rated, color, variant });
    const ch = c.challenge || c;
    challenges.set(ch.id, { ...ch, outgoing: true });
    game.error = `Rematch sent to ${opp.name}. The game starts when they accept.`;
  }
}

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const data = Object.fromEntries(new FormData(f));
  const [min, inc] = (data.tc || '5+3').split('+').map(Number);
  const variant = data.variant === 'kingOfTheHill' ? 'kingOfTheHill' : undefined;
  if (variant && !isRapidPlus(min, inc)) { notice = 'King of the Hill is rapid or classical only here.'; return renderHome(); }
  try {
    notice = '';
    if (f.id === 'friend-form') {
      const c = await api.challengeUser(data.user.trim(), { limit: min * 60, increment: inc, rated: data.rated === 'on', color: data.color, variant });
      const ch = c.challenge || c;
      challenges.set(ch.id, { ...ch, outgoing: true });
    } else if (f.id === 'ai-form') {
      await api.challengeAi({ level: data.level, limit: min * 60, increment: inc, color: data.color, variant });
    }
  } catch (err) {
    notice = err.message;
  }
  renderHome();
});

// Picking King of the Hill limits the time controls to rapid/classical.
app.addEventListener('change', (e) => {
  if (e.target.name !== 'variant' || !e.target.form) return;
  const sel = e.target.form.querySelector('select[name=tc]');
  const list = tcsFor(e.target.value);
  const keep = list.some(([m, i]) => `${m}+${i}` === sel.value) ? sel.value : `${list[0][0]}+${list[0][1]}`;
  sel.innerHTML = tcOptions(list, keep);
});

app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-home]');
  if (!b || game) return;
  const act = b.dataset.home;
  try {
    if (act === 'seek') seek(Number(b.dataset.t), Number(b.dataset.i), $('#seek-rated')?.checked, $('#seek-variant')?.value);
    else if (act === 'cancel-seek') { stopSeek(); renderHome(); }
    else if (act === 'accept') { await api.acceptChallenge(b.dataset.id); challenges.delete(b.dataset.id); }
    else if (act === 'decline') { await api.declineChallenge(b.dataset.id); challenges.delete(b.dataset.id); renderHome(); }
    else if (act === 'cancel') { await api.cancelChallenge(b.dataset.id); challenges.delete(b.dataset.id); renderHome(); }
  } catch (err) {
    notice = err.message;
    renderHome();
  }
});

// ---------- views ----------
function renderHeader() {
  $('#user-slot').innerHTML = me
    ? `<span class="me">${me.title ? `<b>${esc(me.title)}</b> ` : ''}${esc(me.username)}</span><button id="logout" class="ghost">Log out</button>`
    : '';
  $('#logout')?.addEventListener('click', async () => { await logout(); location.hash = ''; location.reload(); });
}

function renderLoggedOut() {
  renderHeader();
  app.innerHTML = `
    <section class="hero">
      <h1>Play Lichess with effects</h1>
      <p>Your Lichess games, on a board that reacts: capture bursts, check pulses, checkmate shockwaves. Built to look good on a vertical stream.</p>
      ${notice ? `<p class="error">${esc(notice)}</p>` : ''}
      <button id="login" class="primary big">Log in with Lichess</button>
      <p class="fine">You'll approve access on lichess.org. This site only asks to play games for you, and you can revoke it anytime in your Lichess settings.</p>
    </section>
    <section class="cards">
      <a class="card" href="/overlay/setup/"><span class="tag">Streaming</span><h2>Chess FX overlay</h2><p>Playing on lichess.org instead? Add the same effects on top of your board in OBS.</p></a>
      <a class="card" href="/hill/"><span class="tag">Analysis</span><h2>Hill Lab</h2><p>King of the Hill analysis with Fairy-Stockfish in your browser.</p></a>
    </section>`;
  $('#login').addEventListener('click', login);
}

const tcOptions = (list, def) => list.map(([m, i]) => `<option value="${m}+${i}" ${`${m}+${i}` === def ? 'selected' : ''}>${m}+${i}</option>`).join('');

async function renderHome() {
  if (game) return;
  const incoming = [...challenges.values()].filter((c) => !c.outgoing);
  const outgoing = [...challenges.values()].filter((c) => c.outgoing);
  const tc = (c) => (c.timeControl?.type === 'clock' ? c.timeControl.show : c.timeControl?.type || '') + (c.variant?.key && c.variant.key !== 'standard' ? ` · ${c.variant.name}` : '');

  app.innerHTML = `
    <div class="home">
      ${notice ? `<div class="notice">${esc(notice)}</div>` : ''}
      <section class="panel" id="playing-panel" hidden><h2>Your games in progress</h2><div id="playing"></div></section>

      ${incoming.length ? `<section class="panel highlight"><h2>Challenges for you</h2>${incoming.map((c) => `
        <div class="row"><span><b>${esc(c.challenger?.name)}</b> ${c.challenger?.rating ? `(${c.challenger.rating})` : ''} · ${esc(tc(c))} · ${c.rated ? 'rated' : 'casual'}</span>
        <span><button class="primary" data-home="accept" data-id="${c.id}">Accept</button><button data-home="decline" data-id="${c.id}">Decline</button></span></div>`).join('')}</section>` : ''}

      ${outgoing.length ? `<section class="panel"><h2>Waiting for opponent</h2>${outgoing.map((c) => `
        <div class="row"><span>Challenge to <b>${esc(c.destUser?.name || 'open')}</b> · ${esc(tc(c))}</span><button data-home="cancel" data-id="${c.id}">Cancel</button></div>`).join('')}</section>` : ''}

      <section class="panel">
        <h2>Quick pairing</h2>
        ${seekAbort
          ? `<div class="row"><span class="searching">Searching for an opponent…</span><button data-home="cancel-seek">Cancel</button></div>`
          : `<div class="tc-grid">${SEEKS.map(([t, i]) => `<button data-home="seek" data-t="${t}" data-i="${i}"><b>${t}+${i}</b><small>${t * 60 + 40 * i >= 1500 ? 'Classical' : 'Rapid'}</small></button>`).join('')}</div>
             <div class="form seek-opts"><select id="seek-variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
             <label class="check"><input type="checkbox" id="seek-rated" checked> Rated</label></div>`}
        <p class="fine">Lichess only allows rapid and slower for lobby games played through its API. For blitz, challenge a friend or the AI below. King of the Hill is rapid and classical only.</p>
      </section>

      <section class="panel">
        <h2>Challenge a friend</h2>
        <form id="friend-form" class="form">
          <input name="user" placeholder="Lichess username" required autocomplete="off" spellcheck="false">
          <select name="variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
          <select name="tc">${tcOptions(CHALLENGE_TCS, '5+3')}</select>
          <select name="color"><option value="random">Random side</option><option value="white">White</option><option value="black">Black</option></select>
          <label class="check"><input type="checkbox" name="rated"> Rated</label>
          <button class="primary">Send challenge</button>
        </form>
      </section>

      <section class="panel">
        <h2>Play the computer</h2>
        <form id="ai-form" class="form">
          <select name="level">${[1, 2, 3, 4, 5, 6, 7, 8].map((l) => `<option value="${l}" ${l === 3 ? 'selected' : ''}>Level ${l}</option>`).join('')}</select>
          <select name="variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
          <select name="tc">${tcOptions(CHALLENGE_TCS, '5+3')}</select>
          <select name="color"><option value="random">Random side</option><option value="white">White</option><option value="black">Black</option></select>
          <button class="primary">Play</button>
        </form>
      </section>
    </div>`;

  // Games already in progress (e.g. after a page reload).
  try {
    const { nowPlaying = [] } = await api.playing();
    if (game) return;
    const panel = $('#playing-panel');
    if (panel && nowPlaying.length) {
      panel.hidden = false;
      $('#playing').innerHTML = nowPlaying.map((g) => `
        <div class="row"><span>vs <b>${esc(g.opponent?.username || (g.opponent?.ai ? `AI level ${g.opponent.ai}` : '?'))}</b> · ${esc(g.speed)}${g.variant?.key && g.variant.key !== 'standard' ? ` · ${esc(g.variant.name)}` : ''} · ${g.isMyTurn ? 'your move' : 'their move'}</span>
        <a class="button primary" href="#/game/${esc(g.gameId)}">Open</a></div>`).join('');
    }
  } catch { /* not important */ }
}

start();
