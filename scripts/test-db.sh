#!/usr/bin/env bash
# PostgreSQL de pruebas persistente y en memoria, reutilizado por `db` y `api` (ver README, «Pruebas»).
# Uso: scripts/test-db.sh start|stop. Con Docker: CONTAINER_ENGINE=docker.
set -euo pipefail

ENGINE="${CONTAINER_ENGINE:-podman}"
NAME=iam-test-db
PORT=55432
MEMORY_LIMIT=4g
STARTUP_WAIT_SECONDS=30

# Se pregunta a Postgres y no a `ps`: tras morir el contenedor, Podman puede seguir diciendo «Up».
is_ready() { "$ENGINE" exec "$NAME" pg_isready -U test -q 2>/dev/null; }

start() {
  if is_ready; then
    echo "ya está encendido en 127.0.0.1:${PORT}"
    return
  fi
  # Detenido o con estado viejo: no hay datos que conservar, así que se recrea en vez de reanimarlo.
  "$ENGINE" rm -f "$NAME" >/dev/null 2>&1 || true
  # Sin fsync ni escritura de páginas completas: es desechable y no necesita sobrevivir a una
  # caída. Los datos NO van en tmpfs: en el pico de una corrida completa hay cientos de bases a la
  # vez y esa memoria no se puede recuperar, así que el kernel mataba el contenedor por OOM; en
  # disco, la caché sí es recuperable. El usuario y la contraseña son de pruebas, no secretos.
  "$ENGINE" run -d --name "$NAME" --memory "$MEMORY_LIMIT" -p "127.0.0.1:${PORT}:5432" \
    -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=postgres \
    postgres:18-alpine \
    -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=300 >/dev/null
  for _ in $(seq 1 "$STARTUP_WAIT_SECONDS"); do
    if is_ready; then
      echo "listo en 127.0.0.1:${PORT}; las pruebas lo usan solas"
      return
    fi
    sleep 1
  done
  echo "no respondió en ${STARTUP_WAIT_SECONDS} s" >&2
  exit 1
}

case "${1:-}" in
  start) start ;;
  stop) "$ENGINE" stop "$NAME" >/dev/null && echo "apagado (los datos se pierden al borrarlo, y no importa)" ;;
  *) echo "uso: $0 start|stop" >&2; exit 2 ;;
esac
