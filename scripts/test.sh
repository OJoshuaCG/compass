#!/usr/bin/env bash
# Pruebas con salida mínima: nada por prueba ni por paquete que pasa; por falla, archivo, prueba y
# error; y una línea final con el conteo (ver README, «Pruebas»).
#
#   pnpm test                      todo (menos `latency`, que corre aparte: `pnpm test:latency`)
#   pnpm test:quick [ref]          solo lo afectado por lo no commiteado (o por `ref`, p. ej. HEAD~1)
#   ... --project @iam/web         cualquier opción de Vitest va al final y se pasa tal cual
#
# Es UN solo Vitest desde la raíz y no `turbo run test`: tarda lo mismo y imprime una línea en vez
# de miles (varios paquetes, cada uno con su cabecera y su resumen). El costo es perder la caché de
# turbo para las pruebas, que solo acertaba si nada había cambiado.
# Con `--changed`, si cambia `db` o `contracts` Vitest corre todo: ver `forceRerunTriggers` en
# `vitest.config.ts`.
set -euo pipefail
cd "$(dirname "$0")/.."

# Un `--` inicial (de `pnpm x -- ...`) se ignora.
[[ "${1:-}" == "--" ]] && shift

changed_args=()
if [[ "${1:-}" == "--changed" ]]; then
  shift
  changed_args=(--changed)
  if [[ $# -gt 0 && "$1" != -* ]]; then
    changed_args+=("$1")
    shift
  fi
fi

# `db` y `contracts` se resuelven desde `dist`: sin compilar, las pruebas verían código viejo. Lo
# demás se importa desde su fuente (`i18n`, `ui`) o nadie lo importa (las apps). Con la caché de
# turbo es casi instantáneo; el ruido solo se muestra si la compilación falla.
build_log=$(pnpm exec turbo run build --filter=@iam/db --filter=@iam/contracts --output-logs=errors-only 2>&1) || {
  echo "$build_log"
  exit 1
}

# Con Podman sin privilegios, las pruebas con contenedor propio (p. ej. el SMTP de pruebas) necesitan
# el socket del usuario y Ryuk apagado (ver README). Si ya lo definiste, se respeta.
podman_socket="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/podman/podman.sock"
if [[ -z "${DOCKER_HOST:-}" && -S "$podman_socket" ]]; then
  export DOCKER_HOST="unix://${podman_socket}"
  export TESTCONTAINERS_RYUK_DISABLED=true
fi

# El aviso experimental de Web Crypto sale una vez por proceso de prueba y no aporta nada.
export NODE_OPTIONS="--disable-warning=ExperimentalWarning ${NODE_OPTIONS:-}"

# `latency` (ADR 0023) mide tiempos de bloqueo y por eso corre aparte con `pnpm test:latency`.
# `--silent=passed-only` calla lo que imprimen las pruebas que pasan.
exec pnpm exec vitest run "${changed_args[@]}" --project '!latency' --silent=passed-only \
  --reporter=./scripts/quiet-reporter.ts "$@"
