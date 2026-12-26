#!/usr/bin/env bash
# Offline copy e2e: what one visit keeps, and the game with the line cut. See
# offline-copy.mjs, which serves dist/ itself (its own port), old build and new.
#
#   ./e2e/run-offline-copy.sh   (E2E_OUT=dir to redirect screenshots)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[offline-copy] building…"
pnpm exec vite build >/dev/null
node e2e/offline-copy.mjs
