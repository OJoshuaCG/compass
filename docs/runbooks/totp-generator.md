# Runbook: Proceso generador de códigos TOTP

> **Opcional desde el 2026-12-10 ([ADR 0054](../adr/0054-totp-codes-in-api-process-again.md)).** Por defecto la API genera los códigos ella misma y este proceso no se despliega. Este runbook aplica solo si se decide activarlo (`TOTP_GENERATOR_MODE=remote`).

> **Borrador, pendiente de ensayo antes de producción.** El proceso, su rol de base de datos y el canal están construidos y probados de punta a punta con PostgreSQL real (COD-4, [ADR 0053](../adr/0053-totp-generator-isolation.md)); **no se ha ensayado en Dokploy ni contra AWS KMS real** ni se ha hecho el simulacro de caída del paso 5.

Referencias: [ADR 0053](../adr/0053-totp-generator-isolation.md), [ADR 0034](../adr/0034-totp-generator-in-api-process.md), [`deployment.md`](../deployment.md) §2.1, §2.4 y §2.6.

## Objetivo

Que la API no descifre semillas de segundo factor para emitir códigos. Un proceso aparte, el **generador**, con su propio rol de base de datos (`iam_totp_generator`, solo lectura) y su propio acceso al KMS, recibe de la API «dame el código de esta credencial» por un socket Unix local y responde solo el código. La autorización y la auditoría siguen en la API.

Registrar, confirmar y exportar un segundo factor **siguen pasando por la API**: ahí la semilla sigue viva en memoria un instante (riesgo residual aceptado, ADR 0053 punto 7; se reevalúa después de la prueba de penetración).

## Qué se despliega

| Pieza | Cómo |
| --- | --- |
| Contenedor del generador | **La misma imagen** que la API, como una segunda aplicación de Dokploy, con el comando `node apps/api/dist/main.totp-generator.js` en lugar del arranque normal |
| Socket | Un volumen compartido entre los dos contenedores, montado en la misma ruta (por ejemplo `/run/totp`). El generador crea el archivo `generator.sock` con modo `0660` |
| Rol de base de datos | `iam_totp_generator`: lo crea el `bootstrap` sin login; ops le asigna `LOGIN` y una contraseña propia |

Los dos contenedores corren con el mismo usuario de la imagen, así que ambos pueden abrir el socket. No expongas el volumen a nadie más: el control de acceso del canal son los permisos de ese archivo (decisión de la persona dueña: sin firma ni nonce).

## Variables

**Generador** (archivo de entorno propio; no comparte variables con la API):

| Variable | Valor |
| --- | --- |
| `NODE_ENV` | `production` (obligatoria, sin valor por defecto) |
| `DATABASE_URL_TOTP_GENERATOR` | Conexión con el rol `iam_totp_generator` |
| `KMS_ADAPTER`, `AWS_KMS_KEY_ID`, `AWS_REGION` | Como la API (`aws` en producción) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | **Credencial IAM propia del generador**, con solo `kms:Decrypt` sobre la clave. La opción C del ADR 0053 (una clave KMS distinta) queda para cuando haya más de unos 20 clientes |
| `TOTP_GENERATOR_SOCKET_PATH` | Ruta del socket, por ejemplo `/run/totp/generator.sock` |
| `TOTP_GENERATOR_DB_POOL_SIZE` | Opcional (por defecto 5) |

**API:**

| Variable | Valor |
| --- | --- |
| `TOTP_GENERATOR_MODE` | `remote` (sin definir, la API genera los códigos ella misma) |
| `TOTP_GENERATOR_SOCKET_PATH` | La misma ruta que el generador |
| `TOTP_GENERATOR_TIMEOUT_MS` | Opcional (por defecto 3000): cuánto espera antes de fallar cerrada |

## Primer despliegue (o al actualizar a esta versión)

Orden: **setup → migración → generador → API.** La migración `0051` falla a propósito si falta el rol.

1. Con la conexión de administración, vuelve a ejecutar `setup` (idempotente) agregando `IAM_TOTP_GENERATOR_PASSWORD` (guardada en el gestor de secretos) a las variables de siempre: crea `iam_totp_generator` si falta y le da login y contraseña ([despliegue](../deployment.md) §2.4). Usa **los mismos valores** de `IAM_MIGRATOR_PASSWORD` e `IAM_APP_PASSWORD`: un valor nuevo rota esa contraseña y la API en marcha dejaría de abrir conexiones.
2. Aplica las migraciones ([`deployment.md`](../deployment.md) §2.5): la `0051` le da sus permisos mínimos.
3. Crea la segunda aplicación en Dokploy (misma imagen, el comando de arriba, su archivo de entorno y el volumen del socket) y despliégala. En el registro debe aparecer «Generador de códigos TOTP escuchando».
4. Actualiza la API con `TOTP_GENERATOR_MODE=remote`, la ruta del socket y el mismo volumen.

## Verificación

- Con el generador y la API arriba, una persona con acceso USE pide un código de una credencial con segundo factor: lo recibe.
- El registro del generador imprime cada minuto una línea `totp-generator.stats` con **solo conteos** (`issued`, `rejected`, `not_found`, `unavailable`, `bad_route`). Si `unavailable` sube, mira el KMS y la base de datos.
- El rol no puede leer nada más: las pruebas `db/tests/totp-generator-role.test.ts` lo fijan (solo la versión vigente del campo `totp_uri`, solo de la organización en curso, sin escritura).

## Si el generador cae

La API **falla cerrada**: responde `503 CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE`, deja un evento de fallo en la auditoría (`credential.totp_code_issued`, resultado `failure`) y **no genera el código por su cuenta**. Las personas ven «el servicio que genera los códigos no está disponible»; el resto de la aplicación sigue funcionando. Los operadores se quedan sin códigos hasta que vuelva el generador: es disponibilidad perdida a propósito.

Mientras espera al generador (hasta `TOTP_GENERATOR_TIMEOUT_MS`), la API mantiene abierta la transacción de esa petición: si el generador **cuelga** en vez de caer, cada petición de código retiene una conexión de la API hasta el tiempo de espera. Un generador lento se nota en el registro de la API antes que uno caído.

1. Mira el registro del generador y reinícialo. No hace falta reiniciar la API: reconecta sola en la siguiente petición.
2. Si falla al arrancar, el mensaje nombra la causa sin datos sensibles: configuración inválida, KMS, base de datos o socket.
3. Un socket viejo de una corrida anterior lo borra el propio generador al arrancar.

## Simulacro de caída (por ensayar)

Antes de producción, detén el generador en staging, pide un código y comprueba el 503 y el evento de fallo; vuelve a arrancarlo y comprueba que la API se recupera sola. Anota la fecha abajo.

## Rollback

Quita `TOTP_GENERATOR_MODE` y `TOTP_GENERATOR_SOCKET_PATH` de la API (o pon `in-process`), vuelve a desplegarla y después apaga el generador. Desde el ADR 0054 producción arranca así.

## Historial de ensayos

| Fecha | Quién | Resultado | Cambios al runbook |
| --- | --- | --- | --- |
| (sin ensayar) | | | |
