#!/bin/sh
# One-command install for a fresh Ubuntu / Debian server. Run as root:
#   curl -fsSL https://raw.githubusercontent.com/abdulmanan69/DataBank/main/install.sh | sudo sh
# It installs git and Docker if they are missing, downloads DataBank to /opt/databank,
# starts it, and opens the port in ufw when ufw is on. Run it again to update.
set -e
DIR="${DATABANK_DIR:-/opt/databank}"
REPO="https://github.com/abdulmanan69/DataBank.git"

[ "$(id -u)" = "0" ] || { echo "Run this as root:  sudo sh install.sh"; exit 1; }

if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "Installing git and curl..."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl ca-certificates >/dev/null
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | sh
fi
if command -v systemctl >/dev/null 2>&1; then systemctl enable --now docker >/dev/null 2>&1 || true; fi

if [ -d "$DIR/.git" ]; then
  echo "Updating $DIR..."
  git -C "$DIR" pull --ff-only
else
  echo "Downloading DataBank to $DIR..."
  git clone --depth 1 "$REPO" "$DIR"
fi

sh "$DIR/deploy.sh"

PORT_NOW=$(grep '^PORT=' "$DIR/.env" | cut -d= -f2)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "${PORT_NOW:-8080}/tcp" >/dev/null && echo "Opened port ${PORT_NOW:-8080} in ufw."
fi
