import { Effects, setPieceSet } from '../effects.js';
import { Lichess } from './lichess.js';
import { getToken, login, logout, handleRedirect } from './auth.js';
import { GameView } from './game.js';
import { WatchView, TV_NAMES } from './watch.js';
import { AnalysisView } from './analysis.js';
import { TestApi, TEST_GAMES } from './testgame.js';
import { HOST } from './lichess.js';
import { sound, saveSound, withMoveSounds, preview, SOUND_SETS, startSound } from './sound.js';
import { statusKey, enableStatus, disableStatus, overlayUrl, reportStatus, tcText, variantText } from './status.js';
import { SQUARES, NOT_MOVES, squaresFor, tacticKeys } from '../bingo-core.js';
import { makeRecorder } from '../tally.js';
import { renderReplays } from './replays.js';
import { EvalBar } from './evalbar.js';
import { PIECE_SETS, BOARDS, pieceSet, boardTheme, pieceUrl, setLook, applyLook } from './look.js';

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Same effects engine as the OBS overlay, drawn over the whole page.
// Effects follow whichever board is on screen (game, watched game or analysis), including when it's flipped.
const fx = new Effects($('#fx'), () => ({ x: -9999, y: -9999, size: 1 }), () => (game || watch || analysis)?.orientation || 'white');
fx.bannerOverBoard = true;
withMoveSounds(fx);   // piece move sounds (effects themselves stay silent for now)

// Sound menu in the header: pick a set, volume, preview.
// ---------- board look (pieces and colours) ----------
const lookBtn = $('#look-toggle'), lookPanel = $('#look-panel');
function renderLook() {
  lookPanel.innerHTML = `
    <b>Pieces</b>
    <div class="look-grid" data-keep-set>${PIECE_SETS.map((p) => `<button data-look-pieces="${p.id}" class="${p.id === pieceSet() ? 'on' : ''}"><span class="pair"><img src="${pieceUrl('w', 'n', p.id)}" alt=""><img src="${pieceUrl('b', 'q', p.id)}" alt=""></span>${esc(p.name)}</button>`).join('')}</div>
    <b>Board</b>
    <div class="look-grid">${BOARDS.map((b) => `<button data-look-board="${b.id}" class="${b.id === boardTheme() ? 'on' : ''}"><span class="swatch" style="--l:${b.light};--d:${b.dark}"></span>${esc(b.name)}</button>`).join('')}</div>`;
}
const openLook = (open) => { if (open) renderLook(); lookPanel.hidden = !open; lookBtn.setAttribute('aria-expanded', String(open)); };
lookBtn.addEventListener('click', () => openLook(lookPanel.hidden));
lookPanel.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.lookPieces) setLook({ pieces: b.dataset.lookPieces });
  if (b.dataset.lookBoard) setLook({ board: b.dataset.lookBoard });
  renderLook();
});
// composedPath: the clicked button may already be gone (the panel redraws on each pick), its path isn't.
document.addEventListener('click', (e) => { if (!e.composedPath().some((el) => el.classList?.contains('look-menu'))) openLook(false); });
addEventListener('chess-look', () => setPieceSet(pieceSet()));
setPieceSet(pieceSet());
applyLook();

const soundBtn = $('#sound-toggle'), soundPanel = $('#sound-panel');
const soundSet = $('#sound-set'), soundVol = $('#sound-vol');
soundSet.innerHTML = SOUND_SETS.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
const showSound = () => {
  soundBtn.innerHTML = `${sound.set === 'off' ? '🔇' : '🔊'}<span class="lbl"> Sound</span>`;
  soundSet.value = sound.set;
  soundVol.value = Math.round(sound.volume * 100);
  soundVol.disabled = sound.set === 'off';
};
showSound();
const openSound = (open) => { soundPanel.hidden = !open; soundBtn.setAttribute('aria-expanded', String(open)); };
soundBtn.addEventListener('click', () => openSound(soundPanel.hidden));
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.sound-menu:not(.stream-menu):not(.look-menu)')) openSound(false);
  if (!e.target.closest('.stream-menu')) openStream(false);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { openSound(false); openStream(false); openLook(false); } });
soundSet.addEventListener('change', () => { sound.set = soundSet.value; saveSound(); showSound(); preview('move'); });
soundVol.addEventListener('input', () => { sound.volume = soundVol.value / 100; saveSound(); });
soundVol.addEventListener('change', () => preview('move'));
soundPanel.addEventListener('click', (e) => { const b = e.target.closest('[data-preview]'); if (b) preview(b.dataset.preview); });

