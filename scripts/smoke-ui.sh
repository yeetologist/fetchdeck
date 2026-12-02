#!/usr/bin/env bash
set -u
bin="${1:-target/debug/fetchdeck}"
[ -f "$bin.exe" ] && bin="$bin.exe"
FETCHDECK_DATA_DIR="$(mktemp -d)"
export FETCHDECK_DATA_DIR
"$bin" &
pid=$!
sleep "${SMOKE_SECS:-10}"
if kill -0 "$pid" 2>/dev/null; then
  kill "$pid"
  echo "smoke: $bin still running after ${SMOKE_SECS:-10}s, ok"
else
  wait "$pid"
  echo "smoke: $bin exited early with code $?" >&2
  exit 1
fi
