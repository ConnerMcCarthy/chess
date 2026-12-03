// Bundles src/ into one self-contained file: dist/chess-fx.html (no server or CDN needed).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const out = await build({
  entryPoints: ['src/overlay.js'],
  bundle: true,
  format: 'esm',
  minify: true,
  write: false,
  target: 'chrome103', // OBS 28+ ships Chromium 103 or newer
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = readFileSync('src/overlay.html', 'utf8').replace('/*BUNDLE*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/chess-fx.html', html);
console.log(`dist/chess-fx.html  ${(html.length / 1024).toFixed(1)} KB`);