// ---------- status overlay ("what I'm doing") ----------
const streamBtn = $('#stream-toggle'), streamPanel = $('#stream-panel');
// The Stream settings (status overlay, bingo link, New card, tactic counts) are only for the channel's own Lichess
// account. They live on the Stream control page (#/live), under the Go live controls; the header button is gone.
const STREAMER = 'majormute';
const canStream = () => !__PUBLIC__ && me?.id === STREAMER;   // the public site has no Stream features at all
function showStreamMenu() {
  streamBtn.closest('.stream-menu').hidden = true;
  if (!canStream()) streamPanel.hidden = true;
}
const streamOpts = JSON.parse(localStorage.getItem('chess-status-opts') || '{}');
function streamUrl() {
  const extra = [streamOpts.align && streamOpts.align !== 'center' ? `align=${streamOpts.align}` : '', streamOpts.vs ? 'vs=1' : ''].filter(Boolean);
  return overlayUrl() + (extra.length ? '&' + extra.join('&') : '');
}
// Every tactic the bingo overlay has seen, from the status relay: for tuning which squares are common or rare.
async function loadTally() {
  const box = $('#tally-box');
  if (!box) return;
  try {
    const t = await (await fetch(`/status/api/${encodeURIComponent(statusKey())}/tally`)).json();
    const speeds = Object.entries(t.speeds || {});
    const games = speeds.reduce((n, [, s]) => n + s.games, 0), moves = speeds.reduce((n, [, s]) => n + s.moves, 0);
    if (!games && !moves) { box.textContent = 'Nothing yet: counted from the games you play or watch here while the Stream link is on.'; return; }
    const total = (id) => speeds.reduce((n, [, s]) => n + (s.tactics[id] || 0), 0);
    const rows = [...SQUARES].sort((a, b) => total(b.id) - total(a.id)).map((sq) => {
      const n = total(sq.id);
      return `<tr><td>${esc(sq.name.replace('\u00ad', '').replace(/\n/g, ' · '))}</td><td class="tier ${sq.tier}">${sq.tier}</td><td>${n}</td><td>${games ? (n / games).toFixed(2) : '–'}</td></tr>`;
    }).join('');
    box.innerHTML = `<p>${games} games, ${moves} moves (${speeds.filter(([, s]) => s.games).map(([k, s]) => `${esc(k)} ${s.games}`).join(', ') || 'none finished yet'}) since ${esc((t.since || '').slice(0, 10))}</p>
      <table><thead><tr><th>Tactic</th><th>Tier</th><th>Seen</th><th>Per game</th></tr></thead><tbody>${rows}</tbody></table>`;
  } catch { box.textContent = 'Couldn\'t load the counts.'; }
}
const bingoUrl = () => `${location.origin}/overlay/bingo/#key=${statusKey()}`;
function renderStream() {
  const on = !!statusKey();
  streamBtn.textContent = on ? '📡 Stream · on' : '📡 Stream';
  streamPanel.innerHTML = on ? `
    <b>Status overlay</b>
    <p class="fine">Shows what you're doing here ("Playing King of the Hill 10+30", "Watching Blitz", ...). Add this link in OBS as a <b>Browser source</b>, about 1000 × 120.</p>
    <input id="stream-url" readonly value="${esc(streamUrl())}">
    <div class="row2">
      <button class="primary small" data-stream="copy">Copy link</button>
      <label>Align <select data-stream="align">${['left', 'center', 'right'].map((a) => `<option ${a === (streamOpts.align || 'center') ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label><input type="checkbox" data-stream="vs" ${streamOpts.vs ? 'checked' : ''}> Opponent</label>
    </div>
    <p class="fine">The link is private: anyone with it can see your status. It hides itself when you're not playing or watching, or when this site is closed.</p>
    <div class="row2"><button class="ghost small" data-stream="new">New link</button><button class="ghost small" data-stream="off">Turn off</button></div>
    <hr>
    <b>Tactic Bingo</b>
    <p class="fine">A 4×4 card of tactics that light up the first time each one happens in the game you're playing or watching here, with a BINGO! for every full line, then a fresh card. Browser source about 600 × 680. <b>New card</b> starts over, including today's bingo count. The count and card also start fresh every 24 hours.</p>
    <input id="bingo-url" readonly value="${esc(bingoUrl())}">
    <div class="row2"><button class="primary small" data-stream="bingo-copy">Copy link</button><button class="ghost small" data-stream="bingo-new">New card</button><a class="small" href="/overlay/bingo/#demo=1" target="_blank" rel="noopener">Preview</a></div>
    <details class="tally" data-stream="tally"><summary>Tactic counts</summary><div id="tally-box" class="fine">Loading…</div></details>`
  : `
    <b>Status overlay</b>
    <p class="fine">Show what you're doing on this site in OBS: "Playing Chess 30+5", "Watching King of the Hill", "Looking for a game"...</p>
    <button class="primary small" data-stream="on">Turn on</button>`;
}
streamPanel.addEventListener('toggle', (e) => { if (e.target.matches('details.tally') && e.target.open) loadTally(); }, true);
const openStream = (open) => {
  // On Stream control (#/live) the panel is part of the page, not a drop-down: clicks in it (or anywhere) don't close it.
  if (!open && streamPanel.closest('.sc-overlays')) return;
  if (open) renderStream(); streamPanel.hidden = !open; streamBtn.setAttribute('aria-expanded', String(open));
};
streamBtn.addEventListener('click', () => openStream(streamPanel.hidden));
renderStream();
streamPanel.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-stream]');
  if (!b) return;
  const act = b.dataset.stream;
  if (act === 'on') { enableStatus(); tickStatus(); }
  if (act === 'off') disableStatus();
  if (act === 'new') { if (!confirm('Make a new link? The old one stops working, so you\'ll need to paste the new one into OBS.')) return; disableStatus(); enableStatus(); tickStatus(); }
  if (act === 'bingo-new') {
    if (!confirm('Start a new bingo card? Today\'s marks are cleared.')) return;
    bingoId(true); tickStatus();
    // And the stream server's card (it isn't this browser): the stream control service passes it on.
    if (!__PUBLIC__ && canStream()) streamApi('bingo-new', { id: bingoId() });
    b.textContent = 'New card sent'; setTimeout(() => (b.textContent = 'New card'), 1500);
    return;
  }
  if (act === 'bingo-copy') {
    try { await navigator.clipboard.writeText(bingoUrl()); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy link'), 1500); }
    catch { $('#bingo-url').select(); }
    return;
  }
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(streamUrl()); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy link'), 1500); }
    catch { $('#stream-url').select(); }
    return;
  }
  renderStream();
});
streamPanel.addEventListener('change', (e) => {
  const k = e.target.dataset.stream;
  if (k === 'align') streamOpts.align = e.target.value;
  else if (k === 'vs') streamOpts.vs = e.target.checked;
  else return;
  localStorage.setItem('chess-status-opts', JSON.stringify(streamOpts));
  $('#stream-url').value = streamUrl();
});

// What are we doing right now?
// Tactic Bingo card id: the bingo overlay starts a new card when this changes ("New card" in the Stream menu).
function bingoId(renew = false) {
  let id = localStorage.getItem('chess-bingo-id');
  if (!id || renew) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem('chess-bingo-id', id); }
  return id;
}
function currentStatus() { return { ...activity(), bingo: bingoId() }; }
function activity() {
  if (game?.demo) return { state: 'idle' };   // a test game isn't something to show on stream
  if (game?.full) {
    const f = game.full;
    const oppSide = game.myColor === 'white' ? f.black : f.white;
    const opponent = oppSide?.aiLevel ? `Lichess AI level ${oppSide.aiLevel}` : oppSide?.name || null;
    return {
      state: 'playing',
      variant: variantText(f.variant?.key),
      tc: f.clock ? tcText(f.clock.initial / 1000, f.clock.increment / 1000) : f.speed === 'correspondence' ? 'correspondence' : '',
      opponent, rated: !!f.rated, game: f.id,
    };
  }
  if (watch) {
    const src = watch.source || {};
    if (src.tv) return { state: 'watching', what: TV_NAMES[src.tv] || src.tv, tv: true, game: watch.gameId };
    const name = Object.values(watch.players || {}).find((p) => p.name?.toLowerCase() === src.user?.toLowerCase())?.name || src.user || null;
    return { state: 'watching', what: name, variant: variantText(watch.variant), tc: watch.tc ? tcText(watch.tc.limit, watch.tc.increment) : '', game: watch.gameId };
  }
  if (seekInfo) return { state: 'seeking', variant: variantText(seekInfo.variant), tc: tcText(seekInfo.time * 60, seekInfo.increment) };
  return { state: 'idle' };
}
function tickStatus() { if (statusKey() && canStream()) reportStatus(currentStatus()); }
setInterval(tickStatus, 1000);
addEventListener('hashchange', () => setTimeout(tickStatus, 50));

let api = null;
let me = null;
let game = null;
let watch = null;
let analysis = null;
let seekAbort = null;
let seekInfo = null;   // { time (min), increment, rated, variant } while looking for a game
let seekError = '';
let seekDoneAt = 0;    // when a search last ended by itself: Lichess closes it once it pairs you
const challenges = new Map();   // id -> challenge (incoming and outgoing)
let notice = '';
let noticeHtml = false;   // notice contains our own trusted links

// Time controls. Lobby seeks through the API must be rapid or slower (Lichess rule);
// challenges to a friend or the AI can also be blitz.
const SEEKS = [[10, 0], [10, 5], [15, 10], [30, 0], [30, 20]];
const CHALLENGE_TCS = [[3, 0], [3, 2], [5, 0], [5, 3], [10, 0], [10, 5], [15, 10], [30, 0]];
// Lichess's speed rule: estimated game time = initial + 40 × increment. Rapid starts at 8 minutes.
const isRapidPlus = (min, inc) => min * 60 + 40 * inc >= 480;
// King of the Hill is offered only at rapid/classical.
const RAPID_TCS = [[10, 0], [10, 5], [15, 10], [30, 0], [30, 20]];
const VARIANTS = [['standard', 'Standard'], ['chess960', 'Chess960'], ['kingOfTheHill', 'King of the Hill']];
const apiVariant = (key) => (['kingOfTheHill', 'chess960'].includes(key) ? key : undefined);
const tcsFor = (variant) => (variant === 'kingOfTheHill' ? RAPID_TCS : CHALLENGE_TCS);

// ---------- startup ----------
async function start() {
  let newLogin = null;
  try {
    newLogin = await handleRedirect();
  } catch (e) {
    notice = e.message;
  }
  const token = getToken();
  if (token) {
    try {
      api = new Lichess(token);
      me = await api.account();
      // chesseffects.app keeps a list of logins: the server checks the token with Lichess, then stores only the
      // username and the time (server/status-relay.mjs).
      if (__PUBLIC__ && newLogin) fetch('/status/api/login', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    } catch (e) {
      api = null; me = null;
      if (e.status === 401) { await logout(); notice = 'Your Lichess login expired. Please log in again.'; }
      else notice = `Couldn't reach Lichess: ${e.message}`;
    }
  }
  // chess.connermccarthy.com is majormute's own: everyone else goes to the public site. Logged out, only the login page
  // (#/login) and the stream stage (#/stream, for the stream server's browser) stay here. A network error leaves
  // me unknown: stay rather than send the owner away.
  if (!__PUBLIC__) {
    const other = me && me.id !== STREAMER;
    if (other || (!token && !/^#\/(stream|login)\b/.test(location.hash))) {
      if (other) await logout();
      location.replace(`https://chesseffects.app/${/^#\/(stream|live|login)\b/.test(location.hash) ? '' : location.hash}`);
      return;
    }
  }
  renderHeader();
  showStreamMenu();
  if (api) watchEvents();
  addEventListener('hashchange', route);
  route();
}

