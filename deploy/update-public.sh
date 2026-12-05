#!/usr/bin/env bash
# Update the public site (chesseffects.app) to the latest main and rebuild it.
# Run on the server: ~/chess-webapp-public/deploy/update-public.sh
# dist/ is tracked in git (it's the private build), so throw away the local public build before pulling.
set -euo pipefail
cd "$(dirname "$0")/.."
git checkout -q -- dist
git clean -fdq dist
git pull -q --ff-only
npm ci --silent
npm run build:public
