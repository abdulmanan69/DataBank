#!/bin/sh
# Install or update DataBank on a Linux server that has Docker.
#   first time:  git clone https://github.com/abdulmanan69/DataBank.git && cd DataBank && sh deploy.sh
#   update:      sh deploy.sh
set -e
cd "$(dirname "$0")"

command -v docker >/dev/null 2>&1 || { echo "Docker is not installed. Install it with:  curl -fsSL https://get.docker.com | sh"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The 'docker compose' plugin is missing. Install the docker-compose-plugin package."; exit 1; }

if [ ! -f .env ]; then
  gen() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
  APP="${APP_PASSWORD:-$(gen 16)}"
  cat > .env <<ENV
APP_PASSWORD=$APP
CLICKHOUSE_PASSWORD=$(gen 24)
DEDUPE_MODE=${DEDUPE_MODE:-phone_vehicle}
PORT=${PORT:-8080}
ENV
  chmod 600 .env
  echo "Created .env"
  echo "Web password: $APP   (stored in .env, change it there and run this script again)"
fi

[ -d .git ] && git pull --ff-only 2>/dev/null || true
docker compose up -d --build
PORT_NOW=$(grep '^PORT=' .env | cut -d= -f2)
echo "DataBank is running on port ${PORT_NOW:-8080}:  http://<server-ip>:${PORT_NOW:-8080}"