let pendingReplay = null;   // a game picked on #/replays, loaded once the analysis board is open
function route() {
  const h = location.hash;
  const streamTv = !__PUBLIC__ && h.match(/^#\/stream(?:\/(\w+))?(?:\/(vertical))?/);
  if (streamTv) { stopStreamControl(); game?.close(); game = null; analysis?.close(); analysis = null; showStage(streamTv[1], streamTv[2]); return; }
  hideStage();
  stopStreamControl();
  if (!__PUBLIC__ && h === '#/live') { game?.close(); game = null; watch?.close(); watch = null; analysis?.close(); analysis = null; renderStreamControl(); return; }
  const play = h.match(/^#\/game\/(\w+)/);
  const tv = h.match(/^#\/watch\/tv\/(\w+)/);
  const one = h.match(/^#\/watch\/game\/(\w+)(?:\/([\w-]+))?/);
  if (/^#\/analysis\b/.test(h)) {
    game?.close(); game = null; watch?.close(); watch = null; stopSeek();
    if (!analysis) { analysis = new AnalysisView(app, { fx, api }); analysis.open(); }
    if (pendingReplay) { analysis.loadGame(pendingReplay.nodes, pendingReplay.target, pendingReplay.replay, pendingReplay.from); pendingReplay = null; }   // from #/replays
    return;
  }
  analysis?.close(); analysis = null;
  if (!__PUBLIC__ && h === '#/replays') {
    game?.close(); game = null; watch?.close(); watch = null;
    renderReplays(app, { onOpen: (r) => { pendingReplay = r; location.hash = '#/analysis'; } });
    return;
  }
  if (/^#\/test-game\b/.test(h)) {
    watch?.close(); watch = null;
    startTestGame();
    return;
  }
  if ((tv || one) && !play) {
    game?.close(); game = null;   // a running search carries on: watch TV while you wait for an opponent
    if (!watch) watch = new WatchView(app, { onExit: goHome, seekHtml: watchSeekHtml });
    watch.open(tv ? { tv: tv[1] } : { game: one[1], user: one[2] }, fx);
    attachBingo();
    return;
  }
  watch?.close(); watch = null;
  if (play && api) {
    if (game?.id === play[1] && game.abort) return;
    stopSeek();
    if (!game) game = new GameView(app, { api, me, fx, onExit: goHome, onRematch: rematch });
    game.open(play[1]);
    attachBingo();
  } else {
    game?.close();
    game = null;
    if (api) renderHome(); else renderLoggedOut();
  }
}
const inView = () => game || watch || analysis;

// ---------- Stream setup (#/stream/<tv channel>, private site) ----------
// The stream's whole picture on one fixed 1920 x 1080 stage, scaled to the window: the status pill and Tactic Bingo
// on the left, the Lichess TV board with its player bars on the right. Made to be captured as-is (a browser on the
// server, or an OBS window capture), so nothing else is on screen; move the mouse for the channel picker.
const STREAM_DEFAULT = 'bullet';
let streamTimer = null, streamIdle = null;
// #/stream/<channel>/vertical previews the vertical stream instead: a 1080 x 1920 stage laid out like the stream
// server's vertical output (deploy/stream-server/stream.sh): clear 50px bands top and bottom, the board at full
// width, the bingo card centred underneath, no status pill. The stream server itself always shows horizontal.
function showStage(channel, layout) {
  const tv = TV_NAMES[channel] ? channel : STREAM_DEFAULT;
  const vertical = layout === 'vertical';
  let stage = app.querySelector('.stream-stage');
  if (!stage) {
    watch?.close(); watch = null;
    document.body.classList.add('streaming');
    app.innerHTML = `
      <div class="stream-stage">
        <div class="stream-pill"><span class="pill"><span class="chip">Watching</span><b class="what"></b></span></div>
        <div class="stream-bingo"><iframe title="Tactic Bingo" src="/overlay/bingo/#embed=1&big=1"></iframe></div>
        <div class="stream-board"></div>
      </div>
      <div class="stream-controls">
        <a href="#">← Back</a>
        <select class="layout" aria-label="Layout"><option value="">Horizontal 16:9</option><option value="vertical">Vertical 9:16</option></select>
        <select class="channel" aria-label="TV channel">${Object.entries(TV_NAMES).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select>
        <span class="fine">1920 × 1080 · the controls hide when the mouse is still</span>
      </div>`;
    stage = app.querySelector('.stream-stage');
    bingoFrame = stage.querySelector('iframe');
    const controls = app.querySelector('.stream-controls');
    const go = () => {
      const l = controls.querySelector('.layout').value;
      location.hash = `#/stream/${controls.querySelector('.channel').value}${l ? `/${l}` : ''}`;
    };
    controls.querySelectorAll('select').forEach((sel) => sel.addEventListener('change', go));
    addEventListener('resize', fitStream);
    addEventListener('mousemove', wakeStreamControls);
    fitStream();
    startSound();
    // The stream server's browser (not logged in, no ?tally=): ask for its count key; only its address gets one.
    if (!__PUBLIC__ && !streamTallyKey && !me) {
      fetch('/stream/api/tally-key').then((r) => (r.ok ? r.json() : null)).then((j) => {
        if (/^[A-Za-z0-9_-]{22,64}$/.test(j?.key || '')) streamTallyKey = j.key;
      }).catch(() => {});
    }
    let bingoCheck = 0;
    streamTimer = setInterval(() => {
      renderStreamPill();
      if (!__PUBLIC__ && ++bingoCheck % 20 === 1) checkStreamBingo();
      if (!__PUBLIC__ && bingoCheck % 5 === 1) checkViewerRequests();
      applyViewerRequests();
      // Last resort for a stream left running for hours: if the TV feed has sent nothing for 5 minutes even though
      // WatchView keeps reconnecting, reload the whole page (the bingo card is kept in localStorage).
      if (watch?.lastMsg && Date.now() - watch.lastMsg > 5 * 60 * 1000) { console.warn('TV silent for 5 minutes: reloading'); location.reload(); }
    }, 1000);
  }
  app.querySelector('.stream-controls .channel').value = tv;
  app.querySelector('.stream-controls .layout').value = vertical ? 'vertical' : '';
  stage.classList.toggle('vertical', vertical);
  fx.maxFps = 30;   // ffmpeg captures 30 frames a second: drawing more is wasted work on the stream server
  app.querySelector('.stream-controls .fine').textContent = `${vertical ? '1080 × 1920' : '1920 × 1080'} · the controls hide when the mouse is still`;
  fitStream();
  stageTv = tv;
  const want = viewerTv() || tv;
  if (watch?.source?.tv !== want) {
    if (!watch) watch = new WatchView(stage.querySelector('.stream-board'), { onExit: goHome });
    watch.open({ tv: want }, fx);
  }
  renderStreamPill();
}
// Viewer requests from the chat bot (server/chatbot), through the stream control service (/stream/api/requests):
// { engineUntil, channel, channelUntil }, times in ms. "Can we see the engine?" shows the engine bar for 5 minutes;
// "can we watch blitz?" switches the TV channel (and so the pill) for 5 minutes, then back to the page's own.
let stageTv = null, requests = {};
const evalBar = new EvalBar();
const VIEWER_CHANNELS = ['ultraBullet', 'bullet', 'blitz'];
function viewerTv() {
  return VIEWER_CHANNELS.includes(requests.channel) && Date.now() < (requests.channelUntil || 0) ? requests.channel : null;
}
let requestsSeen = null;
function checkViewerRequests() {
  fetch('/stream/api/requests', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || typeof j !== 'object') return;
    const seen = JSON.stringify(j);
    if (requestsSeen !== null && seen !== requestsSeen) reloadIfStale();
    requestsSeen = seen;
    requests = j;
    applyViewerRequests();
  }).catch(() => {});
}
// A new viewer request is a good moment to pick up a newer build of the site: if index.html now loads a different
// bundle than this page did, reload (the request is read again on load, so it still shows).
function reloadIfStale() {
  const mine = document.querySelector('script[src*="/assets/play-"]')?.getAttribute('src');
  if (!mine) return;
  fetch('/', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((html) => {
    const live = html.match(/src="(\/assets\/play-[^"]+\.js)"/)?.[1];
    if (live && live !== mine) { console.warn(`New site build (${live}): reloading`); location.reload(); }
  }).catch(() => {});
}
function applyViewerRequests() {
  if (!watch || !stageTv) return;
  const want = viewerTv() || stageTv;
  if (watch.source?.tv !== want) { watch.open({ tv: want }, fx); renderStreamPill(); }
  evalBar.attach(app.querySelector('.stream-board .board-wrap'));
  evalBar.show(Date.now() < (requests.engineUntil || 0));
  evalBar.update(watch);
}
// New card on the Stream setup page, for the stream server's own browser: the owner's click is stored by the
// stream control service (/stream/api/bingo); every 20 seconds the stage asks for it, and a new one swaps the card.
function checkStreamBingo() {
  fetch('/stream/api/bingo').then((r) => (r.ok ? r.json() : null)).then((j) => {
    const id = j?.id;
    if (!id || localStorage.getItem('chess-bingo-id') === id) return;
    localStorage.setItem('chess-bingo-id', id);
    bingoFrame?.contentWindow?.postMessage({ type: 'bingo', reset: id }, location.origin);
  }).catch(() => {});
}
function hideStage() {
  if (!document.body.classList.contains('streaming')) return;
  document.body.classList.remove('streaming');
  clearInterval(streamTimer); clearTimeout(streamIdle);
  fx.maxFps = 0;
  removeEventListener('resize', fitStream);
  removeEventListener('mousemove', wakeStreamControls);
  watch?.close(); watch = null;
  evalBar.show(false); evalBar.el.remove(); stageTv = null;
  bingoFrame = null;
  app.innerHTML = '';
}
function fitStream() {
  const v = app.querySelector('.stream-stage.vertical');
  document.documentElement.style.setProperty('--stream-scale', v ? Math.min(innerWidth / 1080, innerHeight / 1920) : Math.min(innerWidth / 1920, innerHeight / 1080));
}
function wakeStreamControls() {
  document.body.classList.add('stream-awake');
  clearTimeout(streamIdle);
  streamIdle = setTimeout(() => document.body.classList.remove('stream-awake'), 2500);
}
function renderStreamPill() {
  const el = app.querySelector('.stream-pill .what');
  const tv = watch?.source?.tv;
  if (!el || !tv) return;
  const name = TV_NAMES[tv] || tv;
  // Lichess TV's speed channels follow the top-rated game being played at that speed.
  const text = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical'].includes(tv) ? `World’s Best ${name} Players` : name;
  if (el.textContent === text) return;
  el.textContent = text;
  // Shrink the text to fit the space above the board.
  const box = el.closest('.stream-pill'), pill = el.closest('.pill');
  box.style.fontSize = '';
  const room = box.clientWidth - 20;
  if (pill.offsetWidth > room) box.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(box).fontSize) * room / pill.offsetWidth)}px`;
}

// ---------- Stream control (#/live, private site): the stream server's Go live / Stop / key ----------
// Its own page, so the Stream setup page stays a clean picture for capture. Only for the stream owner's Lichess
// account: server/stream-control.mjs checks the site's Lichess login on every request. The Restream key goes to
// the server once and is never shown again.
const SC_LABEL = { live: 'Live', testing: 'Test recording', starting: 'Starting…', off: 'Off', failed: 'Stopped with an error', offline: 'Stream server is off' };
let ctlTimer = null, ctlFastUntil = 0, ctlOn = false;
async function streamApi(path, body) {
  try {
    const post = body !== undefined;
    const r = await fetch(`/stream/api/${path}`, {
      method: post ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${getToken()}`, ...(post && { 'Content-Type': 'application/json' }) },
      body: post ? JSON.stringify(body) : undefined,
    });
    return { httpStatus: r.status, ...(await r.json().catch(() => ({}))) };
  } catch { return { httpStatus: 0, error: "Couldn't reach the server." }; }
}
function stopStreamControl() { ctlOn = false; clearTimeout(ctlTimer); ctlTimer = null; }
function renderStreamControl() {
  if (!me) {
    app.innerHTML = `<section class="panel stream-ctl"><h2>Stream control</h2>
      <p>Log in with Lichess as the stream owner to start and stop the stream.</p>
      <button data-sc="login">Log in with Lichess</button></section>`;
    app.querySelector('[data-sc="login"]').addEventListener('click', () => login());
    return;
  }
  app.innerHTML = `<section class="panel stream-ctl"><h2>Stream control</h2>
      <p class="sc-status"><i class="sc-dot"></i><b class="sc-state">Checking…</b><span class="sc-since fine"></span></p>
      <p class="sc-buttons">
        <button type="button" class="sc-go">Go live</button>
        <button type="button" class="sc-stop">Stop</button>
      </p>
      <form class="sc-key">
        <label for="sc-key">Restream stream key <span class="sc-keyset fine"></span></label>
        <span class="sc-keyrow"><input id="sc-key" type="password" placeholder="Paste your stream key" autocomplete="off" spellcheck="false"><button>Save key</button></span>
        <span class="fine">Sent to the stream server only; it's never shown again. If the stream is running it restarts with the new key.</span>
      </form>
      <p class="sc-msg"></p>
      <p class="fine">Sends the <a href="#/stream">Stream setup</a> picture to Restream from the stream server, horizontal and vertical.</p>
    </section>`;
  // The Stream settings (status overlay, Tactic Bingo, tactic counts), under the controls.
  if (canStream()) {
    const box = document.createElement('section');
    box.className = 'panel stream-ctl sc-overlays';
    box.innerHTML = '<h2>Overlays &amp; Tactic Bingo</h2>';
    box.append(streamPanel);
    streamPanel.hidden = false;
    renderStream();
    app.append(box);
  }
  const sc = app.querySelector('.stream-ctl'), form = sc.querySelector('.sc-key'), input = form.querySelector('input');
  const msg = (t) => { sc.querySelector('.sc-msg').textContent = t || ''; };
  let s = {};
  const render = (r) => {
    if (!ctlOn) return false;
    if (r.httpStatus === 403 || r.httpStatus === 401) {
      sc.innerHTML = `<h2>Stream control</h2><p>${esc(r.error || 'Only the stream owner can control the stream.')}</p>`;
      stopStreamControl();
      return false;
    }
    if (r.state) s = r;
    sc.querySelector('.sc-state').textContent = SC_LABEL[s.state] || 'Checking…';
    sc.querySelector('.sc-dot').className = `sc-dot ${s.state || ''}`;
    sc.querySelector('.sc-since').textContent = s.since ? ` since ${new Date(s.since.replace(/^\w+ /, '').replace(' UTC', 'Z').replace(' ', 'T')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
    sc.querySelector('.sc-go').disabled = !(s.state === 'off' || s.state === 'failed') || !s.keySet;
    sc.querySelector('.sc-stop').disabled = !['live', 'testing', 'starting'].includes(s.state);
    sc.querySelector('.sc-keyset').textContent = s.keySet ? '· saved ✓' : s.keySet === false ? '· not set' : '';
    msg(r.error || (s.state === 'off' && !s.keySet ? 'Add your Restream key to go live.' : ''));
    return true;
  };
  const poll = async () => {
    if (!document.hidden && !(await streamApi('status').then(render))) return;
    if (ctlOn) ctlTimer = setTimeout(poll, Date.now() < ctlFastUntil ? 2000 : 10000);
  };
  const act = async (path, body) => {
    sc.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    msg('Working…');
    const r = await streamApi(path, body);
    sc.querySelectorAll('.sc-key button').forEach((b) => { b.disabled = false; });
    render(r);
    ctlFastUntil = Date.now() + 30000;    // check more often while it starts or stops
    clearTimeout(ctlTimer); if (ctlOn) ctlTimer = setTimeout(poll, 2000);
  };
  sc.querySelector('.sc-go').addEventListener('click', () => {
    if (confirm('Go live on Restream now? Both the horizontal and vertical streams start.')) act('start', {});
  });
  sc.querySelector('.sc-stop').addEventListener('click', () => {
    if (confirm('Stop the stream?')) act('stop', {});
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const key = input.value.trim();
    input.value = '';
    if (key) act('key', { key });
  });
  ctlOn = true;
  poll();
}

// ---------- Tactic Bingo beside the board (game and watch screens) ----------
// The card lives in an iframe of the bingo overlay in embed mode, as a third column right of the sidebar. The
// toggle sits at the bottom of the sidebar; on/off is remembered. Moving the iframe reloads it, which is fine:
// its card is kept in localStorage.
const bingoOn = () => localStorage.getItem('chess-bingo-dock') === '1';
let bingoFrame = null;
function attachBingo() {
  const grid = app.querySelector('.game:not(.analysis)');
  if (!grid) return;
  const side = grid.querySelector('.side');
  let btn = side?.querySelector('.bingo-toggle');
  if (side && !btn) {
    btn = document.createElement('button');
    btn.className = 'bingo-toggle';
    btn.addEventListener('click', () => { localStorage.setItem('chess-bingo-dock', bingoOn() ? '0' : '1'); attachBingo(); });
    // Right under the move list (game screen), or under the buttons (watch screen, which has no move list).
    const moves = side.querySelector('.moves-box');
    const actions = side.querySelector('.actions');
    if (moves) moves.append(btn); else if (actions) actions.after(btn); else side.append(btn);
  }
  if (btn) btn.textContent = bingoOn() ? '🎯 Hide Tactic Bingo' : '🎯 Tactic Bingo';
  grid.classList.toggle('with-bingo', bingoOn());
  let dock = grid.querySelector('.bingo-dock');
  if (bingoOn() && !dock) {
    dock = document.createElement('div');
    dock.className = 'bingo-dock';
    bingoFrame = document.createElement('iframe');
    bingoFrame.title = 'Tactic Bingo';
    bingoFrame.src = __PUBLIC__ ? '/bingo/' : '/overlay/bingo/#embed=1';
    dock.append(bingoFrame);
    grid.append(dock);
  } else if (!bingoOn() && dock) { dock.remove(); bingoFrame = null; }
}

// Live moves (see live.js): mark the bingo card, and count tactics for tuning the card's tiers (Stream link on,
// real games only: not the test game). The stream server's browser isn't logged in: its Stream setup page counts
// under its own key, given in the page address (?tally=<key>, set by deploy/stream-server/stream.sh).
let streamTallyKey = (() => { const k = new URLSearchParams(location.search).get('tally'); return !__PUBLIC__ && /^[A-Za-z0-9_-]{22,64}$/.test(k || '') ? k : null; })();
const recorder = makeRecorder(() => (canStream() ? statusKey() : streamTallyKey && document.body.classList.contains('streaming') ? streamTallyKey : null));
// Feed reconnects (TV feed stalled, ended or failed), counted as feedStall / feedEnded / feedError.
addEventListener('chess-feed-reconnect', (e) => {
  const r = e.detail?.reason || 'other';
  recorder.record(e.detail?.speed, { all: ['feedReconnect', `feed${r[0].toUpperCase()}${r.slice(1)}`] });
});
let countedGame = null;
let lastLiveSpeed = 'unknown';
// BINGO!, BINGO ×2+, BLACKOUT! and "one square to go" from the bingo card, counted with the tactics so the chat
// bot (server/chatbot) can comment on them. Keys are letters only, as the status relay requires.
const BINGO_KEYS = { line: 'bingoLine', multi: 'bingoMulti', blackout: 'bingoBlackout', near: 'bingoNear' };
addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'bingo-event' || e.source !== bingoFrame?.contentWindow) return;
  const key = BINGO_KEYS[e.data.kind];
  if (!key) return;
  // "One to go" also names the square(s) that would finish a line, as near<SquareId> (e.g. nearDoubledRooks).
  const need = e.data.kind === 'near' && Array.isArray(e.data.need) ? e.data.need.filter((id) => /^[a-zA-Z]{1,20}$/.test(id)).slice(0, 3) : [];
  recorder.record(lastLiveSpeed, { all: [key, ...need.map((id) => `near${id[0].toUpperCase()}${id.slice(1)}`)] });
});
addEventListener('chess-live', (e) => {
  const { events, where, speed, gameId, demo, late } = e.detail;   // late: part of a move already counted
  if (!demo && speed) lastLiveSpeed = speed;
  bingoFrame?.contentWindow?.postMessage({ type: 'bingo', events, where, live: true }, location.origin);
  if (demo) return;
  const isMove = !late && !events.every((ev) => NOT_MOVES.has(ev.type));
  if (isMove && gameId && gameId !== countedGame) { countedGame = gameId; recorder.record(speed, { games: 1 }); }
  recorder.record(speed, { ids: squaresFor(events), all: tacticKeys(events), moves: isMove ? 1 : 0 });
});

// Rare moments: on the stream page, every rare or legendary square seen is sent with its game and position, so the
// replay page (#/replays) can list the games worth watching again. Only the stream's own key may write them.
const TIER_OF = Object.fromEntries(SQUARES.map((sq) => [sq.id, sq.tier]));
addEventListener('chess-live', (e) => {
  const { events, where, speed, gameId, demo, fen, players } = e.detail;
  if (demo || !gameId || !streamTallyKey || !document.body.classList.contains('streaming')) return;
  const ids = squaresFor(events).filter((id) => TIER_OF[id] === 'rare' || TIER_OF[id] === 'legendary');
  if (!ids.length) return;
  fetch(`/status/api/${encodeURIComponent(streamTallyKey)}/moment`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ gameId, speed, fen, where, ids, white: players?.white, black: players?.black }),
  }).catch(() => { /* lost: only a replay entry */ });
});

// Test game (Test game button on the analysis board): a scripted rated 10+5 game on the real game screen.
// Each run, and each Rematch, plays the next of TEST_GAMES.
let testRun = 0;
function startTestGame() {
  const t = TEST_GAMES[testRun++ % TEST_GAMES.length];
  const player = me || { id: 'you', username: 'You' };
  game?.close();
  game = new GameView(app, {
    api: new TestApi(t, player), me: player, fx, demo: t.name,
    onExit: () => { location.hash = '#/analysis'; },
    onRematch: async () => startTestGame(),
  });
  game.open('test');
  attachBingo();
}
const goHome = () => { location.hash = ''; };

// ---------- event stream: games starting, challenges ----------
async function watchEvents() {
  for (;;) {
    try {
      await api.stream('/api/stream/event', (ev) => {
        if (ev.type === 'gameStart') {
          const id = ev.game?.gameId || ev.game?.id;
          // Were we looking for this game? (Lichess also sends gameStart for games already going when the page loads.)
          // A search can close just before this message arrives.
          const found = !!seekAbort || Date.now() - seekDoneAt < 10000 || !!challenges.get(id)?.outgoing;
          seekDoneAt = 0;
          stopSeek();
          for (const [cid, c] of challenges) if (c.id === id || c.outgoing) challenges.delete(cid);
          if (!id || game?.id === id) return;
          if (found) fx.onSound('start');
          analysis?.lockEngine('Engine is off: a Lichess game just started.');
          if (ev.game?.compat?.board === false) {
            // e.g. a lobby blitz game started on lichess.org: the API won't let us play it here.
            notice = `You started a ${ev.game.speed || ''} game on lichess.org. Lichess only lets this site play rapid or slower (or challenges), so you can watch it here, 3 moves behind: <a href="#/watch/game/${id}/${me.id}">Watch</a> · <a href="https://lichess.org/${id}" target="_blank" rel="noopener">Open on Lichess</a>`;
            noticeHtml = true;
            if (!inView()) renderHome();
          } else {
            location.hash = `#/game/${id}`;
          }
        } else if (ev.type === 'challenge') {
          const c = ev.challenge;
          c.outgoing = c.challenger?.id === me.id;
          challenges.set(c.id, c);
          if (!inView()) renderHome();
        } else if (ev.type === 'challengeCanceled' || ev.type === 'challengeDeclined') {
          const c = challenges.get(ev.challenge?.id);
          challenges.delete(ev.challenge?.id);
          if (ev.type === 'challengeDeclined' && c?.outgoing) { notice = `${c.destUser?.name || 'Your opponent'} declined the challenge.`; noticeHtml = false; }
          if (!inView()) renderHome();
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
  seekInfo = { time, increment, rated, variant };
  notice = ''; seekError = '';
  seekChanged();
  try {
    await api.stream('/api/board/seek', () => {}, { method: 'POST', form: { time, increment, rated, variant }, signal: ctl.signal });
    if (seekAbort === ctl) seekDoneAt = Date.now();
  } catch (e) {
    if (e.name !== 'AbortError') notice = seekError = `Seek failed: ${e.message}`;
  }
  if (seekAbort === ctl) { seekAbort = null; seekInfo = null; seekChanged(); }
}
function stopSeek() { seekAbort?.abort(); seekAbort = null; seekInfo = null; }
// Show the search's state wherever it is on screen: the home page, or the watch screen's sidebar.
function seekChanged() {
  if (watch) watch.renderSeek();
  else if (!inView()) renderHome();
}

