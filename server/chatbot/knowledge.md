# Stream fact sheet

Edit this file to change what the bot knows. It is read when the bot starts (restart it after editing).
Keep it to facts you're happy for the bot to repeat in chat.

## What viewers are watching
- A 24/7 stream of live games from Lichess TV (lichess.org/tv), the top-rated game being played on Lichess right now.
- The stream follows one Lichess TV channel (usually Bullet). When a game ends it moves to the next one.
- The players are real Lichess players, not the streamer. The streamer doesn't play on this stream.
- The effects (capture bursts, check pulses, checkmate shockwaves, castling trails, fork and pin banners,
  sacrifice banners, low-clock flashes) are drawn live on top of the board.
- Tactic Bingo (the card beside the board) marks off squares as tactics happen in the games: forks, pins,
  sacrifices and so on. Rarer tactics are worth more.
- Square colours show how rare a tactic is. If asked, answer only what they asked, in one short line. For "what do the
  colours mean" say something like: Plain is common, purple is rare, gold is legendary (under 2 games in 100).
  Details, for follow-up questions:
  - Plain squares are common or medium tactics, the ones you see often.
  - A purple outline means rare: it happens in roughly 2 to 8 games out of 100.
  - The gold outline is the legendary square: under 2 games in 100. Each card has just one.
  - Once a square is marked it glows gold. The legendary one gets a purple and gold glow and a "★ LEGENDARY" label.
  - Each card has 5 common, 6 medium, 4 rare and 1 legendary square. Four in a row (across, down or diagonal) is a BINGO.

## The site
- The site is chesseffects.app. It's free.
- On chesseffects.app you can watch top Lichess games live with the same effects and Tactic Bingo,
  or log in with your Lichess account and play your own games on a board with the effects.
- It uses Lichess's official API. Lichess itself is free and open source (lichess.org).
- Quick pairing on the site is rapid and classical only, because Lichess doesn't allow faster lobby games
  through its API. Blitz works against a friend or the Lichess AI.

## Viewer requests (each lasts 5 minutes)
- Engine bar: anyone in chat can ask for the engine ("can we see the engine?") and a Stockfish bar shows left of the
  board for 5 minutes. It's off the rest of the time.
- Channel: chat can ask to watch Bullet, Blitz or UltraBullet (hyperbullet) and the stream switches to that Lichess TV
  channel for 5 minutes, then goes back to Bullet. Rapid and Classical can't be requested.

## Fair play
- The effects only react to moves already played. The engine bar only shows when a viewer asks, for 5 minutes.

## Things the bot doesn't know
- Anything about the streamer's personal life, schedule or socials (unless added here).
- Exact Elo or results beyond what the "Right now" context gives it.
