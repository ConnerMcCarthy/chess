#!/bin/bash
# Every 15 minutes while streaming (chess-stream-mem.timer): one line of memory use in /var/lib/chess-stream/mem.log,
# to see whether the stream page's memory keeps climbing over a long stream (a slow leak) or levels off.
# Columns, all MB: available (whole server), the page (Chrome's largest renderer), all of Chrome, ffmpeg, Xvfb.
systemctl is-active -q chess-stream || exit 0
LOG=/var/lib/chess-stream/mem.log
rss() { ps -C "$1" -o rss= -o args= 2>/dev/null; }
page=$(rss chrome | awk '/--type=renderer/ { if ($1 > m) m = $1 } END { printf "%d", m / 1024 }')
chrome=$(rss chrome | awk '{ s += $1 } END { printf "%d", s / 1024 }')
ff=$(rss ffmpeg | awk '{ s += $1 } END { printf "%d", s / 1024 }')
xv=$(rss Xvfb | awk '{ s += $1 } END { printf "%d", s / 1024 }')
avail=$(awk '/MemAvailable/ { printf "%d", $2 / 1024 }' /proc/meminfo)
since=$(systemctl show chess-stream -p ActiveEnterTimestamp --value)
[ -s "$LOG" ] || echo "time, streaming since, available, page, chrome, ffmpeg, xvfb (MB)" > "$LOG"
echo "$(date '+%F %I:%M %p'), $since, $avail, $page, $chrome, $ff, $xv" >> "$LOG"
