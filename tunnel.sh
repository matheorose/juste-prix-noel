#!/usr/bin/env bash
# Rend le jeu accessible depuis Internet, gratuitement, via un tunnel Cloudflare (sans compte).
# Le jeu doit déjà tourner (./lancer.sh). L'adresse publique est écrite dans url-publique.txt
# et le QR code de l'accueil l'utilise automatiquement (rechargez l'écran animateur).
cd "$(dirname "$0")"
PORT="${PORT:-3000}"
trap 'rm -f url-publique.txt; kill 0; exit 0' INT TERM
while true; do
  ./cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" 2>&1 | while IFS= read -r line; do
    url=$(printf '%s' "$line" | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | head -1)
    if [ -n "$url" ]; then
      echo "$url" > url-publique.txt
      echo ""
      echo "  🌍  Adresse publique des joueurs : $url/jouer"
      echo "      (rechargez l'écran animateur pour mettre à jour le QR code)"
      echo ""
    fi
  done
  echo "Tunnel coupé, reconnexion dans 5 s…"; sleep 5
done