// Rated or casual for quick pairing. The choice is remembered between visits.
const SEEK_MODE = 'chess-seek-mode';
const seekRated = () => localStorage.getItem(SEEK_MODE) !== 'casual';
const modeToggle = () => `<div class="seg" role="radiogroup" aria-label="Rated or casual">${[['rated', 'Rated'], ['casual', 'Casual']]
  .map(([v, n]) => `<label><input type="radio" name="seek-mode" value="${v}" ${(v === 'rated') === seekRated() ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`;
const seekWhat = (s) => [`${s.time}+${s.increment}`, s.variant && s.variant !== 'standard' ? VARIANTS.find(([k]) => k === s.variant)?.[1] : '', s.rated ? 'rated' : 'casual'].filter(Boolean).join(' · ');

// Watch screen sidebar: start a quick-pairing search, or see how it's going, without leaving the game you watch.
function watchSeekHtml() {
  if (!api) return '';
  if (seekAbort && seekInfo) {
    const what = seekWhat(seekInfo);
    return `<section class="panel seek-status"><h2>Finding a game</h2>
      <div class="searching">Searching for an opponent…</div><div class="fine">${esc(what)}</div>
      <p class="fine">The game opens here when Lichess pairs you.</p>
      <button data-home="cancel-seek">Cancel search</button></section>`;
  }
  return `<section class="panel"><h2>Find a game</h2>
    ${seekError ? `<p class="error">${esc(seekError)}</p>` : ''}
    <div class="tc-grid">${SEEKS.map(([t, i]) => `<button data-home="seek" data-t="${t}" data-i="${i}"><b>${t}+${i}</b></button>`).join('')}</div>
    <div class="form seek-opts"><select id="seek-variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
    ${modeToggle()}</div>
    <p class="fine">Keep watching while Lichess finds you an opponent.</p></section>`;
}

async function rematch(full, myColor) {
  const opp = myColor === 'white' ? full.black : full.white;
  const color = myColor === 'white' ? 'black' : 'white';
  const limit = full.clock.initial / 1000, increment = full.clock.increment / 1000;
  const variant = apiVariant(full.variant?.key);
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
  if (f.id === 'watch-search') return findPlayerGame(data.who.trim());
  noticeHtml = false;
  const [min, inc] = (data.tc || '5+3').split('+').map(Number);
  const variant = apiVariant(data.variant);
  if (variant === 'kingOfTheHill' && !isRapidPlus(min, inc)) { notice = 'King of the Hill is rapid or classical only here.'; return renderHome(); }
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
  if (e.target.name === 'seek-mode') { localStorage.setItem(SEEK_MODE, e.target.value); return; }
  if (e.target.name !== 'variant' || !e.target.form) return;
  const sel = e.target.form.querySelector('select[name=tc]');
  const list = tcsFor(e.target.value);
  const keep = list.some(([m, i]) => `${m}+${i}` === sel.value) ? sel.value : `${list[0][0]}+${list[0][1]}`;
  sel.innerHTML = tcOptions(list, keep);
});

app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-home]');
  // The watch screen's sidebar can start and cancel a search; everything else here is the home page.
  if (!b || (inView() && !(watch && ['seek', 'cancel-seek'].includes(b.dataset.home)))) return;
  if (b.dataset.home === 'refresh-live') { renderHome(); return; }
  const act = b.dataset.home;
  try {
    if (act === 'seek') seek(Number(b.dataset.t), Number(b.dataset.i), seekRated(), $('#seek-variant')?.value);
    else if (act === 'cancel-seek') { stopSeek(); seekChanged(); }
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
      <p>Your Lichess games, on a board that reacts: capture bursts, check pulses, checkmate shockwaves. ${__PUBLIC__ ? 'Play or watch top games live, with Tactic Bingo on the side.' : 'Built to look good on a vertical stream.'}</p>
      ${notice ? `<p class="error">${esc(notice)}</p>` : ''}
      <button id="login" class="primary big">Log in with Lichess</button>
    </section>
    <section class="cards">
      ${__PUBLIC__ ? '' : `<a class="card" href="/overlay/setup/"><span class="tag">Streaming</span><h2>Chess FX overlay</h2><p>Playing on lichess.org instead? Add the same effects on top of your board in OBS.</p></a>
      <a class="card" href="/hill/"><span class="tag">Analysis</span><h2>Hill Lab</h2><p>King of the Hill analysis with Fairy-Stockfish in your browser.</p></a>`}
    </section>
    <div class="home logged-out-watch">${watchPanel()}</div>`;
  $('#login').addEventListener('click', login);
  loadTv();
}

