#!/usr/bin/env bash
# #147 fire on a wet body: the steam puff. Builds, serves the real pixi bundle on
# its own port, injects the causeway worlds (?world=@inline), and records asserted
# mp4s + stills of one round drying a body and of the tide dousing a crew.
# Artifacts land in E2E_OUT (and E2E_SHARE when set).
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-4147}"
export BASE_URL="http://localhost:${PORT}"
export E2E_OUT="${E2E_OUT:-e2e/output}"

echo "[steam] building…"
pnpm exec vite build >/dev/null

echo "[steam] serving on :${PORT}…"
pnpm exec vite preview --port "$PORT" --strictPort >/tmp/e2e-steam-preview.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT

for _ in $(seq 1 40); do
  if curl -sf -o /dev/null "$BASE_URL/"; then break; fi
  sleep 0.25
done

# Own-server check: make sure THIS run's preview answers, not a stale neighbor.
if ! curl -sf -o /dev/null "$BASE_URL/"; then
  echo "[steam] preview server on :${PORT} never came up" >&2
  exit 1
fi
if ! kill -0 "$SERVER" 2>/dev/null; then
  echo "[steam] :${PORT} is answering but our server died — another process owns the port" >&2
  exit 1
fi

rc=0
node e2e/feature-steam.mjs || rc=1

echo "[steam] done. artifacts in $E2E_OUT"
exit "$rc"
