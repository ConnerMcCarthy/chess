// Builds the site into dist/ (served as the root of chess.connermccarthy.com):
//   dist/index.html                play Lichess with effects (src/play/)
//   dist/assets/play-<hash>.js|css bundled app (hashed so browsers always get the new one)
//   dist/assets/pieces/            piece images
//   dist/overlay/index.html        the OBS overlay (one self-contained file)
//   dist/overlay/setup/index.html  URL builder + preview
//   dist/overlay/status/index.html "what I'm doing" overlay (fed by server/status-relay.mjs)
//   dist/overlay/bingo/index.html  Tactic Bingo overlay (follows the same status relay)
//   dist/chess-fx.html             same overlay, for use as an OBS "Local file"
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/overlay/setup', { recursive: true });
mkdirSync('dist/overlay/status', { recursive: true });
mkdirSync('dist/assets', { recursive: true });

// ----- overlay -----
const overlayJs = await build({ entryPoints: ['src/overlay.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome103' });
const js = overlayJs.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const overlay = readFileSync('src/overlay.html', 'utf8').replace('/*BUNDLE*/', () => js);
writeFileSync('dist/chess-fx.html', overlay);
writeFileSync('dist/overlay/index.html', overlay);
copyFileSync('src/site/setup.html', 'dist/overlay/setup/index.html');
copyFileSync('src/site/status.html', 'dist/overlay/status/index.html');

// ----- tactic bingo overlay (one file) -----
mkdirSync('dist/overlay/bingo', { recursive: true });
const bingoJs = (await build({ entryPoints: ['src/bingo.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'chrome103' })).outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
writeFileSync('dist/overlay/bingo/index.html', readFileSync('src/site/bingo.html', 'utf8').replace('/*BUNDLE*/', () => bingoJs));

// ----- play site -----
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 10);
const play = await build({ entryPoints: ['src/play/main.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'es2020' });
const playJs = play.outputFiles[0].text;
const playCss = readFileSync('src/play/play.css', 'utf8');
const jsName = `play-${hash(playJs)}.js`, cssName = `play-${hash(playCss)}.css`;
writeFileSync(`dist/assets/${jsName}`, playJs);
writeFileSync(`dist/assets/${cssName}`, playCss);
writeFileSync('dist/index.html', readFileSync('src/play/index.html', 'utf8').replace('__JS__', jsName).replace('__CSS__', cssName));
cpSync('src/assets/pieces', 'dist/assets/pieces', { recursive: true });

console.log(`dist/ built: overlay ${(overlay.length / 1024).toFixed(1)} KB, ${jsName} ${(playJs.length / 1024).toFixed(1)} KB`);
