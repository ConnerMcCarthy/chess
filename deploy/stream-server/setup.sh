#!/bin/bash
# One-time setup on a fresh Ubuntu 24.04 EC2 server (run with sudo from this folder). Installs Chrome, ffmpeg, a
# virtual screen and sound card, and the chess-stream services. Doesn't touch the Restream key: put it in
# /etc/chess-stream/key yourself (one line, chmod 600, owner streamer).
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq xvfb pulseaudio pulseaudio-utils ffmpeg fonts-noto-color-emoji fonts-inter fonts-dejavu-core wget ca-certificates
if ! command -v google-chrome >/dev/null; then
  wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  apt-get install -yq /tmp/chrome.deb
fi
id streamer >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin streamer
loginctl enable-linger streamer || true
# stream.sh runs its own PulseAudio (a virtual sound card); the per-user socket-activated one would take its socket.
systemctl --global mask pulseaudio.socket pulseaudio.service
systemctl restart "user@$(id -u streamer).service" || true
install -d -o streamer -g streamer /var/lib/chess-stream
install -d -m 750 -o root -g streamer /etc/chess-stream
[ -f /etc/chess-stream/env ] || install -m 640 -o root -g streamer env.example /etc/chess-stream/env
install -D -m 755 stream.sh /opt/chess-stream/stream.sh
install -m 755 mem-sample.sh /opt/chess-stream/mem-sample.sh
install -m 644 chess-stream.service chess-stream-autostop.service chess-stream-mem.service chess-stream-mem.timer chess-stream-restart.service chess-stream-restart.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable chess-stream-autostop.service
systemctl enable chess-stream.service
systemctl enable --now chess-stream-mem.timer
systemctl enable --now chess-stream-restart.timer
[ -e /etc/chess-stream/key ] || install -m 600 -o streamer -g streamer /dev/null /etc/chess-stream/key
echo "Done. Add the key to /etc/chess-stream/key, then: sudo systemctl start chess-stream (no key = test recording)."
