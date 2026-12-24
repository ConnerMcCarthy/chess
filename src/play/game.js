// One live game: streams state from Lichess, renders board/clocks/moves, sends moves, fires effects.
import { Chess } from 'chess.js';
import { analyzeMove, drawStyle, kingSquare, lowClockMs, lowTimeLevel, noLowPulse } from '../events.js';
import { limitPerGame } from '../moments.js';
import { Chess960 } from '../chess960.js';

// Tabs of this site tell each other which game they're following (see GameView.connect).
const TAB = Math.random().toString(36).slice(2);
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('chess-game') : { postMessage() {}, addEventListener() {} };
const views = new Set();
tabs.addEventListener('message', (e) => {
  const m = e.data;
  if (m?.type !== 'own' || m.tab === TAB) return;
  for (const v of views) if (v.id === m.id && v.abort && !v.elsewhere) v.stepAside();
});
import { Board } from './board.js';
import { announce, materialHtml, moveLabel } from './live.js';
import { upsetCheck } from './judge.js';

const END_TEXT = {
  mate: 'Checkmate', resign: 'Resignation', stalemate: 'Stalemate', timeout: 'Opponent left', draw: 'Draw',
  outoftime: 'Time out', aborted: 'Game aborted', noStart: 'Game aborted', insufficientMaterialClaim: 'Draw',
  variantEnd: 'King reached the hill', cheat: 'Game over', unknownFinish: 'Game over',
};
// A move with one of these is a post-game highlight; the checkmate comes last.
const TACTICS = new Set(['checkmate', 'octopus', 'fork', 'pin', 'skewer', 'discovered', 'doublecheck', 'trappedQueen', 'uncastled', 'pinAttack']);
const HL_DELAY = 4000, HL_STEP = 3300, HL_MATE = 4500;
const BANNER = { resign: 'RESIGNED', outoftime: 'TIME OUT', timeout: 'TIME OUT', draw: 'DRAW', aborted: 'ABORTED', noStart: 'ABORTED' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtClock = (ms) => {
  if (ms == null) return '–';
  ms = Math.max(0, ms);
  const s = ms / 1000;
  if (s < 10) return `0:0${s.toFixed(1)}`;
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
};

export class GameView {
  // demo: a scripted test game (src/play/testgame.js): watch only, no game buttons.
  constructor(root, { api, me, fx, onExit, onRematch, demo = false }) {
    this.root = root;
    this.demo = demo;
    views.add(this);
    this.api = api;
    this.me = me;                // { id, username }
    this.fx = fx;
    this.onExit = onExit;
    this.onRematch = onRematch;
    this.abort = null;
    this.tick = null;
  }

  // ---------- lifecycle ----------
  async open(id) {
    this.close();
    this.closed = false;
    this.id = id;
    this.full = null;
    this.chess = new Chess();   // replaced once the game's variant and start position are known
    this.moves = [];             // moves shown on the board (may include our optimistic move)
    this.befores = [];           // the position before each of those moves (FENs), for sacrifices
    this.seen = {};              // moments shown this game, for repeat cooldowns (moments.js COOLDOWN)
    this.status = 'started';
    this.winner = null;
    this.clock = null;           // { wtime, btime, at }
    this.drawOffer = null;       // 'white' | 'black'
    this.firstMove = null;       // { ms, at }: countdown to the abort when nobody makes their first move
    this.gone = null;            // { claimWinInSeconds }
    this.confirmResign = false;
    this.hillShown = false;
    this.highlights = [];        // after the game: [{ fen, uci, events }] for every move that made a tactic
    this.hl = null;              // while highlights play: { i }
    this.view = null;            // replay: number of moves shown when looking back at an earlier position; null = live
    this.error = '';
    this.root.innerHTML = this.template();
    this.board = new Board(this.root.querySelector('.board-host'), { onMove: (uci) => this.userMove(uci) });
    this.fx.getBoard = () => this.board.rect();
    this.root.addEventListener('click', this.onClick = (e) => this.clickAction(e));
    addEventListener('keydown', this.onKey = (e) => this.key(e));
    this.tick = setInterval(() => this.renderClocks(), 100);
    this.retryMs = 1000;
    this.connect();
  }

  // Open (or reopen) the game stream without touching the screen.
  // Lichess allows one stream per game per browser: opening a second one closes the first. So when another
  // tab or window of this site opens the same game, this one steps aside instead of fighting over it.
  async connect() {
    const id = this.id;
    clearTimeout(this.retry);
    this.elsewhere = false;
    tabs.postMessage({ type: 'own', id, tab: TAB });
    const ctl = (this.abort = new AbortController());
    const started = Date.now();
    try {
      await this.api.stream(`/api/board/game/stream/${encodeURIComponent(id)}`, (m) => { this.reconnecting = false; this.onMsg(m); }, { signal: ctl.signal });
    } catch (e) {
      if (e.name === 'AbortError' || this.abort !== ctl) return;
      if (this.full && this.status === 'started' && !(e.status >= 400 && e.status < 500)) {
        this.scheduleReconnect(ctl, started);   // network hiccup during a game: keep trying
        return;
      }
      this.error = e.status === 404 || e.status === 400
        ? 'Lichess won\'t stream this game here. It may have ended, or it may be a lobby blitz/bullet game (the API only allows rapid and slower, or challenges).'
        : `Lost connection to the game: ${e.message}`;
      this.renderPanel();
      return;
    }
    // Stream closed by Lichess: normally the game ended. If not, reconnect quietly (the board stays).
    if (this.abort === ctl && this.status === 'started' && !this.elsewhere) this.scheduleReconnect(ctl, started);
  }

  scheduleReconnect(ctl, started) {
    // Back off if the stream keeps closing right away; reset once a connection lasted a while.
    this.retryMs = Date.now() - started > 15000 ? 1000 : Math.min(15000, (this.retryMs || 1000) * 2);
    this.reconnecting = true;
    this.renderPanel();
    this.retry = setTimeout(() => this.abort === ctl && !this.elsewhere && this.connect(), this.retryMs);
  }

  // Another tab took this game over.
  stepAside() {
    this.elsewhere = true;
    this.reconnecting = false;
    clearTimeout(this.retry);
    this.abort?.abort();
    this.renderPanel();
  }

  close() {
    this.abort?.abort();
    this.abort = null;
    clearTimeout(this.retry);
    this.elsewhere = false;
    this.reconnecting = false;
    clearInterval(this.tick);
    clearTimeout(this.hlTimer);
    clearTimeout(this.upsetTimer);
    this.hl = null;
    this.closed = true;
    if (this.onClick) this.root.removeEventListener('click', this.onClick);
    if (this.onKey) removeEventListener('keydown', this.onKey);
    this.fx.lowTime = 0;
    this.fx.getBoard = () => ({ x: -9999, y: -9999, size: 1 });
  }

  get is960() { return this.full?.variant?.key === 'chess960'; }

  // Chess960 needs its own castling rules (src/chess960.js); everything else is plain chess.js.
  newPosition() {
    return this.is960 ? new Chess960(Chess, this.initialFen) : new Chess(this.initialFen);
  }

  get isHill() { return this.full?.variant?.key === 'kingOfTheHill'; }

  get myColor() {
    if (!this.full) return null;
    if (this.full.white?.id === this.me.id) return 'white';
    if (this.full.black?.id === this.me.id) return 'black';
    return null;
  }

  // ---------- incoming ----------
  onMsg(m) {
    if (m.type === 'gameFull') {
      const reconnect = !!this.full;   // after a reconnect: play any missed moves (with effects) and notice a game end
      this.full = m;
      this.initialFen = !m.initialFen || m.initialFen === 'startpos' ? undefined : m.initialFen;
      this.applyState(m.state, !reconnect);
    } else if (m.type === 'gameState') {
      this.applyState(m, false);
    } else if (m.type === 'opponentGone') {
      this.gone = m.gone ? { claimWinInSeconds: m.claimWinInSeconds, at: Date.now() } : null;
      this.renderPanel();
    }
  }

  applyState(st, initial) {
    const server = (st.moves || '').split(' ').filter(Boolean);
    const wasStarted = this.status === 'started';
    this.status = st.status;
    this.winner = st.winner || null;
    this.clock = { wtime: st.wtime, btime: st.btime, at: performance.now() };
    // Lobby games: how long the side to move has for its first move before Lichess aborts the game.
    const ex = st.expiration;
    this.firstMove = ex ? { ms: ex.millisToMove - ex.idleMillis, at: performance.now() } : null;
    this.drawOffer = st.wdraw ? 'white' : st.bdraw ? 'black' : null;

    // A new move (or a takeback) while looking back: return to the live position, as on Lichess.
    if (server.join(' ') !== this.moves.join(' ')) this.view = null;
    const prefixMatches = this.moves.every((mv, i) => server[i] === mv);
    if (initial || !prefixMatches || server.length < this.moves.length) {
      // First load, takeback, or our optimistic move was rejected: rebuild quietly.
      this.rebuild(server);
    } else {
      for (const uci of server.slice(this.moves.length)) this.playMove(uci, true);
    }
    // Finished game: find its tactics for the highlights (played automatically only when we saw it end).
    if (this.status !== 'started' && (initial || wasStarted)) this.highlights = this.collectHighlights();
    this.renderBoard();
    this.renderPanel();
    if (!initial && wasStarted && this.status !== 'started') this.gameEnded();
  }

  rebuild(moves) {
    this.chess = this.newPosition();
    this.moves = [];
    this.befores = [];
    for (const uci of moves) if (!this.playMove(uci, false)) break;
  }

  // Play a Lichess UCI move on a position; returns the chess.js move, or null if illegal.
  applyUci(chess, uci) {
    const from = uci.slice(0, 2);
    let to = uci.slice(2, 4);
    const piece = chess.get(from), target = chess.get(to);
    // Standard chess: Lichess may send castling as king-takes-rook (e1h1); chess.js wants e1g1.
    // Chess960 keeps king-takes-rook: that's how Chess960 here (and Lichess) spells castling.
    if (!this.is960 && piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) to = (to[0] > from[0] ? 'g' : 'c') + from[1];
    try { return chess.move({ from, to, promotion: uci[4] }); } catch { return null; }
  }

  // Apply a UCI move to the local position; fire effects if asked. Returns false if illegal.
  playMove(uci, effects) {
    const before = this.chess.fen();
    const m = this.applyUci(this.chess, uci);
    if (!m) return false;
    this.moves.push(uci);
    const earlier = this.befores.slice(-3);
    this.befores.push(before);
    if (effects) {
      if (this.isHill && m.piece === 'k' && ['d4', 'e4', 'd5', 'e5'].includes(m.to)) {
        // King of the Hill win: show it right away instead of waiting for Lichess's game-over message.
        this.hillShown = true;
        this.fx.play({ type: 'move', from: m.from, to: m.to, color: m.color, piece: 'k' });
        this.fx.play({ type: 'hill', square: m.to, winner: m.color });
      } else {
        const events = limitPerGame(analyzeMove(before, this.chess.fen(), m.from + m.to + (m.promotion || ''), Chess, { earlier }), this.seen);
        for (const ev of events) this.fx.play(ev);
        const who = this.full?.[m.color === 'w' ? 'white' : 'black'];
        const name = who?.aiLevel ? `AI level ${who.aiLevel}` : who?.name || '';
        announce({ events, where: moveLabel(this.moves.length, m.san) + (name ? ` · ${name}` : ''), speed: this.full?.speed, gameId: this.id, demo: !!this.demo });
      }
    }
    return true;
  }

  // ---------- outgoing ----------
  async userMove(uci) {
    if (this.status !== 'started' || this.view !== null) return;
    // Show it immediately (with effects), then tell Lichess.
    if (!this.playMove(uci, true)) return;
    this.renderBoard();
    this.renderPanel();
    try {
      await this.api.move(this.id, uci);
      this.error = '';
    } catch (e) {
      this.error = `Move not accepted: ${e.message}`;
      // The next gameState will resync; if none comes, rebuild without the move now.
      this.rebuild(this.moves.slice(0, -1));
      this.renderBoard();
      this.renderPanel();
    }
  }

  async clickAction(e) {
    const ply = e.target.closest('[data-ply]');
    if (ply) { this.goto(Number(ply.dataset.ply)); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (this.demo && act === 'rematch') { this.onRematch(); return; }   // starts the next test game on this screen
    if (act === 'here') { this.error = ''; this.connect(); this.renderPanel(); return; }
    const run = async (fn) => {
      try { await fn(); this.error = ''; } catch (err) { this.error = err.message; }
      this.renderPanel();
    };
    if (act === 'resign') {
      if (!this.confirmResign) { this.confirmResign = true; this.renderPanel(); setTimeout(() => { this.confirmResign = false; this.renderPanel(); }, 3000); return; }
      this.confirmResign = false;
      await run(() => this.api.resign(this.id));
    } else if (act === 'abort') await run(() => this.api.abort(this.id));
    else if (act === 'draw') await run(() => this.api.draw(this.id, true));
    else if (act === 'draw-no') await run(() => this.api.draw(this.id, false));
    else if (act === 'claim') await run(() => this.api.claimVictory(this.id));
    else if (act === 'nav') {
      const cur = this.view ?? this.moves.length;
      this.goto({ first: 0, prev: cur - 1, next: cur + 1, last: this.moves.length }[b.dataset.to]);
    }
    else if (act === 'hl-play') this.startHighlights();
    else if (act === 'hl-stop') this.stopHighlights();
    else if (act === 'flip') { this.flipped = !this.flipped; this.renderBoard(true); this.renderPlayers(); }
    else if (act === 'home') this.onExit();
    else if (act === 'pgn') {
      await navigator.clipboard.writeText(this.pgn());
      this.pgnCopied = true; this.renderPanel();
      setTimeout(() => { this.pgnCopied = false; this.renderPanel(); }, 2000);
    }
    else if (act === 'rematch') await run(() => this.onRematch(this.full, this.myColor));
  }

  gameEnded() {
    this.renderPlayers();
    this.fx.lowTime = 0;
    clearTimeout(this.hlTimer);
    // Not when the mate just shown is the only one: that would only repeat it.
    if (this.highlights.some((h) => !h.mate)) this.hlTimer = setTimeout(() => this.startHighlights(), HL_DELAY);
    if (this.status === 'mate' || this.status === 'stalemate') return;  // shown from the position already
    if (this.status === 'variantEnd' && this.isHill) {
      if (!this.hillShown) {
        const kingSq = ['d4', 'e4', 'd5', 'e5'].find((sq) => this.chess.get(sq)?.type === 'k');
        this.fx.play({ type: 'hill', square: kingSq, winner: this.winner === 'black' ? 'b' : 'w' });
      }
      return;
    }
    const w = this.winner === 'white' ? 'w' : this.winner === 'black' ? 'b' : null;
    let text = BANNER[this.status] || 'GAME OVER';
    if (this.winner && this.myColor) text = this.winner === this.myColor ? 'VICTORY' : text;
    const sub = this.winner === 'white' ? 'WHITE WINS' : this.winner === 'black' ? 'BLACK WINS' : null;
    if (this.status === 'outoftime') {
      // The flagged side: the loser, or (a draw on time against bare material) whoever was to move.
      const flagged = w ? (w === 'w' ? 'b' : 'w') : this.chess.turn();
      this.fx.play({ type: 'timeout', winner: w, square: kingSquare(this.chess.fen(), flagged), text: text === BANNER.outoftime ? 'TIME OUT!' : text, sub });
      // Winning on the board but out of time: an UPSET, once the time-out banner has had its moment. (The game is
      // over, so asking the engine is fine.)
      if (w && !this.isHill) {
        const fen = this.chess.fen(), id = this.id, at = performance.now();
        upsetCheck(`${fen.split(' ')[0]} ${flagged} - - 0 1`, flagged, this.is960 ? 'chess960' : 'standard').then((u) => {
          if (!u || this.id !== id || this.closed) return;
          this.upsetTimer = setTimeout(() => {
            this.fx.play({ type: 'upset', winner: w, square: kingSquare(fen, flagged), sub: u.sub });
            const who = this.full?.[flagged === 'w' ? 'white' : 'black']?.name;
            announce({ events: [{ type: 'upset' }], where: `${who ? `${who} was` : 'Was'} ${u.sub.replace(/^(WHITE|BLACK) WAS /, '')}`, speed: this.full?.speed, gameId: id, demo: !!this.demo });
          }, Math.max(0, 3600 - (performance.now() - at)));
        }).catch(() => {});
      }
      const who = this.full?.[flagged === 'w' ? 'white' : 'black'];
      announce({ events: [{ type: 'timeout' }], where: who?.name ? `${who.name} flagged` : 'Flag fell', speed: this.full?.speed, gameId: this.id, demo: !!this.demo });
      return;
    }
    if (this.status === 'resign') {
      this.fx.play({ type: 'resign', winner: w, text, square: w ? kingSquare(this.chess.fen(), w === 'w' ? 'b' : 'w') : null, sub });
      const who = w && this.full?.[w === 'w' ? 'black' : 'white']?.name;
      announce({ events: [{ type: 'resign' }], where: who ? `${who} resigned` : 'Resigned', speed: this.full?.speed, gameId: this.id, demo: !!this.demo });
      return;
    }
    this.fx.play({ type: this.status === 'draw' ? 'draw' : 'gameover', ...(this.status === 'draw' && { style: drawStyle([...this.befores, this.chess.fen()], Chess) }), winner: w, text, ...(this.status === 'resign' && { sub }), kings: [kingSquare(this.chess.fen(), 'w'), kingSquare(this.chess.fen(), 'b')] });
    if (this.status === 'draw') announce({ events: [{ type: 'draw' }], where: 'Drawn', speed: this.full?.speed, gameId: this.id, demo: !!this.demo });
  }

  // ---------- replay ----------
  // The position after the first n moves (fresh each time: moves are few and this only runs on a click or key).
  positionAt(n) {
    const chess = this.newPosition();
    for (const uci of this.moves.slice(0, n)) if (!this.applyUci(chess, uci)) break;
    return chess;
  }

  // Show the position after n moves; the last one is the live game. Stepping forward one move replays its effects.
  goto(n) {
    this.stopHighlights();
    const cur = this.view ?? this.moves.length;
    n = Math.max(0, Math.min(this.moves.length, n));
    if (n === cur) return;
    this.view = n === this.moves.length ? null : n;
    if (n !== cur + 1) this.fx.trade = null;
    this.fx.clear();   // effects still running belong to the position we're leaving
    this.renderBoard();
    this.renderPanel();
    if (n === cur + 1) {
      const pos = this.positionAt(n - 1), beforeFen = pos.fen(), m = this.applyUci(pos, this.moves[n - 1]);
      if (m) for (const ev of analyzeMove(beforeFen, pos.fen(), m.from + m.to + (m.promotion || ''), Chess, { earlier: this.befores.slice(Math.max(0, n - 4), n - 1) })) this.fx.play(ev);
    }
  }

  // "12. Nf3" or "12… Nc6" for the move that makes ply n.
  plyName(n) {
    const startNo = this.initialFen ? Number(this.initialFen.split(' ')[5]) || 1 : 1;
    const k = n - 1 + (this.initialFen && this.initialFen.split(' ')[1] === 'b' ? 1 : 0);
    return `${startNo + Math.floor(k / 2)}${k % 2 ? '…' : '.'} ${this.chess.history()[n - 1] || ''}`;
  }

  key(e) {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
    const cur = this.view ?? this.moves.length;
    if (e.key === 'ArrowLeft') this.goto(cur - 1);
    else if (e.key === 'ArrowRight') this.goto(cur + 1);
    else if (e.key === 'ArrowUp' || e.key === 'Home') this.goto(0);
    else if (e.key === 'ArrowDown' || e.key === 'End') this.goto(this.moves.length);
    else return;
    e.preventDefault();
  }

  // ---------- highlights ----------
  // Replay the game's moves (the only thing taken from Lichess) and run our own tactic detection on each,
  // for both sides and every tactic type, whether or not the effect showed during the game. Each keeps all of its
  // move's events, so it looks and sounds as it did live (only Never play f3 stays out: once per bingo card).
  collectHighlights() {
    const chess = this.newPosition(), out = [], fens = [];
    for (const uci of this.moves) {
      const before = chess.fen();
      const m = this.applyUci(chess, uci);
      if (!m) break;
      const events = analyzeMove(before, chess.fen(), m.from + m.to + (m.promotion || ''), Chess, { earlier: fens.slice(-3) }).filter((e) => e.type !== 'fThree');
      fens.push(before);
      if (events.some((e) => TACTICS.has(e.type))) out.push({ fen: chess.fen(), uci, events, mate: events.some((e) => e.type === 'checkmate') });
    }
    return out;
  }

  startHighlights() {
    clearTimeout(this.hlTimer);
    if (!this.highlights.length || this.status === 'started') return;
    this.view = null;
    this.showHighlight(0);
  }

  // Jump to the position right after the move, with the move highlighted, play its effects, then move on.
  showHighlight(i) {
    if (i >= this.highlights.length) { this.stopHighlights(); return; }
    this.hl = { i };
    const h = this.highlights[i];
    this.renderBoard();
    this.renderPanel();
    this.fx.trade = null;   // a queen trade from an earlier highlight
    for (const ev of h.events) this.fx.play(ev);
    this.hlTimer = setTimeout(() => this.showHighlight(i + 1), h.mate ? HL_MATE : HL_STEP);
  }

  // Back to the final position.
  stopHighlights() {
    clearTimeout(this.hlTimer);
    if (!this.hl) return;
    this.hl = null;
    this.renderBoard();
    this.renderPanel();
  }

  // PGN for Hill Lab's Import PGN (Lichess-style headers, including the variant).
  pgn() {
    const f = this.full || {};
    const name = (p) => (p?.aiLevel ? `Lichess AI level ${p.aiLevel}` : p?.name || p?.id || '?');
    const result = this.winner === 'white' ? '1-0' : this.winner === 'black' ? '0-1' : this.status === 'started' ? '*' : '1/2-1/2';
    const date = new Date(f.createdAt || Date.now()).toISOString().slice(0, 10).replace(/-/g, '.');
    const tags = [
      ['Event', `${f.rated ? 'Rated' : 'Casual'} ${f.variant?.name || 'Standard'} game`], ['Site', `https://lichess.org/${f.id || this.id}`],
      ['Date', date], ['White', name(f.white)], ['Black', name(f.black)], ['Result', result],
      ['Variant', f.variant?.name || 'Standard'],
    ];
    if (this.initialFen) tags.push(['SetUp', '1'], ['FEN', this.initialFen]);
    if (f.clock) tags.push(['TimeControl', `${f.clock.initial / 1000}+${f.clock.increment / 1000}`]);
    const hist = this.chess.history();
    const body = hist.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ');
    return `${tags.map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n')}\n\n${body} ${result}\n`;
  }

  // ---------- rendering ----------
  template() {
    return `
      <div class="game">
        <div class="board-col">
          <div class="player top"></div>
          <div class="board-wrap"><div class="board-host"></div></div>
          <div class="player bottom"></div>
        </div>
        <aside class="side">
          <div class="status-line"></div>
          <div class="actions"></div>
          <div class="moves-box">
            <ol class="movelist"></ol>
            <div class="game-nav"></div>
          </div>
        </aside>
      </div>`;
  }

  get orientation() {
    const base = this.myColor || 'white';
    return this.flipped ? (base === 'white' ? 'black' : 'white') : base;
  }

  renderBoard() {
    const mine = this.status === 'started' && !this.demo ? this.myColor : null;
    const h = this.hl && this.highlights[this.hl.i];
    if (h) {
      const pos = this.is960 ? new Chess960(Chess, h.fen) : new Chess(h.fen);
      this.board.set({ chess: pos, orientation: this.orientation, lastMove: h.uci, movable: null, hill: this.isHill });
    } else if (this.view !== null) {
      this.board.set({ chess: this.positionAt(this.view), orientation: this.orientation, lastMove: this.moves[this.view - 1], movable: null, hill: this.isHill });
    } else {
      this.board.set({ chess: this.chess, orientation: this.orientation, lastMove: this.moves.at(-1), movable: mine, hill: this.isHill });
    }
    this.renderPlayers();
  }

  playerHtml(color) {
    const p = this.full?.[color] || {};
    const name = p.aiLevel ? `Lichess AI · level ${p.aiLevel}` : p.name || p.id || '…';
    const title = p.title ? `<span class="title">${esc(p.title)}</span> ` : '';
    const rating = p.rating ? `<span class="rating">${p.rating}${p.provisional ? '?' : ''}</span>` : '';
    return `<div class="who"><span class="dot ${color}"></span>${title}<span class="name">${esc(name)}</span>${rating}${materialHtml(this.shownFen(), color)}</div><span class="first-move" data-color="${color}" hidden></span><div class="clock" data-color="${color}">–</div>`;
  }

  // The position on the board right now: a highlight, a replayed move, or the live game.
  shownFen() {
    const h = this.hl && this.highlights[this.hl.i];
    if (h) return h.fen;
    try { return this.view !== null ? this.positionAt(this.view).fen() : this.chess.fen(); } catch { return null; }
  }

  renderPlayers() {
    const bottom = this.orientation, top = bottom === 'white' ? 'black' : 'white';
    this.root.querySelector('.player.top').innerHTML = this.playerHtml(top);
    this.root.querySelector('.player.bottom').innerHTML = this.playerHtml(bottom);
    // The winner's name goes green once the game is over.
    for (const [pos, color] of [['top', top], ['bottom', bottom]]) {
      this.root.querySelector(`.player.${pos}`).classList.toggle('won', !!this.winner && this.status !== 'started' && this.winner === color);
    }
    this.renderClocks();
  }

  clockMs(color) {
    if (!this.clock) return null;
    const base = color === 'white' ? this.clock.wtime : this.clock.btime;
    return this.clockRunning(color) ? base - (performance.now() - this.clock.at) : base;
  }

  // A clock runs for the side to move once both have moved, and stops the moment the game ends: on Lichess's
  // end message, or already on the final move when the position itself ends it (mate, stalemate, dead draw).
  clockRunning(color) {
    return this.status === 'started' && this.moves.length >= 2 && this.chess.turn() === color[0] && !this.chess.isGameOver();
  }

  // Seconds left for `color` to make its first move before Lichess aborts the game, or null.
  firstMoveLeft(color) {
    if (!this.firstMove || this.status !== 'started' || this.moves.length >= 2 || this.chess.turn() !== color[0]) return null;
    return Math.max(0, Math.ceil((this.firstMove.ms - (performance.now() - this.firstMove.at)) / 1000));
  }

  renderFirstMove() {
    for (const el of this.root.querySelectorAll('.first-move')) {
      const left = this.firstMoveLeft(el.dataset.color);
      el.hidden = left === null;
      const txt = left === null ? '' : `Move in 0:${String(left).padStart(2, '0')}`;
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('low', left !== null && left <= 10);
    }
  }

  renderClocks() {
    this.renderFirstMove();
    if (!this.full?.clock && !this.clock) return;
    // Low clock by speed: 5s bullet / UltraBullet, 10s blitz, 30s rapid, 1 minute classical.
    const low = lowClockMs(this.full?.speed);
    for (const el of this.root.querySelectorAll('.clock')) {
      const c = el.dataset.color;
      const ms = this.clockMs(c);
      const txt = fmtClock(ms);
      if (el.textContent !== txt) el.textContent = txt;   // unchanged: no repaint
      const running = this.clockRunning(c);
      el.classList.toggle('running', running);
      el.classList.toggle('low', ms != null && ms <= low);
    }
    const mine = this.myColor ? this.clockMs(this.myColor) : null;
    // Off once the game is over: an end message, a finished position (mate, stalemate, draw) or a flag at 0:00.
    const toMove = this.chess.turn() === 'w' ? 'white' : 'black';
    const over = this.status !== 'started' || this.chess.isGameOver() || (this.clockMs(toMove) ?? 1) <= 0;
    this.fx.lowTime = !over && this.view === null && !noLowPulse(this.full?.speed, (this.full?.clock?.increment || 0) / 1000) ? lowTimeLevel(mine, low) : 0;
    // Time scramble: both clocks under the low-clock line, once a game (right away in a game that starts that low).
    const wMs = this.clockMs('white'), bMs = this.clockMs('black');
    if (!over && !this.seen.scramble && wMs != null && bMs != null && wMs > 0 && bMs > 0 && Math.max(wMs, bMs) <= low) {
      this.seen.scramble = true;
      this.fx.play({ type: 'scramble', sub: `${fmtClock(wMs)} – ${fmtClock(bMs)}` });
      announce({ events: [{ type: 'scramble' }], where: 'Both clocks low', speed: this.full?.speed, gameId: this.id, demo: !!this.demo });
    }
  }

  renderPanel() {
    const started = this.status === 'started';
    const my = this.myColor;
    let status;
    if (this.elsewhere) status = 'Open in another tab or window';
    else if (!this.full) status = 'Connecting…';
    else if (started) {
      const turn = this.chess.turn() === 'w' ? 'white' : 'black';
      status = my ? (turn === my ? 'Your move' : 'Waiting for opponent') : `${turn === 'white' ? 'White' : 'Black'} to move`;
      if (this.chess.inCheck()) status += ' · check';
    } else {
      const who = this.winner ? `${this.winner === 'white' ? 'White' : 'Black'} wins` : '';
      status = [END_TEXT[this.status] || this.status, who].filter(Boolean).join(' · ');
      if (my && this.winner) status = (this.winner === my ? 'You won · ' : 'You lost · ') + (END_TEXT[this.status] || this.status);
    }
    // The game mode, always spelled out: Standard · Rapid · 10+5 · Rated.
    const f = this.full;
    const mode = !f ? '' : `<div class="mode"><b>${esc(f.variant?.name || 'Standard')}</b>${[f.speed && f.speed[0].toUpperCase() + f.speed.slice(1), f.clock && `${f.clock.initial / 60000}+${f.clock.increment / 1000}`, f.rated ? 'Rated' : 'Casual'].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('')}</div>`;
    const info = this.demo ? `<div class="info">Test game · ${esc(this.demo)} · not on Lichess</div>` : '';
    this.root.querySelector('.status-line').innerHTML = `<div class="status">${esc(status)}</div>${mode}${info}${this.error ? `<div class="error">${esc(this.error)}</div>` : ''}${this.reconnecting && !this.elsewhere ? '<div class="info">Reconnecting to Lichess…</div>' : ''}${this.elsewhere ? '<div class="info">Lichess only lets one tab follow a game, so this one paused. <button data-act="here" class="primary small">Play here</button></div>' : ''}`;

    const btn = (act, label, cls = '') => `<button data-act="${act}" class="${cls}">${label}</button>`;
    const a = [];
    if (started && my && !this.demo) {
      if (this.moves.length < 2) a.push(btn('abort', 'Abort'));
      else a.push(btn('resign', this.confirmResign ? 'Click again to resign' : 'Resign', this.confirmResign ? 'danger' : ''));
      const oppColor = my === 'white' ? 'black' : 'white';
      if (this.drawOffer === oppColor) a.push(btn('draw', 'Accept draw', 'primary'), btn('draw-no', 'Decline'));
      else if (this.drawOffer === my) a.push('<span class="note">Draw offered</span>');
      else if (this.moves.length >= 2) a.push(btn('draw', 'Offer draw'));
      if (this.gone) {
        const left = Math.max(0, (this.gone.claimWinInSeconds || 0) - (Date.now() - this.gone.at) / 1000);
        a.push(left <= 0 ? btn('claim', 'Claim victory', 'primary') : `<span class="note">Opponent left · claim in ${Math.ceil(left)}s</span>`);
        if (left > 0) setTimeout(() => this.renderPanel(), 1000);
      }
    }
    if (!started) {
      if (my && this.full?.clock) a.push(btn('rematch', 'Rematch', 'primary'));
      if (!this.demo && this.full && this.moves.length) a.push(`<a class="button" href="https://lichess.org/${esc(this.id)}${my ? `/${my}` : ''}" target="_blank" rel="noopener">Analyze on Lichess</a>`);
      a.push(btn('home', this.demo ? 'Back to analysis' : 'New game'));
      if (this.hl) a.push(btn('hl-stop', `Highlight ${this.hl.i + 1} of ${this.highlights.length} · Stop`, 'primary'));
      else if (this.highlights.length) a.push(btn('hl-play', `▶ Highlights (${this.highlights.length})`));
      if (this.isHill && this.moves.length) a.push(btn('pgn', this.pgnCopied ? 'PGN copied' : 'Copy PGN'), __PUBLIC__ ? '' : '<a class="button" href="/hill/" target="_blank" rel="noopener">Open Hill Lab</a>');
    }
    a.push(btn('flip', 'Flip board', 'ghost'));
    this.root.querySelector('.actions').innerHTML = a.join('');

    // Move list in SAN, paired by move number.
    const hist = this.chess.history();
    const startNo = this.initialFen ? Number(this.initialFen.split(' ')[5]) || 1 : 1;
    const blackFirst = this.initialFen && this.initialFen.split(' ')[1] === 'b';
    // Each move is clickable: data-ply = number of moves played once it's on the board.
    const shown = this.view ?? hist.length;
    const mv = (i) => (i < hist.length ? `<span data-ply="${i + 1}" class="${i + 1 === shown ? 'cur' : ''}">${esc(hist[i])}</span>` : '<span></span>');
    const items = [];
    let i = 0, n = startNo;
    if (blackFirst && hist.length) { items.push(`<li value="${n}"><span>…</span>${mv(0)}</li>`); i = 1; n++; }
    for (; i < hist.length; i += 2, n++) items.push(`<li value="${n}">${mv(i)}${mv(i + 1)}</li>`);
    const list = this.root.querySelector('.movelist');
    list.innerHTML = items.join('');
    if (this.view === null) list.scrollTop = list.scrollHeight;
    else list.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });

    // ⏮ ◀ ▶ ⏭, and a way back to the game while looking at an earlier move.
    const nav = this.root.querySelector('.game-nav');
    const end = this.moves.length;
    const nb = (to, label, title, off) => `<button data-act="nav" data-to="${to}" title="${title}" ${off ? 'disabled' : ''}>${label}</button>`;
    nav.innerHTML = !end ? '' : nb('first', '⏮', 'First move (↑)', shown === 0) + nb('prev', '◀', 'Back (←)', shown === 0)
      + nb('next', '▶', 'Forward (→)', shown === end) + nb('last', '⏭', 'Latest move (↓)', shown === end)
      + (this.view !== null ? `<span class="note">${shown === 0 ? 'Start position' : `After ${esc(this.plyName(shown))}`}${started ? ' · <button data-act="nav" data-to="last" class="primary small">Back to game</button>' : ''}</span>` : '');
  }
}
