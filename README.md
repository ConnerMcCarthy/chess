# Chess FX: OBS overlay for live Lichess games

A transparent OBS Browser Source that watches your current Lichess game and adds effects on top of your board capture: capture bursts, check pulses, a checkmate shockwave, castling trails, promotion beams, and a heartbeat glow when your clock drops under 10 seconds. It's built for a 9:16 (1080×1920) vertical scene.

It only **reads** Lichess's public game stream, the same feed any spectator gets. It doesn't touch the Lichess page, use an engine, or show anything you couldn't already see on your own board.

## Build

```bash
npm install
npm run build      # → dist/chess-fx.html (one self-contained file, works offline)
npm test
```

Copy `dist/chess-fx.html` to the computer that runs OBS.

## OBS setup

1. Make a 1080×1920 canvas (Settings → Video → Base Canvas `1080x1920`).
2. Add your board: **Window Capture** of the browser with Lichess open. Crop it to the board and place it in the scene.
3. Add the overlay **above** it: Sources → **+** → **Browser**.
   - Tick **Local file** and pick `chess-fx.html`. Set **Width 1080** and **Height 1920**.
   - Or untick Local file and put the username in the URL instead:
     `file:///C:/path/to/chess-fx.html?user=YourLichessName`
4. Right-click the Browser source → **Interact**. In that window:
   - Press **C**, type your Lichess username, then drag the blue grid onto your board (drag the dot to resize, arrow keys to nudge). Click **Save & close**. Settings are saved inside OBS.
   - Press **D** to play a demo game, or **1–7** to fire single effects and **8** to toggle the low-clock glow.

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

## Files

- `src/events.js`: turns each move into events (capture, check, mate, castle, promotion). Pure logic, tested.
- `src/effects.js`: canvas effects engine. It avoids per-frame `shadowBlur` so it stays smooth.
- `src/overlay.js`: config, Lichess connection, calibration and keyboard shortcuts.
- `src/boardstream.js`: converts the real-time Board API feed into the same format as the public feed. Tested.
- `src/demo.js`: scripted demo games.
- `build.mjs`: bundles everything into `dist/chess-fx.html`.
