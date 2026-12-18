#!/bin/bash
# RugSniper pour MacBook (Apple Silicon M1 à M4, ou Intel) : double-clique ce fichier.
# La toute première fois, macOS peut le bloquer : voir « Installation sur Mac » dans rugsniper/README.md.
# Pour arrêter le bot : ferme cette fenêtre Terminal, ou appuie sur Ctrl+C.

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR/rugsniper" || { echo "Dossier rugsniper introuvable à côté de ce fichier."; read -r; exit 1; }
PORT="${PORT:-7777}"
URL="http://localhost:$PORT"
pause() { read -r -p "Appuie sur Entrée pour fermer…"; }
openurl() { open "$1" 2>/dev/null || xdg-open "$1" 2>/dev/null; }

# Un double-clic dans le Finder n'a pas le PATH du Terminal : on ajoute les emplacements habituels de Node.js
# (installeur officiel, Homebrew sur puce Apple ou Intel, nvm, Volta).
export PATH="$DIR/node/bin:/usr/local/bin:/opt/homebrew/bin:$HOME/.volta/bin:$PATH"   # $DIR/node : Node.js installé par install-mac.sh
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1; fi

# Fichiers téléchargés : macOS les marque « en quarantaine » et peut refuser de les lancer.
command -v xattr >/dev/null 2>&1 && xattr -dr com.apple.quarantine "$DIR" 2>/dev/null

echo ""
echo "  RugSniper · bot de sniping de memecoins Solana"
echo "  ----------------------------------------------"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  Node.js n'est pas installé sur ce Mac."
  echo "  Le plus simple : colle cette commande dans le Terminal, elle installe tout :"
  echo "    curl -fsSL https://raw.githubusercontent.com/n2k754/web/claude/adoring-wright-3zpgtz/install-mac.sh | bash"
  echo "  Ou à la main :"
  echo "  1. Sur la page qui s'ouvre, télécharge le « macOS Installer (.pkg) », version LTS."
  echo "  2. Installe-le (double-clic, Continuer, Installer)."
  echo "  3. Relance ce fichier."
  openurl "https://nodejs.org/fr/download"
  pause; exit 1
fi
MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)"
if [ "${MAJOR:-0}" -lt 20 ]; then
  echo ""
  echo "  Node.js $(node -v) est trop ancien : il faut la version 20 ou plus récente (LTS)."
  openurl "https://nodejs.org/fr/download"
  pause; exit 1
fi

# Déjà lancé (autre fenêtre) : on ouvre seulement le tableau de bord.
if curl -s -o /dev/null --max-time 2 "$URL/api/state" 2>/dev/null; then
  echo "  Le bot tourne déjà : ouverture de $URL"
  openurl "$URL"
  exit 0
fi

if [ ! -d node_modules/@solana/web3.js ] || [ ! -d node_modules/bs58 ]; then
  echo ""
  echo "  Première installation des composants (1 à 2 minutes)…"
  npm install --omit=dev --no-audit --no-fund || { echo "  Installation impossible : vérifie ta connexion internet puis relance."; pause; exit 1; }
fi

# Ouvre le navigateur dès que le bot répond.
( for _ in $(seq 1 60); do
    if curl -s -o /dev/null --max-time 1 "$URL/api/state" 2>/dev/null; then openurl "$URL"; exit 0; fi
    sleep 0.5
  done ) &

echo ""
echo "  Tableau de bord : $URL"
echo "  Garde cette fenêtre ouverte : la fermer arrête le bot."
if command -v caffeinate >/dev/null 2>&1; then
  echo "  Le Mac ne se met pas en veille tant que le bot tourne (sur batterie, rabattre l'écran l'endort quand même : branche le chargeur)."
  echo ""
  # caffeinate -ims (ci-dessous) : pas de veille d’inactivité, disque actif, pas de veille système sur secteur
fi
echo ""
# Boucle : si le bot plante (code 75), il redémarre tout seul et reprend ses positions. Ctrl+C ou fermer la fenêtre l'arrête.
while :; do
  if command -v caffeinate >/dev/null 2>&1; then caffeinate -ims node desktop/server.js; else node desktop/server.js; fi
  code=$?
  [ "$code" -eq 75 ] || exit "$code"
  echo "  Le bot a rencontré une erreur : redémarrage dans 5 s…"
  sleep 5
done
