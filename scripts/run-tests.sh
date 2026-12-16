#!/usr/bin/env bash
# Runs the AAO engine regression tests.
#
# How to use it:
#   1. Start the app first:  npm run tauri dev
#   2. In a second terminal:  bash scripts/run-tests.sh
#
# What it does:
#   - Copies engine/tests/ into the dev resource directory
#   - Reads the server port out of .server_port
#   - Opens the test runner in your default browser

set -euo pipefail
cd "$(dirname "$0")/.."

# --- Copy tests into the dev resource directory ---
# In dev mode, Tauri serves from target/debug/engine/, not from the source engine/ tree.
# The tests/ dir isn't listed in tauri.conf.json resources, so this script syncs it by hand.
TARGETS=(
    "src-tauri/target/debug/engine/tests"
    "src-tauri/target/release/engine/tests"
)

synced=false
for target_dir in "${TARGETS[@]}"; do
    parent="$(dirname "$target_dir")"
    if [ -d "$parent" ]; then
        # Sync with cp -r, which overwrites the existing copy
        rm -rf "$target_dir"
        cp -r engine/tests "$target_dir"
        echo "[run-tests] Synced engine/tests/ -> $target_dir"
        synced=true
    fi
done

if [ "$synced" = false ]; then
    echo "[run-tests] WARNING: No target/*/engine/ directory found."
    echo "            Make sure 'npm run tauri dev' has been run at least once."
fi

# --- Locate the server port ---
PORT_FILE=""
for pf in "src-tauri/target/debug/engine/.server_port" "src-tauri/target/release/engine/.server_port"; do
    if [ -f "$pf" ]; then
        PORT_FILE="$pf"
        break
    fi
done

if [ -z "$PORT_FILE" ]; then
    echo "[run-tests] ERROR: .server_port file not found."
    echo "            Start the app first: npm run tauri dev"
    exit 1
fi

PORT=$(cat "$PORT_FILE")
if [ -z "$PORT" ]; then
    echo "[run-tests] ERROR: .server_port file is empty."
    exit 1
fi

URL="http://localhost:${PORT}/tests/test_runner.html"
echo "[run-tests] Server port: $PORT"
echo "[run-tests] Opening: $URL"

# --- Open the test runner in the default browser ---
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) start "$URL" ;;
    Darwin*)               open "$URL" ;;
    *)                     xdg-open "$URL" 2>/dev/null || echo "Open manually: $URL" ;;
esac
