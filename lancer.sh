#!/usr/bin/env bash
# Lance le Juste Prix de Noël puis ouvre l'écran animateur dans le navigateur.
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --no-fund --no-audit
( sleep 1.5; xdg-open "http://localhost:3000" >/dev/null 2>&1 || open "http://localhost:3000" >/dev/null 2>&1 ) &
node server.js
