#!/bin/bash
# RugSniper PC pour Mac (et Linux) : double-clique ce fichier.
cd "$(dirname "$0")/rugsniper" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js n'est pas installé. Installe la version LTS depuis https://nodejs.org puis relance ce fichier."
  open "https://nodejs.org/fr/download" 2>/dev/null || xdg-open "https://nodejs.org/fr/download" 2>/dev/null
  read -r -p "Appuie sur Entrée pour fermer…"
  exit 1
fi
if [ ! -d node_modules/@solana/web3.js ]; then
  echo "Première installation des composants, patiente 1 à 2 minutes…"
  npm install --omit=dev --no-audit --no-fund || { echo "Installation impossible : vérifie ta connexion internet."; read -r; exit 1; }
fi
( sleep 2; open "http://localhost:7777" 2>/dev/null || xdg-open "http://localhost:7777" 2>/dev/null ) &
node desktop/server.js
