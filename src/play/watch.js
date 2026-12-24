// Watch a live Lichess game (read-only) with the same board, player bars, clocks and effects.
// Two sources:
//   tv:<channel>  /api/tv/{channel}/feed  live; follows the channel to its next game automatically
//   game:<id>     /api/stream/game/{id}    any game; Lichess delays ongoing games by 3 moves
import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen, drawStyle, followsFrom, kingSquare, withoutCastling, lowClockMs, positionOver, watchLowLevel, speedOf } from '../events.js';
import { limitPerGame, zugzwangCandidate } from '../moments.js';
import { Board } from './board.js';
import { announce, materialHtml, moveLabel } from './live.js';
import { HOST, readNdjson } from './lichess.js';
import { upsetCheck, zugzwangCheck } from './judge.js';

const HILL = ['d4', 'e4', 'd5', 'e5'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtClock = (ms) => {
  if (ms == null || Number.isNaN(ms)) return '–';
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return `0:0${s.toFixed(1)}`;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
const END = { mate: 'Checkmate', resign: 'Resignation', stalemate: 'Stalemate', timeout: 'Opponent left', draw: 'Draw', outoftime: 'Time out', aborted: 'Aborted', noStart: 'Aborted', variantEnd: 'King reached the hill' };

// chess.js can't load every variant position (e.g. Chess960 castling rights). Fall back to a
// minimal read-only stand-in built straight from the FEN so the board still renders.
function positionFrom(fen) {
  try { return new Chess(withoutCastling(fen)); } catch { /* fall through */ }   // display only; 960 rights would confuse chess.js
  const placement = boardFromFen(fen);
  const turn = fen.split(' ')[1] || 'w';
  const rows = [];
  for (let r = 8; r >= 1; r--) {
    rows.push([...'abcdefgh'].map((f) => {
      const p = placement[f + r];
      return p ? { square: f + r, type: p.toLowerCase(), color: p === p.toUpperCase() ? 'w' : 'b' } : null;
    }));
  }
  return { board: () => rows, inCheck: () => false, turn: () => turn, moves: () => [] };
}

export class WatchView {
  // seekHtml(): the sidebar's "find a game" panel (built by main.js, which owns the Lichess seek), or ''.
  constructor(root, { onExit, seekHtml = () => '' }) {
    this.root = root;
    this.onExit = onExit;
    this.seekHtml = seekHtml;
    this.fx = null;
  }

  // source: { tv: 'blitz' } or { game: 'abcd1234', color: 'white'|'black' }
  open(source, fx) {
    this.close();
    this.fx = fx;
    this.source = source;
    this.delayed = !!source.game;
    this.reset();
    this.root.innerHTML = `
      <div class="game">
        <div class="board-col">
          <div class="player top"></div>
          <div class="board-wrap"><div class="board-host"></div></div>
          <div class="player bottom"></div>
        </div>
        <aside class="side">
          <div class="status-line"></div>
          <div class="actions"></div>
          <div class="watch-seek"></div>
        </aside>
      </div>`;
    this.board = new Board(this.root.querySelector('.board-host'), { onMove: () => {} });
    fx.getBoard = () => this.board.rect();
    this.root.addEventListener('click', this.onClick = (e) => this.click(e));
    this.tick = setInterval(() => this.renderClocks(), 100);
    this.retryMs = 2000;
    this.lastMsg = Date.now();     // the last message from Lichess (lastData also resets on each reconnect)
    if (source.tv) this.watchdog = setInterval(() => this.checkStall(), 5000);
    this.render();
    this.renderSeek();
    this.connect();
  }

  // Only when the search starts or stops: render() runs on every move and would reset the selects.
  renderSeek() {
    const el = this.root.querySelector('.watch-seek');
    if (el) el.innerHTML = this.seekHtml();
  }

  reset() {
    this.releaseHeld(false);
    this.gameId = this.source.game || null;
    this.fen = null;
    this.lastMove = null;
    this.players = { white: {}, black: {} };
    this.clock = null;           // { wc, bc (seconds), at }
    this.tc = null;              // { limit, increment } in seconds, when Lichess says
    this.incSeen = false;        // a clock went up after a move: the game has increment (the TV feed doesn't say)
    this.status = 'started';
    this.winner = null;
    this.variant = this.source.tv === 'kingOfTheHill' ? 'kingOfTheHill' : 'standard';
    this.baseOrientation = this.source.color || 'white';
    this.error = '';
    this.hillShown = false;
    this.guessed = false;        // ended on a guessed time out, before (or without) Lichess saying so
    this.pending = [];           // bingo announcements held back until a guessed time out is confirmed
    this.clocksOn = false;       // both players have made their first move (bothMoved)
    this.fens = [];              // the last few positions before this.fen, oldest first (for sacrifices)
    this.gameFens = [];          // every position seen this game, to tell a repetition from an agreed draw
    this.seen = {};              // moments shown this game, for repeat cooldowns (moments.js COOLDOWN)
    this.zugShown = false;       // zugzwang shown this game (once is plenty)
    if (this.fx) this.fx.lowTime = 0;
  }

  // The TV feed never says how a game ended (resign, time, draw): it just moves on to the next game. So follow the
  // featured game's own public stream on the side, for its final message only; positions still come from the feed.
  async watchEnd(id) {
    this.endAbort?.abort();
    const ctl = (this.endAbort = new AbortController());
    try {
      const res = await fetch(`${HOST}/api/stream/game/${encodeURIComponent(id)}`, { signal: ctl.signal });
      if (!res.ok) return;
      await readNdjson(res, (m) => {
        const st = typeof m.status === 'string' ? m.status : m.status?.name;
        if (!st || st === 'started' || st === 'created' || this.endAbort !== ctl || this.gameId !== id || !this.fen) return;
        // The final move can come with the result: show it first, so a mate is seen from the position.
        if (m.fen && m.fen.split(' ')[0] !== this.fen.split(' ')[0]) this.setPosition(m.fen, m.lastMove || null, false);
        this.ended(st, m.winner);
        this.render();
      });
    } catch { /* aborted, or the side stream failed: the game just ends without its banner */ }
  }

  close() {
    this.abort?.abort();
    this.abort = null;
    this.endAbort?.abort();
    this.endAbort = null;
    clearInterval(this.tick);
    clearInterval(this.watchdog);
    clearTimeout(this.retryTimer);
    clearTimeout(this.upsetTimer);
    this.held = null;
    this.gameId = null;   // pending engine answers (zugzwang, upset) check this
    if (this.onClick) this.root.removeEventListener('click', this.onClick);
    if (this.fx) { this.fx.lowTime = 0; this.fx.getBoard = () => ({ x: -9999, y: -9999, size: 1 }); }
  }

  get orientation() {
    return this.flipped ? (this.baseOrientation === 'white' ? 'black' : 'white') : this.baseOrientation;
  }

  // TV never gives up: a feed that ends, fails (network error) or goes quiet (checkStall) is reopened, waiting a
  // little longer after each failure (2 s, doubling, at most a minute). Before, a failed feed stopped for good and
  // the board froze until someone reloaded the page (2026-12-06, after 5.5 hours of stream).
  async connect(reason = null) {
    // Count reopened feeds (stalled, ended or failed) in the tactic counts, to see how often the feed drops.
    if (reason) dispatchEvent(new CustomEvent('chess-feed-reconnect', { detail: { reason, speed: this.source.tv } }));
    clearTimeout(this.retryTimer);
    this.abort?.abort();
    const ctl = (this.abort = new AbortController());
    this.lastData = Date.now();
    const url = this.source.tv
      ? `${HOST}/api/tv/${encodeURIComponent(this.source.tv)}/feed`
      : `${HOST}/api/stream/game/${encodeURIComponent(this.source.game)}`;
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(res.status === 404 ? 'Game not found.' : res.status === 429 ? 'Lichess rate limit: try again in a minute.' : `HTTP ${res.status}`);
      await readNdjson(res, (m) => {
        if (this.abort !== ctl) return;
        this.lastData = this.lastMsg = Date.now();
        this.retryMs = 2000;
        if (this.error) this.error = '';
        this.onMsg(m);
      });
    } catch (e) {
      if (e.name === 'AbortError' || this.abort !== ctl) return;
      ctl.failed = true;
      if (!this.source.tv) { this.error = e.message; this.render(); return; }
      this.error = `${e.message} · reconnecting…`;
      this.render();
    }
    // TV feeds shouldn't end; if one does (or failed), reconnect. Single games end when the game does.
    if (this.abort === ctl && this.source.tv) {
      this.retryTimer = setTimeout(() => this.abort === ctl && this.connect(ctl.failed ? 'error' : 'ended'), this.retryMs);
      this.retryMs = Math.min(60000, this.retryMs * 2);
    }
  }

  // TV only: nothing from the feed for a while (a connection that stalled without closing): reopen it. Fast
  // channels have a move every few seconds and a new game within seconds; slower ones get longer.
  checkStall() {
    const quiet = ['bullet', 'ultraBullet', 'blitz'].includes(this.source.tv) ? 60000 : 180000;
    if (this.abort && Date.now() - this.lastData > quiet) {
      console.warn(`TV feed quiet for ${Math.round((Date.now() - this.lastData) / 1000)}s: reconnecting`);
      this.connect('stall');
    }
  }

  onMsg(m) {
    if (m.t === 'featured') {
      // TV: a new game is featured. Reset and show it.
      const d = m.d;
      const keepFlip = this.flipped;
      // Every (re)connection starts with the game being shown. The same game after a reconnect isn't a new game: keep
      // what has already fired in it, so once-a-game effects (time scramble, frozen pawns, pigs, endgames) and the
      // doubled-rooks cooldown don't start over.
      const same = !!d.id && d.id === this.gameId;
      const keep = same && { seen: this.seen, zugShown: this.zugShown, hillShown: this.hillShown, incSeen: this.incSeen, fens: this.fens, gameFens: this.gameFens, clocksOn: this.clocksOn };
      if (!same) this.pending?.forEach((msg) => announce(msg));   // a guessed time out nobody contradicted
      this.reset();
      if (keep) Object.assign(this, keep);
      this.flipped = keepFlip;
      this.gameId = d.id;
      this.baseOrientation = d.orientation || 'white';
      for (const p of d.players || []) this.players[p.color] = { name: p.user?.name, title: p.user?.title, rating: p.rating, ai: p.ai };
      const w = d.players?.find((p) => p.color === 'white'), b = d.players?.find((p) => p.color === 'black');
      this.clock = w?.seconds != null ? { wc: w.seconds, bc: b?.seconds, at: performance.now() } : null;
      this.setPosition(d.fen, null, false);
      this.watchEnd(d.id);
      return;
    }
    if (m.t === 'fen') { this.update(m.d); return; }
    // Public game stream: first and last messages describe the game; the rest are positions.
    if (m.players) {
      for (const c of ['white', 'black']) {
        const p = m.players[c] || {};
        this.players[c] = { name: p.user?.name || (p.aiLevel ? `Lichess AI level ${p.aiLevel}` : '?'), title: p.user?.title, rating: p.rating };
      }
      if (m.variant?.key) this.variant = m.variant.key;
      if (m.clock) this.tc = { limit: m.clock.initial, increment: m.clock.increment };
      // Searched for a player: put them at the bottom.
      const u = this.source.user?.toLowerCase();
      if (u && !this.source.color) this.baseOrientation = m.players.black?.user?.id === u ? 'black' : 'white';
      const st = typeof m.status === 'string' ? m.status : m.status?.name;
      if (st && st !== 'started' && st !== 'created' && this.fen) this.ended(st, m.winner);
      this.render();
    }
    if (m.fen) this.update(m);
  }

  update(d) {
    // A move after a guessed time out: the guess was wrong (just lag), so the game is back on.
    if (this.guessed && d.lm && d.fen !== this.fen) { this.guessed = false; this.status = 'started'; this.winner = null; this.pending = []; this.markWinner(); }
    if (typeof d.wc === 'number') {
      if (this.clock && (d.wc > this.clock.wc + 0.05 || d.bc > this.clock.bc + 0.05)) this.incSeen = true;
      this.clock = { wc: d.wc, bc: d.bc, at: performance.now() };
    }
    // Effects only for a move played on the board as shown (not a jump to a later position, e.g. a TV switch).
    const effects = !!this.fen && !!d.lm && d.fen !== this.fen && followsFrom(this.fen, d.fen.includes(' ') ? d.fen : `${d.fen} w`, d.lm);
    this.setPosition(d.fen, d.lm, effects);
  }

  setPosition(fen, lm, effects) {
    if (!fen) return;
    this.releaseHeld();
    const turnKnown = fen.includes(' ');
    if (!turnKnown) fen += ' w';  // TV sometimes sends placement only (no castling field: see castleSides)
    const prev = this.fen;
    this.fen = fen;
    if (fen !== this.gameFens[this.gameFens.length - 1]) this.gameFens.push(fen);
    this.lastMove = lm || null;
    this.over = positionOver(fen, Chess, { turnKnown });   // mate, stalemate or a dead draw: no low-clock pulse from here on
    if (effects && this.fx) {
      const kingTo = lm.slice(2, 4), mover = boardFromFen(prev)[lm.slice(0, 2)];
      if (this.variant === 'kingOfTheHill' && mover?.toLowerCase() === 'k' && HILL.includes(kingTo)) {
        const color = mover === 'K' ? 'w' : 'b';
        this.fx.play({ type: 'move', from: lm.slice(0, 2), to: kingTo, color, piece: 'k' });
        this.fx.play({ type: 'hill', square: kingTo, winner: color });
        this.hillShown = true;
      } else {
        const events = limitPerGame(analyzeMove(prev, fen, lm, Chess, { earlier: this.fens }), this.seen);
        // Frozen pawns while the engine looks for zugzwang: wait for its answer, so only ZUGZWANG! shows if it's both.
        const frozen = turnKnown && this.canCheckZugzwang(fen) ? events.find((ev) => ev.type === 'frozen') : null;
        const now = events.filter((ev) => ev !== frozen);
        for (const ev of now) this.fx.play(ev);
        const msg = this.announceMove(prev, fen, lm, now);
        if (frozen) this.held = { ev: frozen, msg: { ...msg, events: [frozen], late: true } };
        if (turnKnown) this.checkZugzwang(fen);
      }
    }
    // Remember the run of positions that followed on move by move; a jump starts it over.
    this.fens = effects ? [...this.fens, prev].slice(-4) : [];
    this.render();
  }

  canCheckZugzwang(fen) {
    return !!this.source.tv && !this.zugShown && this.variant !== 'kingOfTheHill' && !this.over && zugzwangCandidate(boardFromFen(fen));
  }
  // It wasn't zugzwang (or the next move came first): show the frozen pawns that were waiting.
  releaseHeld(play = true) {
    const h = this.held;
    this.held = null;
    if (!h) return;
    if (play) this.fx?.play(h.ev);
    announce(h.msg);
  }

  // Lichess TV only: ask the engine whether the side to move is in zugzwang; show it if the position is still up.
  checkZugzwang(fen) {
    if (!this.canCheckZugzwang(fen)) return;
    const id = this.gameId;
    zugzwangCheck(fen).then((zug) => {
      if (!zug || this.zugShown || this.fen !== fen || this.gameId !== id || this.status !== 'started' || !this.fx) return;
      this.zugShown = true;
      this.held = null;
      const turn = fen.split(' ')[1];
      let squares = [];
      try { squares = [...new Set(new Chess(withoutCastling(fen)).moves({ verbose: true }).map((m) => m.to))]; } catch { /* no squares then */ }
      this.fx.play({ type: 'zugzwang', color: turn, square: kingSquare(fen, turn), squares, sub: `${turn === 'w' ? 'WHITE' : 'BLACK'} MUST MOVE` });
      const who = this.players[turn === 'w' ? 'white' : 'black']?.name;
      announce({ events: [{ type: 'zugzwang' }], where: who ? `${who} must move` : 'Must move', speed: this.speed, gameId: id });
    }).catch(() => {}).then(() => { if (this.fen === fen && this.gameId === id) this.releaseHeld(); });
  }

  // After a time out: if the flagged side was clearly winning on the board, follow up with an UPSET.
  checkUpset(flagged, winner) {
    const fen = this.fen, id = this.gameId;
    if (!fen || !fen.split(' ')[0] || this.variant === 'kingOfTheHill') return;
    const at = performance.now();
    upsetCheck(`${fen.split(' ')[0]} ${flagged} - - 0 1`, flagged).then((u) => {
      if (!u || this.gameId !== id || this.fen !== fen || this.status !== 'outoftime' || !this.fx) return;
      this.upsetTimer = setTimeout(() => {
        if (this.gameId !== id || this.status !== 'outoftime') return;
        this.fx.play({ type: 'upset', winner, square: kingSquare(fen, flagged), sub: u.sub });
        const who = this.players[flagged === 'w' ? 'white' : 'black']?.name;
        const msg = { events: [{ type: 'upset' }], where: `${who ? `${who} was` : 'Was'} ${u.sub.replace(/^(WHITE|BLACK) WAS /, '')}`, speed: this.speed, gameId: id };
        if (this.guessed) this.pending.push(msg); else announce(msg);
      }, Math.max(0, 3600 - (performance.now() - at)));   // after the time-out banner has had its moment
    }).catch(() => {});
  }

  playerNames() { return { white: this.players.white?.name || '', black: this.players.black?.name || '' }; }

  get speed() {
    const tvSpeed = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', classical: 'classical', ultraBullet: 'ultraBullet' }[this.source.tv];
    return this.tc ? speedOf(this.tc.limit, this.tc.increment) : tvSpeed;
  }

  // Tell Tactic Bingo (and the counts) about a live move: "23. Nd5 · name" when the FEN has a move number.
  announceMove(prev, fen, lm, events) {
    const mover = boardFromFen(prev)[lm.slice(0, 2)];
    const color = mover && mover === mover.toUpperCase() ? 'w' : 'b';
    let san = lm;
    const castle = events.find((e) => e.type === 'castle');
    if (castle) san = castle.kingTo[0] === 'g' ? 'O-O' : 'O-O-O';   // chess.js can't replay it without castling rights
    else try { san = new Chess(withoutCastling(prev).split(' ').length > 2 ? withoutCastling(prev) : `${prev.split(' ')[0]} ${color} - - 0 1`).move({ from: lm.slice(0, 2), to: lm.slice(2, 4), promotion: lm[4] }).san; } catch { /* keep uci */ }
    const full = Number(prev.split(' ')[5]);
    const label = full ? moveLabel((full - 1) * 2 + (color === 'w' ? 1 : 2), san) : san;
    const name = this.players[color === 'w' ? 'white' : 'black']?.name;
    const msg = { events, where: label + (name ? ` · ${name}` : ''), speed: this.speed, gameId: this.gameId, fen, players: this.playerNames() };
    announce(msg);
    return msg;
  }

  // guess: a time out the page called itself (guessTimeout); its bingo mark waits until it's confirmed.
  ended(status, winner, guess = false) {
    if (this.guessed) {
      // Lichess confirms (or corrects) a guessed time out: take its result, without replaying the animation.
      this.guessed = false; this.status = status; this.winner = winner || null;
      if (status === 'outoftime') this.pending.forEach((msg) => announce(msg));
      this.pending = [];
      this.markWinner();
      return;
    }
    if (this.status !== 'started') return;
    this.status = status;
    this.winner = winner || null;
    this.markWinner();
    if (!this.fx) return;
    this.fx.lowTime = 0;
    if (status === 'mate' || status === 'stalemate') return;  // shown from the position
    if (status === 'variantEnd' && this.variant === 'kingOfTheHill') {
      if (!this.hillShown) this.fx.play({ type: 'hill', square: HILL.find((sq) => boardFromFen(this.fen)[sq]?.toLowerCase() === 'k'), winner: winner === 'black' ? 'b' : 'w' });
      return;
    }
    const w = winner === 'white' ? 'w' : winner === 'black' ? 'b' : null;
    const sub = winner === 'white' ? 'WHITE WINS' : winner === 'black' ? 'BLACK WINS' : null;
    if (status === 'outoftime') {
      const flagged = w ? (w === 'w' ? 'b' : 'w') : this.turn()[0];
      this.fx.play({ type: 'timeout', winner: w, square: this.fen && kingSquare(this.fen, flagged), sub });
      if (w) this.checkUpset(flagged, w);
      const who = this.players[flagged === 'w' ? 'white' : 'black']?.name;
      const msg = { events: [{ type: 'timeout' }], where: who ? `${who} flagged` : 'Flag fell', speed: this.speed, gameId: this.gameId };
      if (guess) this.pending.push(msg); else announce(msg);
      return;
    }
    if (status === 'resign') {
      const loser = w === 'w' ? 'b' : 'w';
      this.fx.play({ type: 'resign', winner: w, square: w && this.fen ? kingSquare(this.fen, loser) : null, sub });
      const who = this.players[loser === 'w' ? 'white' : 'black']?.name;
      announce({ events: [{ type: 'resign' }], where: who ? `${who} resigned` : 'Resigned', speed: this.speed, gameId: this.gameId });
      return;
    }
    const text = { resign: 'RESIGNED', outoftime: 'TIME OUT', timeout: 'TIME OUT', draw: 'DRAW', aborted: 'ABORTED' }[status] || 'GAME OVER';
    this.fx.play({ type: status === 'draw' ? 'draw' : 'gameover', ...(status === 'draw' && { style: drawStyle(this.gameFens, Chess) }), winner: w, text, ...(status === 'resign' && { sub }), ...(this.fen && { kings: [kingSquare(this.fen, 'w'), kingSquare(this.fen, 'b')] }) });
    if (status === 'draw') announce({ events: [{ type: 'draw' }], where: 'Drawn', speed: this.speed, gameId: this.gameId });
  }

  click(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'flip') { this.flipped = !this.flipped; this.render(); }
    else if (b.dataset.act === 'back') this.onExit();
  }

  // ---------- rendering ----------
  turn() { return (this.fen?.split(' ')[1] || 'w') === 'w' ? 'white' : 'black'; }

  // Runs for the side to move; stops at the game's end, including a finished position before Lichess says so.
  // Lichess starts the clocks only once both players have made a move (each first move has its own ~30 s allowance).
  clockRunning(color) {
    return this.status === 'started' && this.turn() === color && !!this.fen && !!this.lastMove && !this.over && !this.hillShown && this.bothMoved();
  }

  // Has each side moved at least once? TV FENs often lack move numbers, so look for a piece off its starting square.
  // Once true it stays true for the game (a knight going out and back is still a game under way).
  bothMoved() {
    if (this.clocksOn) return true;
    const rows = (this.fen || '').split(' ')[0].split('/');
    const home = (r, want) => (rows[r] || '').replace(/\d/g, (n) => '.'.repeat(+n)) === want;
    const whiteHome = home(7, 'RNBQKBNR') && home(6, 'PPPPPPPP'), blackHome = home(0, 'rnbqkbnr') && home(1, 'pppppppp');
    return (this.clocksOn = rows.length === 8 && !whiteHome && !blackHome);
  }

  clockMs(color) {
    if (!this.clock) return null;
    if (this.status === 'outoftime' && this.winner && this.winner !== color) return 0;   // the flag fell
    const base = (color === 'white' ? this.clock.wc : this.clock.bc) * 1000;
    const running = this.clockRunning(color);
    return running ? base - (performance.now() - this.clock.at) : base;
  }

  // The winner's name goes green once the game is over (and back to normal when the next game starts).
  markWinner() {
    const bottom = this.orientation, top = bottom === 'white' ? 'black' : 'white';
    for (const [pos, color] of [['top', top], ['bottom', bottom]]) {
      this.root.querySelector(`.player.${pos}`)?.classList.toggle('won', this.status !== 'started' && !!this.winner && this.winner === color);
    }
  }

  playerHtml(color) {
    const p = this.players[color] || {};
    const title = p.title ? `<span class="title">${esc(p.title)}</span> ` : '';
    const rating = p.rating ? `<span class="rating">${p.rating}</span>` : '';
    return `<div class="who"><span class="dot ${color}"></span>${title}<span class="name">${esc(p.name || '…')}</span>${rating}${materialHtml(this.fen, color)}</div><div class="clock" data-color="${color}">–</div>`;
  }

  // Lichess doesn't always tell TV viewers that a flag fell. If the player to move has been at 0:00 for 1.5 seconds
  // with no move coming in, and the other player still has at least a second, call it a time out ourselves. Not
  // before both players have moved (the clocks aren't running), and 1.5 s rather than 1 s for Lichess's lag
  // allowance and a late feed. Its bingo mark and counts wait until Lichess confirms or the next game starts.
  guessTimeout() {
    if (this.status !== 'started' || !this.lastMove || this.over || this.hillShown) return;
    const mover = this.turn(), other = mover === 'white' ? 'black' : 'white';
    const left = this.clockMs(mover), spare = this.clockMs(other);
    if (left == null || spare == null || left > -1500 || spare < 1000 || !this.bothMoved()) return;
    this.ended('outoftime', other, true);
    this.guessed = true;
    this.render();
  }

  renderClocks() {
    this.guessTimeout();
    const speed = this.speed;
    const low = lowClockMs(speed);
    for (const el of this.root.querySelectorAll('.clock')) {
      const c = el.dataset.color, ms = this.clockMs(c);
      const txt = fmtClock(ms);
      if (el.textContent !== txt) el.textContent = txt;   // unchanged: no repaint
      const running = this.clockRunning(c);
      el.classList.toggle('running', running);
      el.classList.toggle('low', ms != null && ms <= low);
    }
    // No side is "mine" here (see watchLowLevel for when it pulses).
    if (this.fx) {
      // Off once the game is over: an end message, a finished position, a king on the hill or a flag at 0:00.
      const flagged = (this.clockMs(this.turn()) ?? 1) <= 0;
      const live = this.status === 'started' && !!this.lastMove && !this.over && !this.hillShown && !flagged;
      this.fx.lowTime = live ? watchLowLevel(this.clockMs('white'), this.clockMs('black'), this.turn(), speed, this.tc?.increment ?? (this.incSeen ? 1 : 0)) : 0;
      // Time scramble: both clocks under the low-clock line (5s in bullet, 3s in UltraBullet), once a game. A game that starts with
      // almost no time (3+1) gets it right away, on purpose.
      const wMs = this.clockMs('white'), bMs = this.clockMs('black');
      if (live && !this.seen.scramble && wMs != null && bMs != null && wMs > 0 && bMs > 0 && Math.max(wMs, bMs) <= low) {
        this.seen.scramble = true;
        this.fx.play({ type: 'scramble', sub: `${fmtClock(wMs)} – ${fmtClock(bMs)}` });
        announce({ events: [{ type: 'scramble' }], where: 'Both clocks low', speed, gameId: this.gameId });
      }
    }
  }

  render() {
    if (this.fen) {
      this.board.set({ chess: positionFrom(this.fen), orientation: this.orientation, lastMove: this.lastMove, movable: null, hill: this.variant === 'kingOfTheHill' });
    }
    const bottom = this.orientation, top = bottom === 'white' ? 'black' : 'white';
    this.root.querySelector('.player.top').innerHTML = this.playerHtml(top);
    this.root.querySelector('.player.bottom').innerHTML = this.playerHtml(bottom);
    this.markWinner();
    this.renderClocks();

    const src = this.source.tv ? `Lichess TV · ${esc(TV_NAMES[this.source.tv] || this.source.tv)} · live` : 'Watching · 3 moves behind (Lichess delays other people\'s live games)';
    let status = !this.fen ? 'Connecting…' : this.status === 'started' ? `${this.turn() === 'white' ? 'White' : 'Black'} to move` : [END[this.status] || this.status, this.winner ? `${this.winner === 'white' ? 'White' : 'Black'} wins` : ''].filter(Boolean).join(' · ');
    if (this.source.tv && this.status !== 'started') status += ' · next game soon';
    this.root.querySelector('.status-line').innerHTML = `<div class="status">${esc(status)}</div><div class="info">${src}</div>${this.error ? `<div class="error">${esc(this.error)}</div>` : ''}`;
    const link = this.gameId ? `<a class="button ghost" href="https://lichess.org/${esc(this.gameId)}" target="_blank" rel="noopener">Open on Lichess</a>` : '';
    this.root.querySelector('.actions').innerHTML = `<button data-act="back">Back</button><button data-act="flip" class="ghost">Flip board</button>${link}`;
  }
}

export const TV_NAMES = {
  best: 'Top rated', bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical',
  ultraBullet: 'UltraBullet', kingOfTheHill: 'King of the Hill', chess960: 'Chess960',
};