const tcOptions = (list, def) => list.map(([m, i]) => `<option value="${m}+${i}" ${`${m}+${i}` === def ? 'selected' : ''}>${m}+${i}</option>`).join('');

async function renderHome() {
  if (game) return;
  const incoming = [...challenges.values()].filter((c) => !c.outgoing);
  const outgoing = [...challenges.values()].filter((c) => c.outgoing);
  const tc = (c) => (c.timeControl?.type === 'clock' ? c.timeControl.show : c.timeControl?.type || '') + (c.variant?.key && c.variant.key !== 'standard' ? ` · ${c.variant.name}` : '');

  app.innerHTML = `
    <div class="home">
      ${notice ? `<div class="notice">${noticeHtml ? notice : esc(notice)}</div>` : ''}
      <section class="panel" id="playing-panel"><h2>Your live games <button class="ghost small" data-home="refresh-live">Refresh</button></h2><div id="playing"><p class="fine">Loading…</p></div></section>

      ${incoming.length ? `<section class="panel highlight"><h2>Challenges for you</h2>${incoming.map((c) => `
        <div class="row"><span><b>${esc(c.challenger?.name)}</b> ${c.challenger?.rating ? `(${c.challenger.rating})` : ''} · ${esc(tc(c))} · ${c.rated ? 'rated' : 'casual'}</span>
        <span><button class="primary" data-home="accept" data-id="${c.id}">Accept</button><button data-home="decline" data-id="${c.id}">Decline</button></span></div>`).join('')}</section>` : ''}

      ${outgoing.length ? `<section class="panel"><h2>Waiting for opponent</h2>${outgoing.map((c) => `
        <div class="row"><span>Challenge to <b>${esc(c.destUser?.name || 'open')}</b> · ${esc(tc(c))}</span><button data-home="cancel" data-id="${c.id}">Cancel</button></div>`).join('')}</section>` : ''}

      <section class="panel">
        <h2>Quick pairing</h2>
        ${seekAbort
          ? `<div class="row"><span><span class="searching">Searching for an opponent…</span> <small class="fine">${esc(seekWhat(seekInfo || {}))}</small></span><button data-home="cancel-seek">Cancel</button></div>`
          : `<div class="tc-grid">${SEEKS.map(([t, i]) => `<button data-home="seek" data-t="${t}" data-i="${i}"><b>${t}+${i}</b><small>${t * 60 + 40 * i >= 1500 ? 'Classical' : 'Rapid'}</small></button>`).join('')}</div>
             <div class="form seek-opts"><select id="seek-variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
             ${modeToggle()}</div>`}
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
      ${watchPanel()}
    </div>`;
  loadTv();

  // Your live games: play here when Lichess allows it through the API, otherwise watch.
  try {
    const { nowPlaying = [] } = await api.playing();
    if (inView()) return;
    const el = $('#playing');
    if (!el) return;
    el.innerHTML = nowPlaying.length ? nowPlaying.map((g) => {
      const playable = canPlayHere(g);
      const opp = g.opponent?.ai ? `Lichess AI level ${g.opponent.ai}` : g.opponent?.username || '?';
      const variant = g.variant?.key && g.variant.key !== 'standard' ? ` · ${esc(g.variant.name)}` : '';
      const btns = playable
        ? `<a class="button primary" href="#/game/${esc(g.gameId)}">Play</a>`
        : `<a class="button" href="#/watch/game/${esc(g.gameId)}/${esc(me.id)}">Watch</a><a class="button ghost" href="https://lichess.org/${esc(g.fullId || g.gameId)}" target="_blank" rel="noopener">Play on Lichess</a>`;
      return `<div class="row"><span>vs <b>${esc(opp)}</b> · ${esc(g.speed)}${variant} · ${g.isMyTurn ? '<b class="your-turn">your move</b>' : 'their move'}${playable ? '' : '<br><small class="fine">Lobby blitz/bullet can\'t be played through the API, so this one is watch-only here (3 moves behind).</small>'}</span><span class="btns">${btns}</span></div>`;
    }).join('') : '<p class="fine">No games in progress. Start one below, or start one on lichess.org and it shows up here.</p>';
  } catch {
    const el = $('#playing');
    if (el) el.innerHTML = '<p class="fine">Couldn\'t load your games.</p>';
  }
}

