---
paths:
  - "apps/api/**"
  - "db/**"
  - "packages/contracts/**"
---

# API y base de datos

Antes de escribir, lee `docs/backend.md` (§5 casos de uso, §12 pruebas, §15 terminado) y, si tocas el esquema, `docs/database.md` (§2 convenciones, §6 aislamiento). Las rutas protegidas y quién da el encargo están en `CLAUDE.md`.

## Casos de uso y rutas HTTP

- Toda acción sobre usuarios o bóveda pasa por el motor de autorización del módulo `access`, escribe auditoría en la misma transacción (también las negaciones) y emite eventos por el outbox, nunca directo.
- Una ruta nueva se declara en `EXPECTED_ROUTES` de `apps/api/test/authorization-matrix.e2e.test.ts` con su clase de autenticación (`public`, `partial-session` o `full-session`); si no, falla la prueba «has every route classified in the manifest, and no stale entries». Ese archivo solo comprueba la autenticación de cada ruta: la autorización de la acción se prueba con casos de denegación del caso de uso. Es un archivo protegido: sin encargo de la persona dueña, detente y pídelo en vez de dejar la ruta sin declarar.
- El contrato de entrada y salida vive en `packages/contracts` y se valida con Zod en el borde.

## Migraciones

- `db/migrations/` es ruta protegida: una migración la escribe la sesión principal con el encargo de la persona dueña, nunca un agente delegado.
- Archivo nuevo `db/migrations/NNNN_snake_case.sql`, con el número siguiente al último existente. Una migración ya commiteada no se edita (el ejecutor guarda su SHA-256 y rechaza el cambio); solo la persona dueña puede levantar esa regla para un caso concreto.
- Toda tabla nueva lleva, en la misma migración: `organization_id uuid not null`, claves foráneas compuestas `(organization_id, x_id)`, índices que empiezan por `organization_id`, `enable` y `force row level security`, la política `<tabla>_tenant_isolation` y los `grant` mínimos a `iam_app`. Sin `DELETE` para `iam_app` salvo las excepciones de `docs/database.md` §2 o una decisión anotada en el documento ODD. Imita la estructura de `0036_saved_account_views.sql`, pero no su `grant … delete`, que fue una decisión propia de esa tabla.
- En el mismo cambio: fila en «Migraciones existentes» y en el catálogo de `docs/database.md`, y prueba del esquema en `db/tests/` (aislamiento con dos organizaciones si la tabla tiene datos de una organización).

## Pruebas

- Casos de uso con puertos falsos en memoria; repositorios y controladores contra PostgreSQL real (`test:integration`). Reloj e identificadores falsos y deterministas.
- Toda prueba de autorización, aislamiento, criptografía, auditoría o secretos lleva la marca de revisión humana. Para el archivo entero, un JSDoc al inicio cuya segunda línea es ` * SENSIBLE (ruta protegida: <área>). Esta prueba la debe revisar una persona.`; para un caso concreto, `// SENSIBLE (revisión humana): <qué protege>`. Búscalas con `grep -rn SENSIBLE`. Nunca quites una marca: la revisión se registra en la bitácora del documento ODD (REV-1 en `TODO.md`).
- Comandos: con salida mínima, `pnpm test:quick` o `pnpm test --project unit|integration|schema`; con la salida normal de Vitest, `pnpm --filter @iam/api test:unit`, `pnpm --filter @iam/api test:integration` (necesita Podman o Docker) y `pnpm --filter @iam/db test`.

## Comandos de operación

Un comando nuevo es un `apps/api/src/main.<nombre>.ts` con su script en `apps/api/package.json`, su runbook en `docs/runbooks/` y su fila en «Otras tareas habituales» del `README.md`. Si debe correr periódicamente, se agrega a OPS-1 en `TODO.md`.
