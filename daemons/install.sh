#!/bin/bash
# Install the daemon copy under ~/bin. Does not enable or start units.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="/home/papa/bin/bot-allocation"
NODE="/home/papa/.nvm/versions/node/v24.21.0/bin"
CONFIG="/home/papa/.config/bot-allocation"
LOGS="/home/papa/logs"

mkdir -p "$PREFIX/bin" "$CONFIG" "$LOGS"

PATH="$NODE:$PATH" npm --prefix "$ROOT" ci
PATH="$NODE:$PATH" npm --prefix "$ROOT" run build

rsync -a --delete \
  --exclude node_modules \
  "$ROOT/dist/" "$PREFIX/dist/"
rsync -a --delete "$ROOT/strategies/" "$PREFIX/strategies/"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$PREFIX/"

PATH="$NODE:$PATH" npm --prefix "$PREFIX" ci --omit=dev

write_exec() {
  local path="$1"
  local body="$2"
  printf '%s\n' "$body" > "$path"
  chmod 755 "$path"
}

write_exec "$PREFIX/bin/bot-allocation" "#!/bin/sh
cd \"$PREFIX\"
export PATH=\"$NODE:\$PATH\"
exec node dist/index.js \"\$@\""

if [[ ! -f "$CONFIG/.env" && -f "$ROOT/.env" ]]; then
  cp "$ROOT/.env" "$CONFIG/.env"
  chmod 600 "$CONFIG/.env"
fi

if [[ ! -f "$LOGS/allocation.log" && -f "$ROOT/logs/allocation.log" ]]; then
  cp "$ROOT/logs/allocation.log" "$LOGS/allocation.log"
fi