// Lichess's rule (lila isBoardCompatible): rapid or slower, or blitz vs the AI / from a challenge / via the API.
function canPlayHere(g) {
  if (['rapid', 'classical', 'correspondence'].includes(g.speed)) return true;
  return g.speed === 'blitz' && (!!g.opponent?.ai || ['friend', 'ai', 'api'].includes(g.source));
}

// ---------- watching ----------
function watchPanel() {
  return `
    <section class="panel" id="watch-panel">
      <h2>Watch live games</h2>
      <form id="watch-search" class="form">
        <input name="who" placeholder="Find a Lichess player's live game" required autocomplete="off" spellcheck="false">
        <button>Find game</button>
      </form>
      <div id="watch-result"></div>
      <div id="tv-list" class="tv-grid"><p class="fine">Loading live games…</p></div>
      <p class="fine">Live games are Lichess TV, shown as they happen. A searched player's game is 3 moves behind, because Lichess delays other people's games for anti-cheating.</p>
    </section>`;
}

async function loadTv() {
  const el = $('#tv-list');
  if (!el) return;
  try {
    const res = await fetch(`${HOST}/api/tv/channels`);
    const ch = await res.json();
    if (!$('#tv-list')) return;
    el.innerHTML = Object.keys(TV_NAMES).filter((k) => ch[k]).map((k) => {
      const c = ch[k];
      return `<a class="tv-card" href="#/watch/tv/${k}"><b>${esc(TV_NAMES[k])}</b><span>${c.user?.title ? `<em>${esc(c.user.title)}</em> ` : ''}${esc(c.user?.name)} <small>${c.rating || ''}</small></span></a>`;
    }).join('');
  } catch {
    el.innerHTML = '<p class="fine">Couldn\'t load Lichess TV.</p>';
  }
}

async function findPlayerGame(who) {
  const out = $('#watch-result');
  if (!who || !out) return;
  out.innerHTML = '<p class="fine">Searching…</p>';
  try {
    const res = await fetch(`${HOST}/api/users/status?ids=${encodeURIComponent(who)}&withGameIds=true`);
    const [u] = await res.json();
    if (!u) { out.innerHTML = `<p class="error">No Lichess player called ${esc(who)}.</p>`; return; }
    const name = `${u.title ? `<em>${esc(u.title)}</em> ` : ''}<b>${esc(u.name)}</b>`;
    out.innerHTML = u.playingId
      ? `<div class="row"><span>${name} is playing now</span><span class="btns"><a class="button primary" href="#/watch/game/${esc(u.playingId)}/${esc(u.id)}">Watch</a></span></div>`
      : `<p class="fine">${name} isn't playing right now${u.online ? ' (online)' : ''}.</p>`;
  } catch {
    out.innerHTML = '<p class="error">Couldn\'t reach Lichess.</p>';
  }
}

start();
