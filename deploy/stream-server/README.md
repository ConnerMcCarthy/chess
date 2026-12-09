# Stream server

Runs the Stream setup page (`#/stream`) on a headless EC2 box and sends it to Restream as two streams, a
horizontal one and a vertical one, the same two connections Restream's OBS plugin makes:
`rtmp://live.restream.io/horizontal/<key>` and `rtmp://live.restream.io/vertical/<key>`.

- `setup.sh` (run once with sudo): installs Xvfb, PulseAudio, ffmpeg and Chrome, and creates the `streamer`
  user, the services, `/etc/chess-stream/env` (from `env.example`) and an empty `/etc/chess-stream/key`.
- `stream.sh`: the virtual screen, the sound card, Chrome in kiosk mode, and ffmpeg (one capture, two outputs).
- `chess-stream-restart.timer`: restarts the stream every day at 9:00 AM US Eastern (only if it is running), so
  each broadcast stays well under Twitch's 48-hour cutoff.
  To change the time: install the edited timer, then `sudo systemctl daemon-reload` only. Restarting the timer
  (`systemctl restart chess-stream-restart.timer`) fires it at once and restarts the stream.
- `chess-stream.service`: runs `stream.sh`. `chess-stream-autostop.service`: shuts the box down `MAX_HOURS`
  after boot.
- Settings: `/etc/chess-stream/env`. Restream key: `/etc/chess-stream/key` (one line, owner streamer, mode
  600). With no key, or `MODE=test`, it records `TEST_SECONDS` of each output to `/var/lib/chess-stream/`
  instead of streaming. Once the key is in, every boot goes live.

## Performance: what holds real time on a c7i.xlarge (4 vCPU), tested 2026-12-06

Working settings: horizontal 1920x1080 (`STAGE_W=1920`), vertical 900x1600 (`VERT_W=900`), 30 fps,
`BITRATE=6000k`, **`PRESET=ultrafast`**, and **Chrome at lower priority** (`nice -n 10`, `CHROME_NICE`).
Result: 1.00x speed on average, never below 0.99x, no dropped frames.

Two things fixed it:
1. **The `ultrafast` x264 preset.** It needs about a quarter less CPU than `superfast`. Keep the bitrate at
   6000k to make up for its lower quality per bit.
2. **Chrome runs niced.** Software-rendered Chrome draws as fast as it can and takes the CPU the encoder
   needs. Niced, the encoder always gets its share; if the box is busy, the page animates slightly less
   smoothly instead of the stream falling behind.

What didn't help:
- **A lower bitrate.** 4500k with `superfast` still ran at 0.89x (lowest 0.81x). It costs quality and saves
  almost no CPU.
- **A smaller vertical output on its own.** 900x1600 with `superfast` ran at 0.74-0.85x. Most of the work is
  on the 1080p side: Chrome drawing at 1920x1080, the screen capture, and the horizontal encode.

Earlier runs, for comparison (all `superfast`, Chrome not niced):

| Horizontal | Vertical | Speed | CPU |
|---|---|---|---|
| 1280x720 | 720x1280 | 1.00x | ~45% |
| 1920x1080 | 1080x1920 | 1.00x, dropping to 0.90x when an effect fires | ~86% |
| 1920x1080 | 900x1600 | 0.74-0.85x | ~93% |
| 1920x1080 | 900x1600, 4500k | 0.89x | maxed |

Speed varies with the game: effects and animation add load. If a live stream starts lagging, the next step is
a c7i.2xlarge (8 vCPU), or `STAGE_W=1280` for 720p horizontal.

To check a setting, use test mode and read ffmpeg's `speed=` in `journalctl -u chess-stream`. Anything below
1.0x means it is falling behind.

- **Idle frames (2026-12-06, evening).** The effects and bingo confetti canvases were cleared every frame even when
  empty, so Chrome redrew the whole 1920 × 1080 screen about 58 times a second. They now skip idle frames, and on the
  stream page they draw at most 30 a second (ffmpeg captures 30). Chrome's CPU on the server went from about 1.4 cores to
  0.75; the server went from 29% to 47% idle.

## Health logs

- **ffmpeg speed:** every 30 s the journal gets one `stats:` line (`journalctl -u chess-stream | grep stats:`). Speed
  should hold at 1.00x with dropped frames near 0; under 1x, the server can't keep up and the stream lags.
- **Memory:** `chess-stream-mem.timer` runs `mem-sample.sh` every 15 minutes while streaming and appends a line to
  `/var/lib/chess-stream/mem.log`: memory available, the stream page, all of Chrome, ffmpeg and Xvfb (MB). If the page
  keeps climbing over a long stream, something is piling up.

## Fixed problems, for reference
- `-t` applies only to the output it comes before, so test mode puts `-t` on each output. Before, the
  vertical output kept running and frames piled up in memory until the box ran out of RAM.
- The per-user PulseAudio socket clashed with the script's own PulseAudio ("Address already in use").
  `setup.sh` masks `pulseaudio.socket` and `pulseaudio.service` globally.
- The page only started sound after a click. The Stream setup page now calls `startSound()` itself, since the
  server's browser never clicks.
- systemd can't read inline comments in `EnvironmentFile`, so `env` keeps its comments on their own lines.
