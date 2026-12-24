// Analysis board: move pieces freely (both sides), with every effect firing, Fairy-Stockfish analysis, and
// one-click positions that set up each animation. Same layout as the game screen, so the OBS crop still fits.
// Fair play: the engine switches itself off while you have a Lichess game in progress.

import { Chess } from 'chess.js';
import { analyzeMove, boardFromFen } from '../events.js';
import { Chess960 } from '../chess960.js';
import { Board } from './board.js';
import { sharedEngine } from './engine.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const HILL = ['d4', 'e4', 'd5', 'e5'];
const VARIANTS = [['standard', 'Standard'], ['chess960', 'Chess960'], ['kingOfTheHill', 'King of the Hill']];
const SAVE = 'chess-analysis';

// One click: load the position, then play the move so its animation fires.
export const PRESETS = [
  { name: 'Capture', fen: 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', move: 'e4d5' },
  { name: 'Castle', fen: 'r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 1', move: 'e1g1' },
  { name: 'Long castle', fen: 'r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 1', move: 'e1c1' },
  { name: 'En passant', fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', move: 'e5d6' },
  { name: 'Promotion', fen: '8/P5k1/8/8/8/8/6K1/8 w - - 0 1', move: 'a7a8q' },
  { name: 'Underpromotion', fen: '8/5P2/8/8/8/8/8/k5K1 w - - 0 1', move: 'f7f8n' },
  { name: 'Check', fen: 'rnbqkbnr/ppppp1pp/5p2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', move: 'd1h5' },
  { name: 'Fork', fen: '2r3k1/8/8/5N2/8/8/8/6K1 w - - 0 1', move: 'f5e7' },
  { name: 'Fork and pin (stacked)', fen: '4k3/8/2n5/8/7b/8/8/3Q2K1 w - - 0 1', move: 'd1a4' },
  { name: 'Royal fork', fen: '2q1k3/8/8/8/4N3/8/8/7K w - - 0 1', move: 'e4d6' },
  { name: 'Octopus', fen: '4k3/5r2/8/1q6/2N5/8/8/7K w - - 0 1', move: 'c4d6' },
  { name: 'Bishop pin', fen: '4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', move: 'f1b5' },
  { name: 'Rook pin', fen: '4k3/8/4n3/8/8/8/8/R4K2 w - - 0 1', move: 'a1e1' },
  { name: 'Queen pin', fen: '4k3/8/2n5/8/8/8/8/3QK3 w - - 0 1', move: 'd1a4' },
  { name: 'No escape', fen: 'r1bqkbnr/ppp2ppp/2np4/1B6/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1', move: 'd4d5' },
  { name: 'No escape (queen pin)', fen: 'r1b1kbnr/pppq1ppp/2np4/1B6/3P4/8/PPP2PPP/RNBQK1NR w KQkq - 0 1', move: 'd4d5' },
  { name: 'Trapped queen', fen: '6kq/7p/8/8/8/8/1P6/4B1K1 w - - 0 1', move: 'e1c3' },
  { name: 'Skewer', fen: '4k2q/8/8/8/8/8/8/R5K1 w - - 0 1', move: 'a1a8' },
  { name: 'Discovered attack', fen: 'k7/8/5q2/8/8/2N5/1B6/K7 w - - 0 1', move: 'c3e2' },
  { name: "King's discovery", fen: '7k/8/4b3/8/8/8/2n1K3/4R3 w - - 0 1', move: 'e2d3' },
  { name: 'Discovered check', fen: '4k3/8/8/8/4N3/8/8/4RK2 w - - 0 1', move: 'e4c5' },
  { name: 'Double check', fen: '4k3/8/8/8/4N3/8/8/4RK2 w - - 0 1', move: 'e4f6' },
  { name: 'Time out', fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5', effect: { type: 'timeout', winner: 'b', square: 'e1', sub: 'BLACK WINS' } },
  { name: 'Resign', fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5', effect: { type: 'resign', winner: 'b', square: 'e1', sub: 'BLACK WINS' } },
  { name: 'Upset on time', fen: '6k1/5ppp/8/8/8/8/1Q3PPP/6K1 w - - 0 1', effect: { type: 'upset', winner: 'b', square: 'g1', sub: 'WHITE WAS +9.4' } },
  { name: 'Zugzwang', fen: '8/8/8/2Kp4/3Pk3/8/8/8 w - - 0 1', effect: { type: 'zugzwang', color: 'w', square: 'c5', squares: ['b4', 'b5', 'b6', 'c6', 'd6'], sub: 'WHITE MUST MOVE' } },
  { name: 'Queen trade', fen: '4k3/q7/8/8/8/8/8/R2QK3 w - - 0 1', move: 'd1a4' },
  { name: 'Trapped knight', fen: '4k3/1p6/8/n2P4/8/3P4/PPP5/4K3 w - - 0 1', move: 'b2b4' },
  { name: 'Removing the defender', fen: '4k3/8/2n5/1B2b3/8/8/8/4R1K1 w - - 0 1', move: 'b5c6' },
  { name: 'Castle with check', fen: '3k4/8/8/8/8/8/8/R3K3 w Q - 0 1', move: 'e1c1' },
  { name: 'Counterattack', fen: '4k3/8/8/5n2/4p3/3B4/6P1/4K3 w - - 0 1', move: 'g2g4' },
  { name: 'Tripled pawns', fen: '4k3/8/8/8/2n5/1PP5/2P5/4K3 w - - 0 1', move: 'b3c4' },
  { name: 'Rook endgame', fen: '4k3/8/8/3r4/8/8/3n4/3RK3 w - - 0 1', move: 'd1d2' },
  { name: 'Insufficient material', fen: '4k3/8/8/8/8/8/3p4/3NK3 w - - 0 1', move: 'e1d2' },
  { name: 'Time scramble', fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5', effect: { type: 'scramble', sub: '0:03 – 0:02' } },
  { name: 'Draw (scales)', fen: '8/8/4k3/8/8/4K3/8/8 w - - 0 1', effect: { type: 'draw', style: 'scales' } },
  { name: 'Draw (agreed)', fen: '8/8/4k3/8/8/4K3/8/8 w - - 0 1', effect: { type: 'draw', style: 'halves' } },
  { name: "Alekhine's gun", fen: '2r3k1/pp3ppp/8/8/8/2R5/PPR2PPP/3Q2K1 w - - 0 1', move: 'd1c1' },
  { name: 'Knight endgame', fen: '4k3/5ppp/8/3n4/8/2N5/3r1PPP/3K4 w - - 0 1', move: 'd1d2' },
  { name: 'Knight sacrifice', fen: 'r1bqkb1r/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/RNBQK2R w KQkq - 0 1', moves: ['g5f7', 'e8f7'] },
  { name: 'Queen sacrifice', fen: 'r1b1k3/pp3p2/8/7Q/8/8/PP3PPP/RN2K3 w - - 0 1', moves: ['h5f7', 'e8f7'] },
  { name: 'Bishop sacrifice', fen: 'r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R2QK2R w KQ - 0 1', moves: ['d3h7', 'g8h7'] },
  { name: 'Exchange sac (The rook)', fen: '6k1/5ppp/5n2/8/8/8/6PP/5RK1 w - - 0 1', moves: ['f1f6', 'g7f6'] },
  { name: 'Rooks doubled', fen: '6k1/pp3ppp/8/8/8/8/PP2RPPP/R5K1 w - - 0 1', move: 'a1e1' },
  { name: 'Pigs on the 7th', fen: '6k1/R4ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', move: 'd1d7' },
  { name: 'Never play f3', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', move: 'f2f3' },
  { name: 'Frozen pawns', fen: '4k3/8/8/2p1p3/1pPpPp2/1P1P4/5P2/4K3 w - - 0 1', move: 'f2f3' },
  { name: 'Stalemate', fen: '7k/8/6K1/8/8/8/5Q2/8 w - - 0 1', move: 'f2f7' },
  { name: 'Checkmate', fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', move: 'd8h4' },
  { name: 'Smothered mate', fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', move: 'g5f7' },
  { name: 'Castling lost', fen: '4k2r/8/8/8/8/8/8/4R1K1 b k - 0 1', move: 'e8d7' },
  { name: 'Pawn mate', fen: '7k/5K1p/6P1/8/8/8/8/8 w - - 0 1', move: 'g6g7' },
  { name: 'Back-rank mate', fen: '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', move: 'e1e8' },
  { name: 'King of the Hill', fen: '7k/8/8/8/8/3K4/8/8 w - - 0 1', move: 'd3d4', variant: 'kingOfTheHill' },
  { name: '960 castle', fen: 'bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w KQkq - 0 1', move: 'f1g1', variant: 'chess960' },
];

// The test animations that also play a sound (sound.js FX_SOUND, the time-out shatter, en passant, queen sac).
const WITH_SOUND = ['Time out', 'Queen sacrifice', 'Frozen pawns', 'Stalemate', 'Double check', 'Zugzwang', 'En passant', 'Octopus', 'Upset on time', 'Check', 'Pigs on the 7th', 'Promotion', 'Underpromotion', 'Checkmate', 'Exchange sac (The rook)', 'Never play f3', 'Bishop sacrifice', 'Knight sacrifice', 'Trapped queen', "Alekhine's gun", 'Resign', 'Draw (scales)', 'Draw (agreed)'];
const presetButtons = (sound) => PRESETS.map((p, i) => [p, i]).filter(([p]) => WITH_SOUND.includes(p.name) === sound)
  .sort(([a], [b]) => (sound ? WITH_SOUND.indexOf(a.name) - WITH_SOUND.indexOf(b.name) : 0))
  .map(([p, i]) => `<button class="small" data-preset="${i}">${esc(p.name)}</button>`).join('');

// A random Chess960 start (Scharnagl's method: bishops on opposite colours, king between the rooks).
export function random960() {
  const row = Array(8).fill(null);
  const free = () => row.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  row[pick([0, 2, 4, 6])] = 'b';
  row[pick([1, 3, 5, 7])] = 'b';
  row[pick(free())] = 'q';
  row[pick(free())] = 'n';
  row[pick(free())] = 'n';
  const [a, k, h] = free();
  row[a] = 'r'; row[k] = 'k'; row[h] = 'r';
  const back = row.join('');
  return `${back}/pppppppp/8/8/8/8/PPPPPPPP/${back.toUpperCase()} w KQkq - 0 1`;
}

export class AnalysisView {
  constructor(root, { fx, api }) {
    this.root = root;
    this.fx = fx;
    this.api = api;
    this.engine = sharedEngine();
    this.engineOn = false;
    this.locked = '';
    this.lines = [];
    this.flipped = false;
    this.effects = localStorage.getItem('chess-analysis-fx') !== 'off';
    this.load();
  }

  // ---------- state ----------
  load() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE));
      if (s?.nodes?.length) { Object.assign(this, { variant: s.variant, nodes: s.nodes, idx: Math.min(s.idx, s.nodes.length - 1) }); return; }
    } catch { /* fresh */ }
    this.reset('standard', START);
  }
  save() { localStorage.setItem(SAVE, JSON.stringify({ variant: this.variant, nodes: this.nodes, idx: this.idx })); }

  reset(variant, fen) {
    this.stopAuto?.(false);
    this.replay = null;
    this.variant = variant;
    this.nodes = [{ fen, uci: null, san: null }];
    this.idx = 0;
  }

  make(fen) { return this.variant === 'chess960' ? new Chess960(Chess, fen) : new Chess(fen); }
  get node() { return this.nodes[this.idx]; }
  get orientation() { return this.flipped ? 'black' : 'white'; }

  hillWinner(fen) {
    if (this.variant !== 'kingOfTheHill') return null;
    const b = boardFromFen(fen);
    for (const sq of HILL) if (b[sq]?.toLowerCase() === 'k') return b[sq] === 'K' ? 'w' : 'b';
    return null;
  }

  // ---------- lifecycle ----------
  open() {
    this.root.innerHTML = this.template();
    this.board = new Board(this.root.querySelector('.board-host'), { onMove: (uci) => this.play(uci, true) });
    this.fx.getBoard = () => this.board.rect();
    this.root.addEventListener('click', this.onClick = (e) => this.click(e));
    this.root.addEventListener('change', this.onChange = (e) => this.change(e));
    addEventListener('keydown', this.onKey = (e) => this.key(e));
    this.tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('chess-game') : null;
    this.tabs?.addEventListener('message', (e) => { if (e.data?.type === 'own') this.lockEngine('A game is open in another tab.'); });
    this.render();
  }

  close() {
    clearTimeout(this.autoTimer);
    this.engine.stop();
    clearInterval(this.fairPlayTimer);
    this.tabs?.close();
    removeEventListener('keydown', this.onKey);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.fx.getBoard = () => ({ x: -9999, y: -9999, size: 1 });
  }

  // ---------- moves ----------
  // uci: "e2e4", "e7e8q", or king-onto-rook for Chess960 castling. Returns true if played.
  play(uci, effects) {
    const before = this.node.fen;
    if (this.hillWinner(before)) return false;
    const chess = this.make(before);
    let m;
    try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return false; }
    if (!m) return false;
    const fen = chess.fen();
    const played = m.from + m.to + (m.promotion || '');
    this.nodes = this.nodes.slice(0, this.idx + 1);
    this.nodes.push({ fen, uci: played, san: m.san });
    this.idx++;
    if (effects) this.fire(before, fen, played);
    this.save();
    this.render();
    return true;
  }

  fire(before, fen, uci) {
    if (!this.effects) return;
    const kingTo = uci.slice(2, 4);
    const winner = this.hillWinner(fen);
    if (winner && boardFromFen(before)[uci.slice(0, 2)]?.toLowerCase() === 'k' && HILL.includes(kingTo)) {
      this.fx.play({ type: 'move', from: uci.slice(0, 2), to: kingTo, color: winner, piece: 'k' });
      this.fx.play({ type: 'hill', square: kingTo, winner });
      return;
    }
    // The positions before `before` on this line (this.idx is already the new move's node).
    const earlier = this.nodes.slice(Math.max(0, this.idx - 4), Math.max(0, this.idx - 1)).map((n) => n.fen);
    for (const ev of analyzeMove(before, fen, uci, Chess, { earlier })) this.fx.play(ev);
  }

  go(i, effects = false) {
    i = Math.max(0, Math.min(this.nodes.length - 1, i));
    if (i === this.idx) return;
    // Stepping forward one move replays its effects, so you can watch an animation again.
    const replay = effects && i === this.idx + 1;
    this.idx = i;
    if (replay) this.fire(this.nodes[i - 1].fen, this.node.fen, this.node.uci);
    this.save();
    this.render();
  }

  // A whole game (from the replay page): start 4 moves before `target`, then step up to it with effects.
  // replay: { title, moments: [{ idx, name, tier, where }] }, shown above the moves and marked in the move list.
  // from: start just before this move instead (a whole sequence, up to `target`).
  loadGame(nodes, target, replay = null, from = null) {
    this.stopAuto(false);
    this.variant = 'standard';
    this.nodes = nodes;
    this.replay = replay;
    this.idx = Math.max(0, from != null ? from - 2 : target - 4);
    this.save();
    this.render();
    this.autoTo(target);
  }

  // Auto-play: one move every 1.1 s, with effects, up to `target`. Any move or click of yours stops it.
  autoTo(target) {
    this.stopAuto(false);
    this.auto = { target };
    const step = () => {
      if (!this.auto || !this.board || this.idx >= this.auto.target) { this.auto = null; this.renderReplay(); return; }
      this.go(this.idx + 1, true);
      this.autoTimer = setTimeout(step, 1100);
    };
    this.autoTimer = setTimeout(step, 900);
    this.renderReplay();
  }
  stopAuto(render = true) {
    clearTimeout(this.autoTimer);
    this.auto = null;
    if (render) this.renderReplay();
  }

  renderReplay() {
    const el = this.root.querySelector('.an-replay');
    if (!el) return;
    el.hidden = !this.replay;
    if (!this.replay) return;
    const ms = this.replay.moments;
    const here = ms.filter((m) => m.idx === this.idx);
    const next = ms.find((m) => m.idx > this.idx);
    const now = here.length
      ? `<div class="an-rp-now ${here.some((m) => m.tier === 'legendary') ? 'legendary' : 'rare'}">${here.map((m) => `${m.tier === 'legendary' ? '★ ' : ''}${esc(m.name)}`).join(' + ')}<small>${esc(here[0].where)}</small></div>`
      : `<div class="an-rp-now quiet">${next ? `Next: ${esc(next.name)} in ${next.idx - this.idx} move${next.idx - this.idx > 1 ? 's' : ''}` : 'No more rare tactics in this game'}</div>`;
    el.innerHTML = `<div class="an-rp-head"><b>Replay</b><span>${esc(this.replay.title)}</span>
        <button data-rp="toggle" class="small">${this.auto ? '⏸ Stop' : next ? '▶ Play to next' : '▶ Play to end'}</button></div>
      ${now}
      <div class="an-rp-chips">${ms.map((m, k) => `<button data-rp="${k}" class="an-rp-chip ${m.tier}${m.idx === this.idx ? ' on' : ''}" title="${esc(m.where)}">${m.tier === 'legendary' ? '★ ' : ''}${esc(m.name)}</button>`).join('')}</div>`;
  }

  preset(p) {
    this.reset(p.variant || 'standard', p.fen);
    this.save();
    this.render();
    if (p.effect) setTimeout(() => this.fx.play(p.effect), 450);   // not a move: e.g. a flag falling
    else if (p.moves) p.moves.forEach((m, i) => setTimeout(() => this.play(m, i === p.moves.length - 1), 450 + i * 700));   // set-up moves, then the one that shows
    else setTimeout(() => this.play(p.move, true), 450);
  }

  // ---------- UI ----------
  template() {
    return `
      <div class="game analysis">
        <div class="board-col">
          <div class="player top an-evalbar"><div class="an-bar"><div class="an-fill"></div></div><div class="an-score">–</div></div>
          <div class="board-wrap"><div class="board-host"></div></div>
          <div class="player bottom an-turn"></div>
        </div>
        <aside class="side an-side">
          <div class="an-head"><b>Analysis board</b><label class="check"><input type="checkbox" data-an="fx"> Effects</label></div>
          <div class="actions an-actions">
            <select data-an="variant" aria-label="Variant">${VARIANTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
            <button data-an="new" class="small">New</button>
            <button data-an="random960" class="an-960 small">Random 960</button>
            <button data-an="flip" class="small">Flip</button>
            <span class="an-step"><button data-an="prev" class="small" title="Back (←)">◀</button><button data-an="next" class="small" title="Forward (→), replays the move's effects">▶</button></span>
          </div>
          <div class="an-fen"><input data-an="fen" spellcheck="false" aria-label="FEN"><button data-an="load" class="small">Load</button><button data-an="copy" class="ghost small">Copy</button></div>
          <section class="an-engine">
            <div class="an-engine-head"><button data-an="engine" class="primary small"></button><span class="an-engine-status fine"></span></div>
            <div class="an-lines"></div>
          </section>
          <div class="an-replay" hidden></div>
          <ol class="movelist an-moves"></ol>
          <details class="an-presets" open><summary>Test animations</summary>
            <p class="an-testgame"><a class="button primary small" href="#/test-game" title="A scripted rated 10+5 game with several tactics, then highlights">▶ Test game</a></p>
            <p class="an-preset-head">🔊 With sound</p>
            <div class="an-preset-grid">${presetButtons(true)}</div>
            <p class="an-preset-head">Effects only</p>
            <div class="an-preset-grid">${presetButtons(false)}</div>
            <p class="fine">Loads a position and plays the move. ▶ after ◀ replays it.</p></details>
        </aside>
      </div>`;
  }

  render() {
    const chess = this.make(this.node.fen);
    const over = this.hillWinner(this.node.fen) || chess.isGameOver();
    this.board.set({ chess, orientation: this.orientation, lastMove: this.node.uci, movable: over ? null : chess.turn() === 'w' ? 'white' : 'black', hill: this.variant === 'kingOfTheHill' });
    const q = (s) => this.root.querySelector(s);
    q('[data-an="variant"]').value = this.variant;
    q('.an-960').hidden = this.variant !== 'chess960';
    q('[data-an="fx"]').checked = this.effects;
    const fenInput = q('[data-an="fen"]');
    if (document.activeElement !== fenInput) fenInput.value = this.node.fen;
    q('[data-an="prev"]').disabled = this.idx === 0;
    q('[data-an="next"]').disabled = this.idx >= this.nodes.length - 1;

    let turn = chess.turn() === 'w' ? 'White to move' : 'Black to move';
    const hill = this.hillWinner(this.node.fen);
    if (hill) turn = `${hill === 'w' ? 'White' : 'Black'} wins · king on the hill`;
    else if (chess.isCheckmate()) turn = `Checkmate · ${chess.turn() === 'w' ? 'Black' : 'White'} wins`;
    else if (chess.isStalemate()) turn = 'Stalemate';
    else if (chess.isDraw()) turn = 'Draw';
    else if (chess.inCheck()) turn += ' · check';
    q('.an-turn').innerHTML = `<div class="who"><span class="dot ${chess.turn() === 'w' ? 'white' : 'black'}"></span><span class="name">${esc(turn)}</span></div><div class="fine an-variant">${esc(VARIANTS.find(([k]) => k === this.variant)[1])}</div>`;

    this.renderMoves();
    this.renderReplay();
    this.renderEngine();
    if (this.engineOn) this.analyze();
  }

  renderMoves() {
    const list = this.root.querySelector('.an-moves');
    const startFen = this.nodes[0].fen.split(' ');
    let n = Number(startFen[5]) || 1;
    const items = [];
    let i = 1;
    const mom = new Map((this.replay?.moments || []).map((m) => [m.idx, m.tier]));   // replayed game: its rare moments
    const cls = (k) => [k === this.idx ? 'cur' : '', mom.has(k) ? `mom-${mom.get(k)}` : ''].filter(Boolean).join(' ');
    const cell = (k) => (this.nodes[k] ? `<span data-go="${k}" class="${cls(k)}">${esc(this.nodes[k].san)}</span>` : '<span></span>');
    if (startFen[1] === 'b' && this.nodes.length > 1) { items.push(`<li value="${n}"><span>…</span>${cell(1)}</li>`); i = 2; n++; }
    for (; i < this.nodes.length; i += 2, n++) items.push(`<li value="${n}">${cell(i)}${cell(i + 1)}</li>`);
    list.innerHTML = items.join('');
    list.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- engine ----------
  renderEngine() {
    const q = (s) => this.root.querySelector(s);
    const btn = q('[data-an="engine"]');
    btn.textContent = this.engineOn ? 'Engine on' : 'Engine off';
    btn.classList.toggle('ghost', !this.engineOn);
    btn.classList.toggle('primary', this.engineOn);
    q('.an-engine-status').textContent = this.locked || (this.engineOn ? this.engineStatus || this.engine.label : 'Fairy-Stockfish, in your browser');
    const lines = this.engineOn && !this.locked ? this.lines : [];
    q('.an-lines').innerHTML = lines.map((l, i) => `<div class="an-line" data-line="${i}"><b>${esc(fmtScore(l))}</b> <span>${esc(l.san)}</span></div>`).join('');
    const best = lines[0];
    const pct = !best ? 50 : best.mate != null ? (best.mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.004 * best.cp)) - 1);
    // Black's share fills from the left (from the right when the board is flipped, so it sits on Black's side).
    const fill = q('.an-fill');
    fill.style.width = `${100 - pct}%`;
    fill.style.left = this.orientation === 'white' ? '0' : 'auto';
    fill.style.right = this.orientation === 'white' ? 'auto' : '0';
    q('.an-score').textContent = best ? `${fmtScore(best)} · depth ${best.depth}` : this.engineOn && !this.locked ? '…' : 'Engine off';
    this.board.setAutoShapes(lines.slice(0, 3).map((l, i) => l.pv[0] && { orig: l.pv[0].slice(0, 2), dest: l.pv[0].slice(2, 4), brush: 'engine', opacity: [0.75, 0.4, 0.28][i], width: [1, 0.75, 0.6][i] }).filter(Boolean));
  }

  analyze() {
    const fen = this.node.fen;
    const chess = this.make(fen);
    this.lines = [];
    if (this.locked) return;
    if (this.hillWinner(fen) || chess.isGameOver()) { this.engine.stop(); this.engineStatus = 'Game over'; this.renderEngine(); return; }
    const token = (this.token = {});
    this.engineStatus = 'Starting engine…';
    this.engine.analyze({
      fen, variant: this.variant, multiPv: 3, depth: 24,
      onInfo: (info) => {
        if (this.token !== token) return;
        this.lines[info.multiPv - 1] = { ...info, san: pvSan(this.make(fen), info.pv) };
        this.lines = this.lines.filter(Boolean);
        this.engineStatus = `${this.engine.label} · depth ${info.depth}`;
        this.renderEngine();
      },
      onDone: () => { if (this.token === token) { this.engineStatus = `${this.engine.label} · done`; this.renderEngine(); } },
    }).catch((e) => { this.engineOn = false; this.engineStatus = ''; this.locked = e.message; this.renderEngine(); });
    this.renderEngine();
  }

  async toggleEngine() {
    if (this.engineOn) {
      this.engineOn = false; this.engine.stop(); this.lines = []; clearInterval(this.fairPlayTimer);
      this.renderEngine();
      return;
    }
    this.locked = '';
    if (!(await this.fairPlayOk())) return;
    this.engineOn = true;
    this.fairPlayTimer = setInterval(() => this.fairPlayOk(), 30000);
    this.analyze();
  }

  // No engine while you have a Lichess game going (that would be cheating, even in correspondence).
  async fairPlayOk() {
    if (!this.api) return true;
    try {
      const { nowPlaying = [] } = await this.api.playing();
      if (nowPlaying.length) { this.lockEngine(`Engine is off: you have ${nowPlaying.length === 1 ? 'a game' : `${nowPlaying.length} games`} in progress on Lichess.`); return false; }
    } catch { /* offline: allow */ }
    return true;
  }

  lockEngine(why) {
    this.locked = why;
    this.engineOn = false;
    this.engine.stop();
    this.lines = [];
    clearInterval(this.fairPlayTimer);
    if (this.board) this.renderEngine();
  }

  // ---------- events ----------
  click(e) {
    const t = e.target;
    const rp = t.closest('[data-rp]')?.dataset.rp;
    if (rp === 'toggle') {
      if (this.auto) return this.stopAuto();
      const next = this.replay?.moments.find((m) => m.idx > this.idx);
      return this.autoTo(next ? next.idx : this.nodes.length - 1);
    }
    if (rp != null) { const m = this.replay?.moments[Number(rp)]; if (m) { this.stopAuto(false); this.go(Math.max(0, m.from != null ? m.from - 2 : m.idx - 4)); this.autoTo(m.idx); } return; }
    if (t.closest('[data-go], [data-preset], [data-line], button[data-an]')) this.stopAuto(false);   // you took over
    const go = t.closest('[data-go]');
    if (go) return this.go(Number(go.dataset.go));
    const pre = t.closest('[data-preset]');
    if (pre) return this.preset(PRESETS[Number(pre.dataset.preset)]);
    const line = t.closest('[data-line]');
    if (line) { const l = this.lines[Number(line.dataset.line)]; if (l?.pv[0]) this.play(l.pv[0], true); return; }
    const act = t.closest('button[data-an]')?.dataset.an;
    if (act === 'new') { this.reset(this.variant, this.variant === 'chess960' ? random960() : START); this.save(); this.render(); }
    else if (act === 'random960') { this.reset('chess960', random960()); this.save(); this.render(); }
    else if (act === 'flip') { this.flipped = !this.flipped; this.render(); }
    else if (act === 'prev') this.go(this.idx - 1);
    else if (act === 'next') this.go(this.idx + 1, true);
    else if (act === 'engine') this.toggleEngine();
    else if (act === 'copy') navigator.clipboard?.writeText(this.node.fen);
    else if (act === 'load') this.loadFen(this.root.querySelector('[data-an="fen"]').value);
  }

  change(e) {
    const k = e.target.dataset.an;
    if (k === 'variant') { const v = e.target.value; this.reset(v, v === 'chess960' ? random960() : START); this.save(); this.render(); }
    else if (k === 'fx') { this.effects = e.target.checked; localStorage.setItem('chess-analysis-fx', this.effects ? 'on' : 'off'); }
  }

  loadFen(fen) {
    fen = fen.trim();
    try { this.make(fen); } catch (err) { alert(`That FEN doesn't load: ${err.message}`); return; }
    this.reset(this.variant, fen);
    this.save();
    this.render();
  }

  key(e) {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) this.stopAuto(false);   // you took over
    if (e.key === 'ArrowLeft') this.go(this.idx - 1);
    else if (e.key === 'ArrowRight') this.go(this.idx + 1, true);
    else if (e.key === 'Home' || e.key === 'ArrowUp') this.go(0);
    else if (e.key === 'End' || e.key === 'ArrowDown') this.go(this.nodes.length - 1);
    else return;
    e.preventDefault();
  }
}

function fmtScore(l) {
  if (l.mate != null) return `#${l.mate}`;
  const v = l.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

// Engine line in SAN, with move numbers, first 8 moves.
function pvSan(chess, pv) {
  const fen = chess.fen().split(' ');
  let n = Number(fen[5]) || 1, white = fen[1] === 'w';
  const out = [];
  for (const uci of pv.slice(0, 8)) {
    let m;
    try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
    if (!m) break;
    out.push(white ? `${n}. ${m.san}` : out.length ? m.san : `${n}… ${m.san}`);
    if (!white) n++;
    white = !white;
  }
  return out.join(' ');
}
