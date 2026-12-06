# Notes for Claude

- Stream server (`deploy/stream-server/`): read its README before changing stream settings. It records
  which settings hold real time and what fixed it: the `ultrafast` preset and niced Chrome, not a lower
  bitrate.
- `npm run build` replaces `dist/`, and nginx serves it live, so a failed build takes the private site down.
  First check that the bundles compile with
  `npx esbuild <entry> --bundle --format=esm --define:__PUBLIC__=false --outfile=/dev/null` for
  `src/play/main.js`, `src/overlay.js` and `src/bingo.js`.
