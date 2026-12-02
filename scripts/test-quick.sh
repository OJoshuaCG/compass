#!/usr/bin/env bash
# Solo las pruebas afectadas por los cambios sin commitear, con salida mínima (ver README, «Pruebas»).
# Si cambia `db` o `contracts`, Vitest corre todo: ver `forceRerunTriggers` en
# `vitest.config.ts`. El resto de argumentos van a Vitest tal cual (p. ej. `--project @iam/web`).
set -euo pipefail
cd "$(dirname "$0")/.."

# `db` y `contracts` se resuelven desde `dist`: sin compilar, las pruebas verían código viejo. Lo
# demás se importa desde su fuente (`i18n`, `ui`) o nadie lo importa (las apps). Con la caché de turbo es casi instantáneo; el
# ruido solo se muestra si la compilación falla.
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
# Uso: `pnpm test:quick [referencia-git] [opciones de Vitest]`. Sin referencia, lo que no está
# commiteado; con `HEAD~1`, lo del último commit. Un `--` inicial (de `pnpm x -- ...`) se ignora.
[[ "${1:-}" == "--" ]] && shift
changed_since=()
if [[ $# -gt 0 && "$1" != -* ]]; then
  changed_since=("$1")
  shift
fi

# `latency` (ADR 0023) mide tiempos de bloqueo y por eso corre aparte con `pnpm test:latency`.
exec pnpm exec vitest run --changed "${changed_since[@]}" --project '!latency' --silent=passed-only --reporter=./scripts/quiet-reporter.ts "$@"
