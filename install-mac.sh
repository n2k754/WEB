#!/bin/bash
# Installation de RugSniper sur Mac, sans blocage de macOS.
# Colle ceci dans le Terminal (Applications → Utilitaires → Terminal) :
#   curl -fsSL https://raw.githubusercontent.com/n2k754/web/claude/adoring-wright-3zpgtz/install-mac.sh | bash
#
# Pourquoi ça évite le message « protéger le Mac » : macOS bloque les fichiers téléchargés par un navigateur
# (marqués « en quarantaine »). Les fichiers téléchargés par le Terminal ne le sont pas.
# Ce script :
#   1. télécharge (ou met à jour) RugSniper dans ~/RugSniper, en gardant ton wallet et tes réglages (dossier data) ;
#   2. installe Node.js dans ~/RugSniper/node si le Mac n'en a pas (sans mot de passe administrateur), après contrôle d'empreinte ;
#   3. crée « RugSniper » sur le Bureau : double-clic pour lancer le bot, sans avertissement ;
#   4. lance le bot.
# Tout le script est dans une fonction : avec « curl | bash », rien ne s'exécute avant d'être entièrement téléchargé.

# N'efface que le dossier créé par mktemp ci-dessous, jamais autre chose.
rs_cleanup() {
  case "$RS_TMP" in
    */rugsniper.??????) [ -d "$RS_TMP" ] && rm -rf "$RS_TMP" ;;
  esac
}

main() {
  set -e
  local BRANCH="claude/adoring-wright-3zpgtz"
  local ZIP_URL="https://codeload.github.com/n2k754/web/zip/refs/heads/$BRANCH"
  local NODE_LINE="latest-v22.x"
  local DEST="${RUGSNIPER_HOME:-$HOME/RugSniper}"
  # Dossier temporaire à nous : variable globale (le nettoyage de fin la lit encore après main) et vérifiée avant effacement.
  RS_TMP="$(mktemp -d "${TMPDIR:-/tmp}/rugsniper.XXXXXX")"
  trap rs_cleanup EXIT
  local TMP="$RS_TMP"

  echo ""
  echo "  RugSniper · installation"
  echo "  ------------------------"

  # 1. Le bot
  echo "  1/4 Téléchargement de RugSniper…"
  curl -fsSL "$ZIP_URL" -o "$TMP/rs.zip" || { echo "  Téléchargement impossible : vérifie ta connexion internet."; return 1; }
  unzip -q "$TMP/rs.zip" -d "$TMP/src"
  local SRC; SRC="$(find "$TMP/src" -mindepth 1 -maxdepth 1 -type d | head -1)"
  [ -f "$SRC/rugsniper/desktop/server.js" ] || { echo "  Archive inattendue."; return 1; }
  mkdir -p "$DEST"
  # Mise à jour : on garde le wallet et les réglages (data), les composants déjà installés et Node.js.
  local KEEP="$TMP/keep"; mkdir -p "$KEEP"
  for d in rugsniper/data rugsniper/node_modules node; do
    if [ -e "$DEST/$d" ]; then mkdir -p "$KEEP/$(dirname "$d")"; mv "$DEST/$d" "$KEEP/$d"; fi
  done
  rm -rf "$DEST/rugsniper"
  cp -R "$SRC/rugsniper" "$DEST/rugsniper"
  cp "$SRC/RugSniper-Mac.command" "$DEST/RugSniper-Mac.command"
  chmod +x "$DEST/RugSniper-Mac.command"
  for d in rugsniper/data rugsniper/node_modules node; do
    if [ -e "$KEEP/$d" ]; then rm -rf "${DEST:?}/$d"; mv "$KEEP/$d" "$DEST/$d"; fi
  done
  echo "      → $DEST"

  # 2. Node.js (seulement s'il manque ou s'il est trop ancien)
  export PATH="$DEST/node/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
  local MAJOR=0
  command -v node >/dev/null 2>&1 && MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "${MAJOR:-0}" -ge 20 ]; then
    echo "  2/4 Node.js $(node -v) déjà présent."
  else
    local OS ARCH
    case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) echo "  Système non pris en charge."; return 1 ;; esac
    case "$(uname -m)" in arm64|aarch64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
    echo "  2/4 Installation de Node.js ($OS-$ARCH) dans $DEST/node…"
    local SUMS FILE SUM
    SUMS="$(curl -fsSL "https://nodejs.org/dist/$NODE_LINE/SHASUMS256.txt")"
    FILE="$(printf '%s\n' "$SUMS" | awk '{print $2}' | grep -E "^node-v[0-9.]+-$OS-$ARCH\.tar\.gz$" | head -1)"
    SUM="$(printf '%s\n' "$SUMS" | awk -v f="$FILE" '$2 == f {print $1}')"
    [ -n "$FILE" ] && [ -n "$SUM" ] || { echo "  Version de Node.js introuvable."; return 1; }
    curl -fsSL "https://nodejs.org/dist/$NODE_LINE/$FILE" -o "$TMP/$FILE"
    local GOT
    if command -v shasum >/dev/null 2>&1; then GOT="$(shasum -a 256 "$TMP/$FILE" | awk '{print $1}')"; else GOT="$(sha256sum "$TMP/$FILE" | awk '{print $1}')"; fi
    [ "$GOT" = "$SUM" ] || { echo "  Empreinte de Node.js incorrecte : téléchargement corrompu, relance la commande."; return 1; }
    rm -rf "$DEST/node"; mkdir -p "$DEST/node"
    tar -xzf "$TMP/$FILE" -C "$DEST/node" --strip-components 1
    echo "      → Node.js $("$DEST/node/bin/node" -v)"
  fi

  # 3. Composants du bot
  echo "  3/4 Composants du bot…"
  ( cd "$DEST/rugsniper" && npm install --omit=dev --no-audit --no-fund --loglevel=error --no-update-notifier ) || { echo "  Installation des composants impossible."; return 1; }

  # 4. Raccourci sur le Bureau (créé sur ce Mac : macOS ne le bloque pas)
  local DESK="$HOME/Desktop"
  if [ -d "$DESK" ]; then
    cat > "$DESK/RugSniper.command" <<EOF
#!/bin/bash
# Lance RugSniper (installé dans $DEST). Pour mettre à jour : relance la commande d'installation.
exec "$DEST/RugSniper-Mac.command"
EOF
    chmod +x "$DESK/RugSniper.command"
    echo "  4/4 Raccourci créé : « RugSniper » sur ton Bureau (double-clic pour lancer le bot)."
  else
    echo "  4/4 Pour relancer le bot : double-clic sur $DEST/RugSniper-Mac.command"
  fi

  echo ""
  echo "  Installation terminée. Lancement du bot…"
  rs_cleanup   # exec ci-dessous ne passe pas par le nettoyage de fin
  [ -n "$RUGSNIPER_NO_LAUNCH" ] && return 0
  # Le Terminal reste attaché à la fenêtre (pas au téléchargement) : le bot tourne jusqu'à ce qu'on ferme la fenêtre.
  if (: < /dev/tty) 2>/dev/null; then exec "$DEST/RugSniper-Mac.command" < /dev/tty; else exec "$DEST/RugSniper-Mac.command"; fi
}

main "$@"
