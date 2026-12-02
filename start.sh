#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_PORT="${BACKEND_PORT:-8010}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"

echo "Starting SME Digital CFO..."
echo "  Backend : http://127.0.0.1:${BACKEND_PORT}"
echo "  Frontend: http://127.0.0.1:${FRONTEND_PORT}"

(
  cd "${ROOT_DIR}/backend"
  exec python3 -m uvicorn main:app --host 127.0.0.1 --port "${BACKEND_PORT}"
) &
BACKEND_PID=$!

cleanup() {
  kill "${BACKEND_PID}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

cd "${ROOT_DIR}/frontend"
VITE_API_TARGET="http://127.0.0.1:${BACKEND_PORT}" VITE_PORT="${FRONTEND_PORT}" \
  npx vite --host 127.0.0.1 --port "${FRONTEND_PORT}"
