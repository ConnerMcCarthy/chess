# Chess FX: OBS overlay for live Lichess games

A transparent OBS Browser Source that watches your current Lichess game and adds effects on top of your board capture: capture bursts, check pulses, a checkmate shockwave, castling trails, promotion beams, and a heartbeat glow when your clock drops under 10 seconds. It's built for a 9:16 (1080×1920) vertical scene.

This repo holds the whole chess.connermccarthy.com site: the play site and overlay at the top level (this README), and Hill Lab in `hill/` (see `hill/README.md`).

It only **reads** Lichess's public game stream, the same feed any spectator gets. It doesn't touch the Lichess page, use an engine, or show anything you couldn't already see on your own board.

## Build

```bash
npm install
npm run build      # → dist/chess-fx.html (one self-contained file, works offline)
npm test
```

## Hosted version (easiest)

The overlay is live at **https://chess.connermccarthy.com/overlay/**. Use the setup page at **https://chess.connermccarthy.com/overlay/setup/** to build your OBS URLs. Enter your username and optional token. Then, for each layout (**Vertical 1080×1920** and **Horizontal 1920×1080**), drag the board in the preview to where it sits in OBS (or type X, Y and Size). Snap to edges and center is on by default. Copy each URL into that canvas's Browser source with **Local file unticked**. Both overlays can run at the same time: each saves its own board position, and banners go below the board in vertical and beside it in horizontal. You don't need the Interact window, so this also works with vertical-canvas plugins that leave Interact out.

Put the token after `#` (the setup page does this for you). Browsers never send that part of a URL to the server, so it stays out of server logs.

## Local file

Copy `dist/chess-fx.html` to the computer that runs OBS and use it as a **Local file** Browser source.

## OBS setup

1. Make a 1080×1920 canvas (Settings → Video → Base Canvas `1080x1920`).
2. Add your board: **Window Capture** of the browser with Lichess open. Crop it to the board and place it in the scene.
3. Add the overlay **above** it: Sources → **+** → **Browser**.
   - Tick **Local file** and pick `chess-fx.html`. Set **Width 1080** and **Height 1920**.
   - Or untick Local file and put the username in the URL instead:
     `file:///C:/path/to/chess-fx.html?user=YourLichessName`
