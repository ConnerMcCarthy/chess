// Live moves from the game and watch screens, for Tactic Bingo and the tactic counts (main.js listens).
// Only moves as they happen: not history loaded on joining, replays or highlights.
import { materialDiff } from '../material.js';
import { boardFromFen } from '../events.js';
import { pieceUrl } from './look.js';

// detail: { events (analyzeMove output, or [{ type: 'timeout' }]), where ("23. Nd5 · name"), speed, gameId, demo }
export function announce(detail) { dispatchEvent(new CustomEvent('chess-live', { detail })); }

// Material next to a player's name: the pieces they're up on (shown in the opponent's colour, as captured
// pieces) and their lead in points.
export function materialHtml(fen, color) {
  if (!fen) return '';
  const side = color[0], opp = side === 'w' ? 'b' : 'w';
  const { pieces, score } = materialDiff(boardFromFen(fen))[side];
  if (!pieces.length && !score) return '';
  const groups = [];
  for (const t of pieces) (groups.at(-1)?.[0] === t ? groups.at(-1) : groups[groups.push([]) - 1]).push(t);
  const icons = groups.map((g) => `<span class="mat-group">${g.map((t) => `<img src="${pieceUrl(opp, t)}" alt="${t}">`).join('')}</span>`).join('');
  return `<span class="mat">${icons}${score ? `<b>+${score}</b>` : ''}</span>`;
}

// "23. Nd5" / "23… Nd5", from the ply number of the move (1 = White's first move).
export const moveLabel = (ply, san) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'} ${san}`;
