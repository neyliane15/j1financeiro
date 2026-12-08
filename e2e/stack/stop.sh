#!/usr/bin/env bash
# Para a stack E2E iniciada por start.sh e apaga o estado (banco temporário).
set -uo pipefail
STATE="${E2E_STATE_DIR:-/tmp/j1e2e}"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -d "$STATE" ] || exit 0
for svc in gateway fn postgrest; do
  if [ -f "$STATE/$svc.pid" ]; then
    kill "$(cat "$STATE/$svc.pid")" 2>/dev/null || true
    rm -f "$STATE/$svc.pid"
  fi
done
if [ -d "$STATE/pgdata" ]; then
  if [ "$(id -u)" = "0" ]; then
    runuser -u postgres -- "$PG_BIN/pg_ctl" -D "$STATE/pgdata" -m immediate stop >/dev/null 2>&1 || true
  else
    "$PG_BIN/pg_ctl" -D "$STATE/pgdata" -m immediate stop >/dev/null 2>&1 || true
  fi
fi
if [ "${KEEP_STATE:-0}" != "1" ]; then rm -rf "$STATE"; fi
echo "stack parada"