4. Right-click the Browser source → **Interact**. In that window:
   - Press **C**, type your Lichess username, then drag the blue grid onto your board (drag the dot to resize, arrow keys to nudge). Click **Save & close**. Settings are saved inside OBS.
   - Press **D** to play a demo game, or **1–7** to fire single effects (**9** fork, **0** octopus, **P** pin, **R** resign, **U** upset, **Z** zugzwang, **S** sacrifice, **O** rooks doubled, **F** frozen; the site's analysis board has every effect) and **8** to toggle the low-clock glow.

Start a game on Lichess. The overlay picks it up and follows it move by move. If you play Black, it flips automatically.

## Real-time effects (Lichess token)

Without a token, the overlay uses Lichess's public game feed, which Lichess **delays by 3 moves** on purpose to stop cheat bots. For effects as you move, give it a personal token:

1. On Lichess, go to **Preferences → API access tokens → New token** (lichess.org/account/oauth/token).
2. Tick only **"Play games using the Board API"** (`board:play`), not the Bot API one next to it. Name it "OBS Chess FX" and create it.
3. In OBS, Interact → **C**, paste it into **Token**, then click **Save & close**.

The setup panel's last line shows which feed is in use: `real-time` or `delayed 3 moves`.

- With a token, the overlay uses `/api/stream/event` to notice new games instantly and `/api/board/game/stream/{id}` for real-time moves. Lichess only allows that stream for your own games, and it shows nothing your board doesn't already show.
- **Real-time only works for rapid and classical games.** Lichess allows its real-time feed (the Board API stream) only for rapid or slower, plus blitz against the computer or in a direct challenge to a friend. Normal lobby blitz and bullet games fall back to the delayed feed.
- **The token can make moves on your account,** so treat it like a password. It's only stored inside OBS's browser source (or in the URL if you use `?token=`). Don't show the setup panel on stream. Revoke it anytime on the same Lichess page.

## URL options

| Param | Example | What it does |
|---|---|---|
| `user` | `?user=YourName` | Lichess account to follow (not needed with a token) |
| `token` | `&token=lip_…` | Lichess token for real-time effects (visible in OBS settings; the setup panel is safer) |
| `board` | `&board=0,420,1080` | Board position and size in overlay pixels: `x,y,size` (the calibration panel shows this value) |
| `flip` | `&flip=1` | Always treat the board as Black at the bottom |
| `game` | `&game=abcd1234` | Follow one specific game ID (handy for testing on Lichess TV games) |
| `demo` | `&demo=1` | Play the demo on load |
| `calibrate` | `&calibrate=1` | Open the setup grid on load |

## Fair play

- No engine runs anywhere in this project. **Don't add live evaluation** (blunder or "!!" detection) while a game is in progress: showing engine output during your own game counts as outside assistance on both Lichess and Chess.com, even if it's meant for the stream. If you want that later, run it only after the game ends.
- The Lichess part uses only official API endpoints, one game stream at a time, and backs off on HTTP 429.
- Chess.com support (not built yet) would need a userscript that reads the page, because Chess.com has no live-move API. Read their fair-play policy before adding it.

## Play site (chess.connermccarthy.com)

Play your Lichess games directly on the site, with the same effects drawn over the board, so there's no OBS calibration. Capture the browser window in OBS; at 9:16 the page stacks opponent, board, you, and controls.

- **Log in with Lichess** (OAuth with PKCE, scope `board:play` only). The token is stored in your browser and revoked on log out.
- **Quick pairing** (lobby seek): rapid and classical only (10+0, 10+5, 15+10, 30+0, 30+20). Lichess refuses faster lobby games through its API.
- **Challenge a friend** or **play the Lichess AI**: blitz allowed (3+0 and up).
- **In the game:** click or drag to move, legal-move dots, castling by moving the king two squares or onto its rook (Chess960: onto the rook), promotion picker, clocks, move list, abort/resign/draw, claim victory if the opponent leaves, rematch.
- **Drawing:** right-click and drag for an arrow, right-click a square for a circle. Hold **Shift** for red, **Alt** for blue, **Shift+Alt** for yellow (green otherwise). Drawing the same shape again removes it. A left click or any move clears them. They're only on your screen (and stream), not sent to your opponent.
- **First move:** in lobby games a countdown by the clock shows how long is left before Lichess aborts the game (its `expiration` field).
- **After the game:** highlights replay every tactic with its sounds, ending on the checkmate, and **Analyze on Lichess** opens the game there.
- **Your live games:** the home page lists every game you have in progress, including ones started on lichess.org. Rapid, classical and correspondence games (and blitz challenges or vs the AI) get **Play**. Lobby blitz/bullet can't be played through the API, so those get **Watch** (3 moves behind) and **Play on Lichess**. If you start one of those on lichess.org while the site is open, a notice offers the same links instead of opening a game you can't move in.
- **Watch live games** (no login needed): pick a Lichess TV channel (top rated, bullet, blitz, rapid, classical, King of the Hill, ...) to watch in real time with effects, or search a player's name to watch their current game. A searched game is 3 moves behind, because Lichess delays other people's games for fair play. Watching gives Flip board and Open on Lichess.
- **Sidebar spacing:** on wide screens the move list and buttons sit up to 200px to the right of the board; the board itself stays where it was.
- **Stream capture:** names, ratings and clocks sit directly above and below the board at board width, so board + both bars is one rectangle to crop in OBS.
- **Effects:** your own moves show effects instantly (before Lichess confirms), and opponent moves show as soon as they arrive.
- **No engine during your games** (fair play). The engine is only used after a game has ended (the Upset check), on other people's Lichess TV games (Zugzwang), and on the analysis board, which locks it while you have a game in progress.
- **Chess960:** pick it as the variant for pairing, a friend or the AI. Castle Lichess-style by dropping the king on the rook (chess.js has no 960 rules, so `src/chess960.js` adds castling rights and 960 castling on top of it).
- **Tactic effects** (play site, watched games and the OBS overlay), from `src/tactics.js`. They fire for the piece that just moved, and only when it can't simply be taken:
  - **Octopus!** a knight attacking three or more of king/queen/rooks
  - **Fork!** king + queen or rook, queen + rook, or two undefended pieces (pawns too); **Royal fork!** when it hits king and queen
  - **Pin!/Pinned!** a bishop, rook or queen pinning a piece to the king (always), or to a more valuable queen/rook
  - **Skewer!** a king, queen or rook attacked with a less valuable piece behind it
  - **Queen trapped!** a cheaper piece attacks the queen and she can't take it, block it, or run to a safe square (a cage drops over her, her escape squares get crossed out)
  - **Discovered attack! / Discovered check!** the move uncovers a bishop, rook or queen; **Double check!** two pieces give check
  - **Smothered mate!** and **Back-rank mate!** replace the plain checkmate banner
- **Draws:** the board splits in two when the players agree to one; a balance scale for every other draw (repetition, 50 moves, not enough material). Worked out from the moves, as Lichess doesn't say which.
- **Stacked banners:** several tactics on one move stack (at most three); the next move's banner replaces them.
- **Bigger moments** (`src/moments.js`):
  - **Alekhine's gun!** both rooks stacked on a file with the queen behind them
  - **Rooks doubled!** two rooks lined up on a file, or **Pigs on the 7th!** on the opponent's second rank
  - **Frozen pawns!** every pawn on the board is blocked or would just be lost if pushed (at least two each side)
  - **Sacrifice!** a knight or bishop given up for one or two pawns; **Exchange sac!** a rook for a knight or bishop; **Sacrifice!** also for a rook given up for one to three pawns. Fires when the piece is taken, and not when it can simply be won back
  - **Resigned:** the beaten king's white flag falls over
  - **Upset!** a flag falls while that player was winning on the board (engine at least +3 after the game; the OBS overlay, which has no engine, uses 3 points of material)
  - **Zugzwang!** Lichess TV only: in an endgame, the side to move would hold if it could pass but every move makes things clearly worse (engine checks both, once per game, not while you have a game open in another tab)
- **Analysis board** (`#/analysis`, **Analysis** in the header): move both sides with every effect firing, Standard / Chess960 / King of the Hill, FEN load/copy, ◀ ▶ and arrow keys (▶ replays the move's effect), and **Test animations** buttons that set up and play each effect. **Engine**: Fairy-Stockfish in your browser (Hill Lab's engine files at `/hill/engine/`), 3 lines with eval bar and arrows; click a line to play its first move. Fair play: the engine refuses to start, and switches off, while you have a Lichess game in progress (checked every 30 seconds and when a game starts).
- **Replays** (`#/replays`, private site): the best sequences from the stream's games, scored 0-100: sacrifices that work, combinations, king hunts, unusual mates, promotions to the right piece, stalemate escapes. `npm run replays` finds them (`scripts/find-replays.mjs`, scoring in `src/play/interest.js`): it reads the recorded games, gets their moves from Lichess, and has the engine throw out sacrifices that were really mistakes. The server's crontab runs it every day at 14:30 UTC (log: `~/logs/find-replays.log`); it only looks at new games and updates the live page itself. Raise `VERSION` in `interest.js` after changing the scoring, and every game is scored again (engine answers are kept). Any tactic can still be searched, with the odds of a game's mix of tactics; underpromotions to a rook and to a knight or bishop are separate there.
- **King of the Hill:** pick it as the variant for pairing, a friend or the AI (rapid and classical only). The hill squares are marked, a king reaching the hill fires its own effect, and after the game you can **Copy PGN** and paste it into Hill Lab.
- **Sounds:** click **Sound** in the header to pick a move sound set, set the volume, and preview Move / Capture / Castle. Sets, all muted and generated in the browser (no files): **Felt** (default), **Velvet**, **Cork**, **Leather** and **Padded wood**. Your choice is remembered. Browsers only allow audio after you click or press a key on the page. Effect sounds are in `src/play/fx-sounds.js`; candidates not on the site yet are in `src/play/sound-ideas.js`, played on `/sounds/`.
- **Not yet:** premoves, chat, takebacks, open challenge links, effect sounds.

Code: `src/play/` (`lichess.js` API client, `auth.js` login, `board.js` board, `game.js` game screen, `watch.js` watching TV or another player's game, `sound.js` move sounds, `analysis.js` analysis board, `engine.js` Fairy-Stockfish driver, `main.js` app shell). It reuses `src/effects.js` and `src/events.js` from the overlay.

## Status overlay ("what I'm doing")

A second OBS overlay that shows what you're doing on the play site: **Playing** King of the Hill 10+30, **Playing** Chess 30+5, **Watching** King of the Hill (Lichess TV), **Watching** <player> 3+0, **Looking for** Chess 15+10. It hides itself when you're on the home page or the site is closed.

1. On the site, click **📡 Stream** in the header, then **Turn on**. This makes a private link (a random key, kept in your browser).
2. Optional: pick **Align** (left/center/right) and tick **Opponent** to add "vs <name>" while playing.
3. **Copy link** and add it in OBS as a **Browser source**, about 1000 × 120. The text sizes itself to the source.
4. **New link** makes a new key (the old link stops working); **Turn off** stops reporting.

To position it in OBS without playing, use `https://chess.connermccarthy.com/overlay/status/#demo=1`, which cycles sample statuses.

How it works: the site sends its status to a small relay on the server (`server/status-relay.mjs`, PM2 `chess-status`, port 3008, proxied at `/status/api/`). The overlay listens with Server-Sent Events. Nothing is stored on disk: statuses live in memory, the overlay goes blank 5 minutes after the site stops reporting, and unused keys are forgotten after a day. Anyone with your link can see your status, so treat it like a stream key.

## Site and deploy

The status relay runs under PM2: `PORT=3008 pm2 start server/status-relay.mjs --name chess-status && pm2 save`. Restart it after changing the file: `pm2 restart chess-status`.

This repo's `dist/` is the root of **chess.connermccarthy.com** (static nginx, config in `deploy/chess.connermccarthy.com.nginx`):

| Path | Serves |
|---|---|
| `/` | play site: play Lichess games here with the effects built in (`src/play/`) |
| `/overlay/` | the overlay (sent with `no-cache`, so OBS picks up new versions) |
| `/overlay/setup/` | URL builder and preview (`src/site/setup.html`) |
| `/hill/` | Hill Lab, from this repo's `hill/` folder (see `hill/README.md`) |

To deploy: `npm run build` (it clears and rebuilds `dist/`, which nginx serves directly). The play site's JS/CSS file names are content-hashed and the pages are sent `no-cache`, so visitors always get the current version. After changing the nginx file: `sudo cp deploy/chess.connermccarthy.com.nginx /etc/nginx/sites-available/chess.connermccarthy.com && sudo nginx -t && sudo systemctl reload nginx`.

The public site, chesseffects.app, is a second checkout at `~/chess-webapp-public` built with `npm run build:public` (no OBS overlays, Stream menu or Hill Lab; `html.public` gets an ordinary centred desktop and phone layout instead of the stream-crop one). To update it after pushing to main: `~/chess-webapp-public/deploy/update-public.sh`. Its nginx config is `deploy/chesseffects.app.nginx`.

The site sends cross-origin isolation headers (COOP/COEP) because Hill Lab's threaded Stockfish needs them. Anything new loaded from another site must allow CORS or send `Cross-Origin-Resource-Policy`.

## Files

- `src/events.js`: turns each move into events (capture, check, mate, castle, promotion). Pure logic, tested.
- `src/effects.js`: canvas effects engine. It avoids per-frame `shadowBlur` so it stays smooth.
- `src/overlay.js`: config, Lichess connection, calibration and keyboard shortcuts.
- `src/boardstream.js`: converts the real-time Board API feed into the same format as the public feed. Tested.
- `src/demo.js`: scripted demo games.
- `src/play/`: the play site.
- `src/site/setup.html`: overlay setup page.
- `src/assets/pieces/cburnett/`: piece images (GPLv2+, Colin M. L. Burnett, via Lichess; license in `COPYING.txt`).
- Other piece sets, all via Lichess (license file in each folder): `merida/` (GPLv2+, Armando Hernandez Marroquin), `chessnut/` (Apache 2.0, Alexis Luengas), `fantasy/`, `celtic/`, `spatial/` (MIT, Maurizio Monge). Picked in the site's 🎨 Board menu; non-commercial sets were left out on purpose.
- `build.mjs`: builds `dist/` (overlay bundled into one self-contained file).
- `deploy/`: nginx config for chess.connermccarthy.com.
