#!/usr/bin/env bash
# Light art e2e: the art in one download, and the files behind it when that download
# is missing, cut off, garbled or silent. See light-art.mjs, which serves dist/
# itself (its own port), because a well-behaved server would prove nothing.
#
#   ./e2e/run-light-art.sh   (E2E_OUT=dir to redirect screenshots)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[light-art] building…"
pnpm exec vite build >/dev/null
node e2e/light-art.mjs
