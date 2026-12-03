// One live game: streams state from Lichess, renders board/clocks/moves, sends moves, fires effects.
import { Chess } from 'chess.js';
import { analyzeMove } from '../events.js';
import { Board } from './board.js';

const END_TEXT = {
  mate: 'Checkmate', resign: 'Resignation', stalemate: 'Stalemate', timeout: 'Opponent left', draw: 'Draw',
  outoftime: 'Time out', aborted: 'Game aborted', noStart: 'Game aborted', insufficientMaterialClaim: 'Draw',
  variantEnd: 'King reached the hill', cheat: 'Game over', unknownFinish: 'Game over',
};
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
  constructor(root, { api, me, fx, onExit, onRematch }) {
    this.root = root;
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
    this.id = id;
    this.full = null;
    this.chess = new Chess();
    this.moves = [];             // moves shown on the board (may include our optimistic move)
    this.status = 'started';
    this.winner = null;
    this.clock = null;           // { wtime, btime, at }
    this.drawOffer = null;       // 'white' | 'black'
    this.gone = null;            // { claimWinInSeconds }
    this.confirmResign = false;
    this.hillShown = false;
    this.error = '';
    this.root.innerHTML = this.template();
    this.board = new Board(this.root.querySelector('.board-host'), { onMove: (uci) => this.userMove(uci) });
    this.fx.getBoard = () => this.board.rect();
    this.root.addEventListener('click', this.onClick = (e) => this.clickAction(e));
    this.tick = setInterval(() => this.renderClocks(), 100);

    const ctl = (this.abort = new AbortController());
    try {
      await this.api.stream(`/api/board/game/stream/${encodeURIComponent(id)}`, (m) => this.onMsg(m), { signal: ctl.signal });
    } catch (e) {
      if (e.name === 'AbortError') return;
      this.error = e.status === 404 || e.status === 400
        ? 'Lichess won\'t stream this game here. It may have ended, or it may be a lobby blitz/bullet game (the API only allows rapid and slower, or challenges).'
        : `Lost connection to the game: ${e.message}`;
      this.renderPanel();
      return;
    }
    // Stream closed by Lichess: normally the game ended. If not, reconnect.
    if (this.abort === ctl && this.status === 'started') setTimeout(() => this.abort === ctl && this.open(id), 1500);
  }

  close() {
    this.abort?.abort();
    this.abort = null;
    clearInterval(this.tick);
    if (this.onClick) this.root.removeEventListener('click', this.onClick);
    this.fx.lowTime = 0;
    this.fx.getBoard = () => ({ x: -9999, y: -9999, size: 1 });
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
      this.full = m;
      this.initialFen = !m.initialFen || m.initialFen === 'startpos' ? undefined : m.initialFen;
      this.applyState(m.state, true);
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
    this.drawOffer = st.wdraw ? 'white' : st.bdraw ? 'black' : null;

    const prefixMatches = this.moves.every((mv, i) => server[i] === mv);
    if (initial || !prefixMatches || server.length < this.moves.length) {
      // First load, takeback, or our optimistic move was rejected: rebuild quietly.
      this.rebuild(server);
    } else {
      for (const uci of server.slice(this.moves.length)) this.playMove(uci, true);
    }
    this.renderBoard();
    this.renderPanel();
    if (!initial && wasStarted && this.status !== 'started') this.gameEnded();
  }

  rebuild(moves) {
    this.chess = new Chess(this.initialFen);
    this.moves = [];
    for (const uci of moves) if (!this.playMove(uci, false)) break;
  }

  // Apply a UCI move to the local position; fire effects if asked. Returns false if illegal.
  playMove(uci, effects) {
    const before = this.chess.fen();
    let from = uci.slice(0, 2), to = uci.slice(2, 4);
    const piece = this.chess.get(from), target = this.chess.get(to);
    if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) to = (to[0] > from[0] ? 'g' : 'c') + from[1];
    let m;
    try { m = this.chess.move({ from, to, promotion: uci[4] }); } catch { return false; }
    this.moves.push(uci);
    if (effects) {
      if (this.isHill && m.piece === 'k' && ['d4', 'e4', 'd5', 'e5'].includes(m.to)) {
        // King of the Hill win: show it right away instead of waiting for Lichess's game-over message.
        this.hillShown = true;
        this.fx.play({ type: 'move', from: m.from, to: m.to, color: m.color, piece: 'k' });
        this.fx.play({ type: 'hill', square: m.to, winner: m.color });
      } else {
        for (const ev of analyzeMove(before, this.chess.fen(), m.from + m.to + (m.promotion || ''), Chess)) this.fx.play(ev);
      }
    }
    return true;
  }

  // ---------- outgoing ----------
  async userMove(uci) {
    if (this.status !== 'started') return;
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
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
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
    this.fx.lowTime = 0;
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
    this.fx.play({ type: this.status === 'draw' ? 'draw' : 'gameover', winner: w, text });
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
          <ol class="movelist"></ol>
        </aside>
      </div>`;
  }

  get orientation() {
    const base = this.myColor || 'white';
    return this.flipped ? (base === 'white' ? 'black' : 'white') : base;
  }

  renderBoard() {
    const mine = this.status === 'started' ? this.myColor : null;
    this.board.set({ chess: this.chess, orientation: this.orientation, lastMove: this.moves.at(-1), movable: mine, hill: this.isHill });
    this.renderPlayers();
  }

  playerHtml(color) {
    const p = this.full?.[color] || {};
    const name = p.aiLevel ? `Lichess AI · level ${p.aiLevel}` : p.name || p.id || '…';
    const title = p.title ? `<span class="title">${esc(p.title)}</span> ` : '';
    const rating = p.rating ? `<span class="rating">${p.rating}${p.provisional ? '?' : ''}</span>` : '';
    return `<div class="who"><span class="dot ${color}"></span>${title}<span class="name">${esc(name)}</span>${rating}</div><div class="clock" data-color="${color}">–</div>`;
  }

  renderPlayers() {
    const bottom = this.orientation, top = bottom === 'white' ? 'black' : 'white';
    this.root.querySelector('.player.top').innerHTML = this.playerHtml(top);
    this.root.querySelector('.player.bottom').innerHTML = this.playerHtml(bottom);
    this.renderClocks();
  }

  clockMs(color) {
    if (!this.clock) return null;
    const base = color === 'white' ? this.clock.wtime : this.clock.btime;
    const running = this.status === 'started' && this.moves.length >= 2 && this.chess.turn() === color[0];
    return running ? base - (performance.now() - this.clock.at) : base;
  }

  renderClocks() {
    if (!this.full?.clock && !this.clock) return;
    for (const el of this.root.querySelectorAll('.clock')) {
      const c = el.dataset.color;
      const ms = this.clockMs(c);
      el.textContent = fmtClock(ms);
      const running = this.status === 'started' && this.moves.length >= 2 && this.chess.turn() === c[0];
      el.classList.toggle('running', running);
      el.classList.toggle('low', ms != null && ms < 20000);
    }
    const mine = this.myColor ? this.clockMs(this.myColor) : null;
    this.fx.lowTime = this.status === 'started' && mine != null && mine <= 10000 ? Math.min(1, 1.15 - mine / 10000) : 0;
  }

  renderPanel() {
    const started = this.status === 'started';
    const my = this.myColor;
    let status;
    if (!this.full) status = 'Connecting…';
    else if (started) {
      const turn = this.chess.turn() === 'w' ? 'white' : 'black';
      status = my ? (turn === my ? 'Your move' : 'Waiting for opponent') : `${turn === 'white' ? 'White' : 'Black'} to move`;
      if (this.chess.inCheck()) status += ' · check';
    } else {
      const who = this.winner ? `${this.winner === 'white' ? 'White' : 'Black'} wins` : '';
      status = [END_TEXT[this.status] || this.status, who].filter(Boolean).join(' · ');
      if (my && this.winner) status = (this.winner === my ? 'You won · ' : 'You lost · ') + (END_TEXT[this.status] || this.status);
    }
    const variantName = this.full?.variant?.key && this.full.variant.key !== 'standard' ? `${esc(this.full.variant.name)} · ` : '';
    const info = this.full ? `${variantName}${esc(this.full.speed || '')} ${this.full.clock ? `${this.full.clock.initial / 60000}+${this.full.clock.increment / 1000}` : ''} ${this.full.rated ? '· rated' : '· casual'}` : '';
    this.root.querySelector('.status-line').innerHTML = `<div class="status">${esc(status)}</div><div class="info">${info}</div>${this.error ? `<div class="error">${esc(this.error)}</div>` : ''}`;

    const btn = (act, label, cls = '') => `<button data-act="${act}" class="${cls}">${label}</button>`;
    const a = [];
    if (started && my) {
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
      a.push(btn('home', 'New game'));
      if (this.isHill && this.moves.length) a.push(btn('pgn', this.pgnCopied ? 'PGN copied' : 'Copy PGN'), '<a class="button" href="/hill/" target="_blank" rel="noopener">Open Hill Lab</a>');
    }
    a.push(btn('flip', 'Flip board', 'ghost'));
    this.root.querySelector('.actions').innerHTML = a.join('');

    // Move list in SAN, paired by move number.
    const hist = this.chess.history();
    const startNo = this.initialFen ? Number(this.initialFen.split(' ')[5]) || 1 : 1;
    const blackFirst = this.initialFen && this.initialFen.split(' ')[1] === 'b';
    const items = [];
    let i = 0, n = startNo;
    if (blackFirst && hist.length) { items.push(`<li value="${n}"><span>…</span><span>${esc(hist[0])}</span></li>`); i = 1; n++; }
    for (; i < hist.length; i += 2, n++) items.push(`<li value="${n}"><span>${esc(hist[i])}</span><span>${esc(hist[i + 1] || '')}</span></li>`);
    const list = this.root.querySelector('.movelist');
    list.innerHTML = items.join('');
    list.scrollTop = list.scrollHeight;
  }
}
