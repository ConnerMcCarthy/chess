# Stream fact sheet

Edit this file to change what the bot knows. It is read when the bot starts (restart it after editing).
Keep it to facts you're happy for the bot to repeat in chat.

## What viewers are watching
- A 24/7 stream of live games from Lichess TV (lichess.org/tv), the top-rated game being played on Lichess right now.
- The stream follows one Lichess TV channel (usually UltraBullet). When a game ends it moves to the next one.
- The players are real Lichess players, not the streamer. The streamer doesn't play on this stream.
- The effects (capture bursts, check pulses, checkmate shockwaves, castling trails, fork and pin banners,
  sacrifice banners, low-clock flashes) are drawn live on top of the board.
- Tactic Bingo (the card beside the board) marks off squares as tactics happen in the games: forks, pins,
  sacrifices and so on. Rarer tactics are worth more.

## The site
- The site is chesseffects.app. It's free.
- On chesseffects.app you can watch top Lichess games live with the same effects and Tactic Bingo,
  or log in with your Lichess account and play your own games on a board with the effects.
- It uses Lichess's official API. Lichess itself is free and open source (lichess.org).
- Quick pairing on the site is rapid and classical only, because Lichess doesn't allow faster lobby games
  through its API. Blitz works against a friend or the Lichess AI.

## Fair play
- No engine or evaluation is shown during live games. The effects only react to moves already played.

## Things the bot doesn't know
- Anything about the streamer's personal life, schedule or socials (unless added here).
- Exact Elo or results beyond what the "Right now" context gives it.
