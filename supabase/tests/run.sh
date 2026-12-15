#!/usr/bin/env bash
# Roda os testes SQL do backend num cluster PostgreSQL temporário.
# Uso: supabase/tests/run.sh
# Variáveis opcionais: PG_BIN (dir dos binários), PGPORT_TEST (porta), KEEP_DB=1.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPA_DIR="$(dirname "$SCRIPT_DIR")"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PORT="${PGPORT_TEST:-$((55000 + RANDOM % 5000))}"
# /tmp por padrão: o usuário postgres precisa conseguir acessar o diretório
WORK="$(mktemp -d "${J1_TEST_TMP:-/tmp}/j1pg.XXXXXX")"
DATA="$WORK/data"
LOG="$WORK/pg.log"

# initdb/postgres não rodam como root
RUN=()
if [ "$(id -u)" = "0" ]; then
  id postgres >/dev/null 2>&1 || { echo "Rodando como root e usuário 'postgres' não existe" >&2; exit 2; }
  chown postgres "$WORK"
  RUN=(runuser -u postgres --)
fi

cleanup() {
  "${RUN[@]}" "$PG_BIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  if [ "${KEEP_DB:-0}" != "1" ]; then rm -rf "$WORK"; else echo "Cluster mantido em $WORK"; fi
}
trap cleanup EXIT

"${RUN[@]}" "$PG_BIN/initdb" -D "$DATA" -U postgres -A trust --no-sync -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$DATA" -l "$LOG" -w \
  -o "-p $PORT -k $WORK -c listen_addresses='' -c fsync=off" start >/dev/null

PSQL=("${RUN[@]}" "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$WORK" -p "$PORT" -U postgres)
"${PSQL[@]}" -d postgres -c "create database j1test" >/dev/null

run_file() {
  echo "==> $(basename "$1")"
  "${PSQL[@]}" -d j1test -f "$1"
}

run_file "$SCRIPT_DIR/00_supabase_stub.sql"
for f in $(ls "$SUPA_DIR"/migrations/*.sql 2>/dev/null | sort); do run_file "$f"; done
if [ -f "$SUPA_DIR/seed.sql" ] && [ "${RUN_SEED:-1}" = "1" ]; then
  # seed é aplicado num banco separado para não interferir nos testes
  "${PSQL[@]}" -d postgres -c "create database j1seed template j1test" >/dev/null
  echo "==> seed.sql (banco j1seed)"
  "${PSQL[@]}" -d j1seed -f "$SUPA_DIR/seed.sql"
fi
for f in $(ls "$SCRIPT_DIR"/*_test.sql 2>/dev/null | sort); do run_file "$f"; done

echo "OK: todos os testes passaram"
