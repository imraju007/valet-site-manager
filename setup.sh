#!/bin/bash
# Site Manager — first run on macOS.
#
#   bash setup.sh
#
# Starts the setup wizard. The wizard itself is a PHP page, so this script
# only makes sure PHP exists (installing Homebrew + PHP on a brand-new Mac),
# then serves the app on 127.0.0.1 and opens the wizard in your browser.
# Everything else — Valet, MySQL, WP-CLI, phpMyAdmin, cloudflared — is installed from
# the wizard.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8090}"

find_php() {
  for p in "$(command -v php 2>/dev/null || true)" /opt/homebrew/bin/php /usr/local/bin/php \
           "$HOME/Library/Application Support/Herd/bin/php"; do
    [ -n "$p" ] && [ -x "$p" ] && { echo "$p"; return 0; }
  done
  return 1
}

if ! PHP="$(find_php)"; then
  echo "PHP is not installed yet — installing it with Homebrew."
  if ! command -v brew >/dev/null 2>&1 && [ ! -x /opt/homebrew/bin/brew ] && [ ! -x /usr/local/bin/brew ]; then
    echo "Installing Homebrew first (it will ask for your Mac password)…"
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    if [ -x /opt/homebrew/bin/brew ] && ! grep -qs 'brew shellenv' "$HOME/.zprofile"; then
      echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> "$HOME/.zprofile"
    fi
  fi
  BREW="$(command -v brew || echo /opt/homebrew/bin/brew)"
  [ -x "$BREW" ] || BREW=/usr/local/bin/brew
  "$BREW" install php
  PHP="$(find_php)"
fi

URL="http://127.0.0.1:${PORT}/?setup"
echo
echo "Site Manager setup is running at $URL"
echo "Keep this window open until the wizard opens your dashboard, then press Ctrl+C."
echo

( sleep 1 && open "$URL" ) &
exec "$PHP" -S "127.0.0.1:${PORT}" -t "$DIR" "$DIR/includes/router.php"
