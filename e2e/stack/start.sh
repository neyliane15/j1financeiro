#!/usr/bin/env bash
# Sobe a stack "Supabase local" para os testes E2E (sem Docker):
#   PostgreSQL temporário  -> :54322  (stub do Supabase + migrations)
#   PostgREST              -> :54323
#   Edge Function (Deno)   -> :54324  (supabase/functions/admin-users)
#   Gateway Node           -> :54321  (/rest/v1, /auth/v1 [mini-GoTrue], /functions/v1)
# e aplica o seed E2E (admin + supabase/seed.sql + usuário demo).
#
# Uso: bash e2e/stack/start.sh        (recria tudo do zero)
#      SKIP_SEED=1 bash e2e/stack/start.sh
# Binários: postgrest e deno no PATH ou em e2e/.bin/ (ou E2E_BIN_DIR).
set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E2E_DIR="$(dirname "$STACK_DIR")"
ROOT="$(dirname "$E2E_DIR")"
STATE="${E2E_STATE_DIR:-/tmp/j1e2e}"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
export PG_BIN
PG_PORT="${E2E_PG_PORT:-54322}"
PGRST_PORT="${E2E_PGRST_PORT:-54323}"
FN_PORT="${E2E_FN_PORT:-54324}"
GATEWAY_PORT="${E2E_GATEWAY_PORT:-54321}"
JWT_SECRET="${E2E_JWT_SECRET:-super-secret-jwt-token-with-at-least-32-characters-long}"

find_bin() {
  local name="$1"
  if [ -n "${E2E_BIN_DIR:-}" ] && [ -x "$E2E_BIN_DIR/$name" ]; then echo "$E2E_BIN_DIR/$name"; return; fi
  if [ -x "$E2E_DIR/.bin/$name" ]; then echo "$E2E_DIR/.bin/$name"; return; fi
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return; fi
  echo "Binário '$name' não encontrado (PATH, e2e/.bin ou E2E_BIN_DIR)" >&2
  exit 2
}
POSTGREST="$(find_bin postgrest)"
DENO="$(find_bin deno)"

# Para qualquer stack anterior
bash "$STACK_DIR/stop.sh" >/dev/null 2>&1 || true

mkdir -p "$STATE"
chmod 755 "$STATE"
DATA="$STATE/pgdata"

RUN=()
if [ "$(id -u)" = "0" ]; then
  id postgres >/dev/null 2>&1 || { echo "Rodando como root e usuário 'postgres' não existe" >&2; exit 2; }
  RUN=(runuser -u postgres --)
  mkdir -p "$DATA"; chown postgres "$DATA"
fi

echo "==> PostgreSQL em :$PG_PORT ($STATE)"
"${RUN[@]}" "$PG_BIN/initdb" -D "$DATA" -U postgres -A trust --no-sync -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$DATA" -l "$DATA/pg.log" -w \
  -o "-p $PG_PORT -k $DATA -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off" \
  start >/dev/null

PSQL=("$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PG_PORT" -U postgres -d postgres)
apply() { echo "    $(basename "$1")"; "${PSQL[@]}" -f "$1" >/dev/null; }

echo "==> Schema"
apply "$ROOT/supabase/tests/00_supabase_stub.sql"
apply "$STACK_DIR/sql/01_auth_extra.sql"
for f in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do apply "$f"; done

echo "==> PostgREST em :$PGRST_PORT"
cat > "$STATE/postgrest.conf" <<CONF
db-uri = "postgres://authenticator@127.0.0.1:$PG_PORT/postgres"
db-schemas = "public"
db-anon-role = "anon"
db-channel-enabled = true
jwt-secret = "$JWT_SECRET"
server-host = "127.0.0.1"
server-port = $PGRST_PORT
db-pool = 20
log-level = "error"
CONF
nohup "$POSTGREST" "$STATE/postgrest.conf" >"$STATE/postgrest.log" 2>&1 &
echo $! > "$STATE/postgrest.pid"

echo "==> Edge Function admin-users em :$FN_PORT"
ANON_KEY="$(cd "$STACK_DIR" && node -e "import('./config.mjs').then(m=>process.stdout.write(m.ANON_KEY))")"
SERVICE_KEY="$(cd "$STACK_DIR" && node -e "import('./config.mjs').then(m=>process.stdout.write(m.SERVICE_ROLE_KEY))")"
FN_PORT="$FN_PORT" FN_ENTRY="$ROOT/supabase/functions/admin-users/index.ts" \
  SUPABASE_URL="http://localhost:$GATEWAY_PORT" SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY" \
  nohup "$DENO" run --allow-net --allow-env --allow-read "$STACK_DIR/fn-wrapper.ts" >"$STATE/fn.log" 2>&1 &
echo $! > "$STATE/fn.pid"

echo "==> Gateway em :$GATEWAY_PORT"
PG_BIN="$PG_BIN" nohup node "$STACK_DIR/gateway.mjs" >"$STATE/gateway.log" 2>&1 &
echo $! > "$STATE/gateway.pid"

wait_http() {
  local url="$1" name="$2" tries="${3:-120}"
  for _ in $(seq "$tries"); do
    if curl -s -o /dev/null --max-time 2 "$url"; then return 0; fi
    sleep 0.5
  done
  echo "Timeout aguardando $name ($url). Logs em $STATE" >&2
  exit 1
}
wait_http "http://127.0.0.1:$PGRST_PORT/" PostgREST
wait_http "http://127.0.0.1:$GATEWAY_PORT/health" Gateway
# a primeira execução do Deno baixa npm:@supabase/supabase-js
for _ in $(seq 240); do
  if grep -q "ouvindo" "$STATE/fn.log" 2>/dev/null; then break; fi
  if ! kill -0 "$(cat "$STATE/fn.pid")" 2>/dev/null; then echo "Edge Function caiu:" >&2; cat "$STATE/fn.log" >&2; exit 1; fi
  sleep 0.5
done
grep -q "ouvindo" "$STATE/fn.log" || { echo "Timeout aguardando a Edge Function" >&2; cat "$STATE/fn.log" >&2; exit 1; }

if [ "${SKIP_SEED:-0}" != "1" ]; then
  echo "==> Seed"
  PG_BIN="$PG_BIN" bash "$STACK_DIR/seed.sh"
fi

echo "OK: stack no ar — SUPABASE_URL=http://localhost:$GATEWAY_PORT (estado em $STATE)"
