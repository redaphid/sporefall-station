#!/usr/bin/env bash
# A deploy lands under an open page: see after-a-deploy.mjs, which serves both builds
# itself (its own port).
#
#   ./e2e/run-after-a-deploy.sh   (E2E_OUT=dir to redirect screenshots)
set -euo pipefail
cd "$(dirname "$0")/.."

OLD_DIST="$(mktemp -d)"
trap 'rm -rf "$OLD_DIST"' EXIT
echo "[after-a-deploy] building this version, and the one before…"
pnpm exec vite build >/dev/null
# Without git the build calls itself "dev": another version, so other script names.
GIT_DIR=/dev/null pnpm exec vite build --outDir "$OLD_DIST" --emptyOutDir >/dev/null
OLD_DIST="$OLD_DIST" node e2e/after-a-deploy.mjs
