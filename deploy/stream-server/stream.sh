#!/bin/bash
# The stream itself: a virtual screen and sound card, Chrome on the Stream setup page, and ffmpeg sending a
# horizontal and a vertical stream to Restream (the same two connections Restream's OBS plugin makes).
# Run by chess-stream.service as the "streamer" user. Settings: /etc/chess-stream/env. Key: /etc/chess-stream/key
# (no key, or MODE=test: records both outputs to /var/lib/chess-stream/ for TEST_SECONDS instead of streaming).
set -u
source /etc/chess-stream/env
CHANNEL=${CHANNEL:-bullet}; FPS=${FPS:-30}; BITRATE=${BITRATE:-6000k}; MODE=${MODE:-live}; TEST_SECONDS=${TEST_SECONDS:-120}
SITE=${SITE:-https://chess.connermccarthy.com}
PRESET=${PRESET:-ultrafast}
# Size of the virtual screen (the Stream setup page scales its 1920x1080 stage to fit). 1920 = 1080p; 1280 = 720p,
# much less for Chrome to draw and ffmpeg to read. The horizontal output is the screen as is.
SW=${STAGE_W:-1920}; SH=$(( SW * 9 / 16 ))
DATA=/var/lib/chess-stream
export DISPLAY=:99 XDG_RUNTIME_DIR=/run/user/$(id -u)
mkdir -p "$XDG_RUNTIME_DIR" 2>/dev/null

trap 'kill $(jobs -p) 2>/dev/null' EXIT

# Virtual 1920x1080 screen.
Xvfb :99 -screen 0 ${SW}x${SH}x24 -nolisten tcp &
for i in $(seq 50); do [ -e /tmp/.X11-unix/X99 ] && break; sleep 0.2; done

# Virtual sound card: Chrome plays into the "chess" sink, ffmpeg records its monitor.
pulseaudio --kill 2>/dev/null; pulseaudio --start --exit-idle-time=-1 --disallow-exit
pactl load-module module-null-sink sink_name=chess sink_properties=device.description=chess >/dev/null
pactl set-default-sink chess
pactl list short sinks | grep -q chess || { echo "virtual sound card didn't start"; exit 1; }

# Chrome, full screen on the Stream setup page.
# Chrome runs at lower priority (CHROME_NICE) so the encoder always gets the CPU it needs: when the server is
# busy, the page animates a little less smoothly instead of the stream falling behind.
nice -n "${CHROME_NICE:-10}" google-chrome --kiosk --no-first-run --no-default-browser-check --noerrdialogs --disable-infobars \
  --hide-crash-restore-bubble --disable-session-crashed-bubble --disable-features=Translate,MediaRouter \
  --autoplay-policy=no-user-gesture-required --window-position=0,0 --window-size=$SW,$SH \
  --user-data-dir=$DATA/chrome "$SITE/${TALLY_KEY:+?tally=$TALLY_KEY}#/stream/$CHANNEL" >/dev/null 2>&1 &
sleep 12   # let the page load and the TV game start

# One capture, two outputs. Horizontal: the screen. Vertical (VERT_W x VERT_W*16/9, default 900x1600): clear bands at
# the top and bottom for the platform's banners, the board with its player bars, and under it only the Tactic Bingo
# grid (no title, LIVE or footer), big enough to read. Laid out in pixels of a 1080x1920 frame, then scaled:
#   VERT_TOP / VERT_BOTTOM  the bands (default 100 each)
#   VERT_BINGO_W            the grid's width (default 760); the board gets the height that's left, centred
# Cut from the Stream setup stage; stage positions are for 1920x1080 and c() scales them to the screen size. The
# Stream setup page's Vertical preview (play.css, .stream-stage.vertical) draws the same layout: keep them in step.
c() { echo $(( $1 * SW / 1920 / 2 * 2 )); }
VW=${VERT_W:-900}; VH=$(( VW * 16 / 9 / 2 * 2 ))
v() { echo $(( $1 * VW / 1080 / 2 * 2 )); }       # 1080-frame pixels -> output pixels
TOP=${VERT_TOP:-100}; BOT=${VERT_BOTTOM:-100}; GW=${VERT_BINGO_W:-760}
GH=$(( GW * 728 / 779 ))                          # bingo grid (779x728 on the stage: from its top edge, a little side margin for the glow)
BH=$(( 1920 - TOP - BOT - GH ))                   # board column (803x1010 on the stage: top bar to the bottom card's
BW=$(( BH * 803 / 1010 ))                         # edge) gets the rest, so the grid sits right under the bottom card
FC="[0:v]split=2[h][b];[b]split=2[b1][b2];\
[b1]crop=$(c 803):$(c 1010):$(c 1011):$(c 20),scale=$(v $BW):$(v $BH)[board];\
[b2]crop=$(c 779):$(c 728):$(c 129):$(c 253),scale=$(v $GW):$(v $GH)[bingo];\
[board]pad=$VW:$VH:(ow-iw)/2:$(v $TOP):black[t1];\
[t1][bingo]overlay=($VW-w)/2:$(v $(( TOP + BH )))[v]"
ENC="-c:v libx264 -preset $PRESET -b:v $BITRATE -maxrate $BITRATE -bufsize $BITRATE -x264-params nal-hrd=cbr -pix_fmt yuv420p -g $((FPS*2)) -r $FPS -c:a aac -b:a 160k -ar 48000 -ac 2"
IN="-thread_queue_size 1024 -f x11grab -framerate $FPS -video_size ${SW}x${SH} -draw_mouse 0 -i :99 -thread_queue_size 1024 -f pulse -i chess.monitor"

# Restream ingest: the same two URLs the OBS plugin uses, one key for both. The key lives in /etc/chess-stream/key.
URL_H=${STREAM_URL_H:-rtmp://live.restream.io/horizontal}; URL_V=${STREAM_URL_V:-rtmp://live.restream.io/vertical}
KEY=$(tr -d ' \r\n' < /etc/chess-stream/key 2>/dev/null)

if [ "$MODE" = test ] || [ -z "$KEY" ]; then
  echo "test mode: recording ${TEST_SECONDS}s to $DATA/test-h.flv and $DATA/test-v.flv"
  ffmpeg -hide_banner -loglevel warning -stats -y $IN -filter_complex "$FC" \
    -map "[h]" -map 1:a $ENC -t "$TEST_SECONDS" -f flv $DATA/test-h.flv \
    -map "[v]" -map 1:a $ENC -t "$TEST_SECONDS" -f flv $DATA/test-v.flv
  exit 0
fi

echo "live: streaming to $URL_H/<key> and $URL_V/<key>"
# Every 30 s, one health line in the journal (journalctl -u chess-stream | grep stats:). Speed should stay at 1.00x
# and dropped near 0; a speed under 1 means the server can't keep up and the stream lags.
STATS='BEGIN { FS = "=" } { v[$1] = $2 } $1 == "progress" { printf "stats: time %s, fps %s, speed %s, dropped %s, duplicated %s, bitrate %s\n", substr(v["out_time"], 1, 8), v["fps"], v["speed"], v["drop_frames"], v["dup_frames"], v["bitrate"]; fflush() }'
exec ffmpeg -hide_banner -loglevel warning -nostats -stats_period 30 -progress >(awk "$STATS") $IN -filter_complex "$FC" \
  -map "[h]" -map 1:a $ENC -f flv "$URL_H/$KEY" \
  -map "[v]" -map 1:a $ENC -f flv "$URL_V/$KEY"
