#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/mimo-proxy.config.json" ] || [ -x "$SCRIPT_DIR/mimo-proxy" ]; then
  DIR="$SCRIPT_DIR"
else
  DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
fi
cd "$DIR"

if [ -x "./mimo-proxy" ]; then
  exec ./mimo-proxy --config ./mimo-proxy.config.json
fi

if command -v node >/dev/null 2>&1; then
  exec node ./src/mimo-proxy-service.cjs --config ./mimo-proxy.config.json
fi

echo "Node.js was not found, and no packaged mimo-proxy binary exists."
echo "Install Node.js or run npm run package:mac to create the binary."
printf "Press Enter to close..."
read _unused
