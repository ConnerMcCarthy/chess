// Board look: piece set and board colours, picked in the header's Board menu and kept in localStorage.
// Piece sets are from Lichess (lila/public/piece), only ones whose licences allow any use; see README.
export const PIECE_SETS = [
  { id: 'cburnett', name: 'Classic' },     // Colin M. L. Burnett, GPLv2+
  { id: 'merida', name: 'Merida' },        // Armando Hernandez Marroquin, GPLv2+
  { id: 'chessnut', name: 'Chessnut' },    // Alexis Luengas, Apache 2.0
  { id: 'fantasy', name: 'Fantasy' },      // Maurizio Monge, MIT
  { id: 'celtic', name: 'Celtic' },        // Maurizio Monge, MIT
  { id: 'spatial', name: 'Spatial' },      // Maurizio Monge, MIT
];
export const BOARDS = [
  { id: 'brown', name: 'Brown', light: '#f0d9b5', dark: '#b58863' },
  { id: 'blue', name: 'Blue', light: '#dee3e6', dark: '#8ca2ad' },
  { id: 'green', name: 'Green', light: '#ffffdd', dark: '#86a666' },
  { id: 'purple', name: 'Purple', light: '#d9cfe6', dark: '#8d6cab' },
  { id: 'slate', name: 'Slate', light: '#c9d2dc', dark: '#64748b' },
  { id: 'coral', name: 'Coral', light: '#f4e1d6', dark: '#cf8a74' },
];

const KEY = 'chess-look';
let look = { pieces: 'cburnett', board: 'brown' };
try { look = { ...look, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* defaults */ }
if (!PIECE_SETS.some((p) => p.id === look.pieces)) look.pieces = 'cburnett';
if (!BOARDS.some((b) => b.id === look.board)) look.board = 'brown';

export const pieceSet = () => look.pieces;
export const boardTheme = () => look.board;
export const pieceUrl = (color, type, set = look.pieces) => `/assets/pieces/${set}/${color}${type.toUpperCase()}.svg`;

// Board colours are CSS variables; pieces already on screen switch at once, new ones use pieceUrl.
export function applyLook() {
  const b = BOARDS.find((x) => x.id === look.board);
  document.documentElement.style.setProperty('--light', b.light);
  document.documentElement.style.setProperty('--dark', b.dark);
  for (const img of document.querySelectorAll('img[src*="/assets/pieces/"]')) {
    if (img.closest('[data-keep-set]')) continue;
    img.src = img.getAttribute('src').replace(/\/assets\/pieces\/[\w-]+\//, `/assets/pieces/${look.pieces}/`);
  }
  dispatchEvent(new CustomEvent('chess-look', { detail: { ...look } }));
}
export function setLook(change) {
  look = { ...look, ...change };
  localStorage.setItem(KEY, JSON.stringify(look));
  applyLook();
}
