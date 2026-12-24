// Builds the site into dist/. Two flavours from the same code:
//
// Private (npm run build): chess.connermccarthy.com, everything:
//   dist/index.html                play Lichess with effects (src/play/)
//   dist/assets/play-<hash>.js|css bundled app (hashed so browsers always get the new one)
//   dist/assets/pieces/            piece images
//   dist/overlay/index.html        the OBS overlay (one self-contained file)
//   dist/overlay/setup/index.html  URL builder + preview
//   dist/overlay/status/index.html "what I'm doing" overlay (fed by server/status-relay.mjs)
//   dist/overlay/bingo/index.html  Tactic Bingo overlay (follows the same status relay; also the sidebar card)
//   dist/chess-fx.html             same overlay, for use as an OBS "Local file"
//   (Hill Lab is served from hill/ by nginx, and the analysis engine from hill/engine/.)
//
// Public (PUBLIC=1 npm run build, or npm run build:public): chesseffects.app, the play site only. No OBS
// overlays, no Stream menu or status relay, no Hill Lab:
//   dist/index.html, dist/assets/...   as above, built with __PUBLIC__ = true
//   dist/bingo/index.html              the sidebar's Tactic Bingo card (embed only)
//   dist/engine/                       Fairy-Stockfish for the analysis board (copied from hill/engine/, GPL-3.0)
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PUBLIC = process.env.PUBLIC === '1';
const define = { __PUBLIC__: String(PUBLIC) };
const BRAND = PUBLIC ? 'Chess Effects' : 'Chess';
const inline = (text) => text.replace(/<\/script/gi, '<\\/script');
// <!--private-->X<!--public-->Y<!--/private-->: X in the private build, Y (optional) in the public one.
const flavour = (html) => html.replace(/<!--private-->([\s\S]*?)(?:<!--public-->([\s\S]*?))?<!--\/private-->/g, (_, priv, pub = '') => (PUBLIC ? pub : priv));

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/assets', { recursive: true });

let overlay = '';
if (!PUBLIC) {
  // ----- overlay -----
  mkdirSync('dist/overlay/setup', { recursive: true });
  mkdirSync('dist/overlay/status', { recursive: true });
  const overlayJs = await build({ entryPoints: ['src/overlay.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome103', define });
  overlay = readFileSync('src/overlay.html', 'utf8').replace('/*BUNDLE*/', () => inline(overlayJs.outputFiles[0].text));
  writeFileSync('dist/chess-fx.html', overlay);
  writeFileSync('dist/overlay/index.html', overlay);
  copyFileSync('src/site/setup.html', 'dist/overlay/setup/index.html');
  copyFileSync('src/site/status.html', 'dist/overlay/status/index.html');
  mkdirSync('dist/sounds', { recursive: true });
  const soundJs = await build({ entryPoints: ['src/sound-test.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome103', define });
  writeFileSync('dist/sounds/index.html', readFileSync('src/site/sound-test.html', 'utf8').replace('/*BUNDLE*/', () => inline(soundJs.outputFiles[0].text)));   // effect sound test page
  // Voice clips: private site only and not in git (not ours to publish; the repo is public). Copied when present.
  if (existsSync('src/assets/voice')) cpSync('src/assets/voice', 'dist/assets/voice', { recursive: true });
  // Tactic rarity page: static, with the last snapshot of the stream's counts (npm run rarity makes a new one).
  mkdirSync('dist/rarity', { recursive: true });
  copyFileSync('src/site/rarity.html', 'dist/rarity/index.html');
  if (existsSync('server/data/rarity.json')) copyFileSync('server/data/rarity.json', 'dist/rarity/data.json');
  // Replay page: the games the finder picked (npm run replays finds more, and updates this file too).
  mkdirSync('dist/replays', { recursive: true });
  if (existsSync('server/data/replays-list.json')) copyFileSync('server/data/replays-list.json', 'dist/replays/data.json');
}

// ----- tactic bingo (one file): the OBS overlay on the private site, the sidebar card on both -----
const bingoDir = PUBLIC ? 'dist/bingo' : 'dist/overlay/bingo';
mkdirSync(bingoDir, { recursive: true });
const bingoJs = (await build({ entryPoints: ['src/bingo.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome103', define })).outputFiles[0].text;
writeFileSync(`${bingoDir}/index.html`, readFileSync('src/site/bingo.html', 'utf8').replace('/*BUNDLE*/', () => inline(bingoJs)));

// ----- play site -----
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 10);
const play = await build({ entryPoints: ['src/play/main.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'es2020', define });
const playJs = play.outputFiles[0].text;
const playCss = readFileSync('src/play/play.css', 'utf8');
const jsName = `play-${hash(playJs)}.js`, cssName = `play-${hash(playCss)}.css`;
writeFileSync(`dist/assets/${jsName}`, playJs);
writeFileSync(`dist/assets/${cssName}`, playCss);
writeFileSync('dist/index.html', flavour(readFileSync('src/play/index.html', 'utf8')).replace('__JS__', jsName).replace('__CSS__', cssName).replaceAll('__BRAND__', BRAND));
cpSync('src/assets/pieces', 'dist/assets/pieces', { recursive: true });
cpSync('src/assets/sounds', 'dist/assets/sounds', { recursive: true });
copyFileSync('src/play/favicon.svg', 'dist/favicon.svg');   // tab icon for every page

// ----- analysis engine (public only; the private site uses Hill Lab's copy) -----
if (PUBLIC) cpSync('hill/engine', 'dist/engine', { recursive: true });

console.log(`dist/ built (${PUBLIC ? 'public' : 'private'}): ${PUBLIC ? '' : `overlay ${(overlay.length / 1024).toFixed(1)} KB, `}${jsName} ${(playJs.length / 1024).toFixed(1)} KB`);
