# Runbook: Verificar cada día el ancla externa de la auditoría

> **Borrador, pendiente de ensayo antes de producción.** El comando existe y está probado con un almacenamiento simulado y con PostgreSQL real; **nunca se ha corrido contra el bucket real** ([ADR 0042](../adr/0042-audit-chain-external-anchoring.md)). Ops todavía tiene que crear la credencial de lectura y programar el cron.

## Objetivo

Que `verify-audit-anchors` corra solo, **una vez al día, después de `anchor-audit`**, y compare lo guardado en el bucket inmutable con la base. Es lo que detecta lo que la cadena por sí sola no ve: que alguien **borre los eventos más recientes**, **reescriba y recalcule la cadena** o **restaure una base vieja**. `verify-audit-chain` solo comprueba la cadena dentro de la base; este comando la contrasta con la copia que nadie puede borrar.

## Qué comprueba

Por cada organización, sobre **todos** sus manifiestos del bucket (hasta 2000; cerca de 730 con un ancla diaria y 2 años de retención):

| Código del hallazgo | Qué significa |
| --- | --- |
| `ANCHORED_EVENT_MISSING` | El evento que anclaba un manifiesto ya no existe en la base |
| `ANCHORED_EVENT_HASH_MISMATCH` | Existe, pero su hash cambió |
| `CHAIN_BEHIND_ANCHOR` | La cadena actual es más corta que lo anclado: se borraron eventos recientes |
| `BUCKET_ENTRY_NOT_IN_LEDGER` | El bucket tiene un manifiesto que la base no registra: se restauró una base vieja |
| `LEDGER_ENTRY_NOT_IN_BUCKET` | La base registra un manifiesto que el bucket no tiene (o con otro hash) |
| `DUPLICATE_MANIFEST_NUMBER` | Dos objetos con el mismo número y distinto hash (alerta prevista en el ADR 0042) |
| `MANIFEST_NUMBER_GAP` | Falta un número entre dos manifiestos consecutivos del bucket |
| `MANIFEST_LINK_BROKEN` | Un manifiesto no apunta al hash del anterior |
| `MANIFEST_CONTENT_MISMATCH` | El cuerpo no coincide con el nombre del objeto (organización, número o hash), o su hash **recalculado** no es el del nombre: alguien volvió a publicar la misma clave con otro contenido |
| `UNREADABLE_MANIFEST` | Se leyó el objeto, pero no tiene el formato del manifiesto |
| `UNRECOGNIZED_OBJECT` | Hay un objeto bajo el prefijo de la organización que no es un manifiesto |
| `MANIFEST_ORDER_VIOLATION` | Un manifiesto ancla una cabeza o una fecha anterior a la del manifiesto previo (por ejemplo, uno falso con cabeza 0 entre reales) |
| `MANIFEST_DATE_IN_FUTURE` | La fecha de un manifiesto está más de una hora por delante del reloj de quien verifica |
| `ARCHIVE_TOO_LARGE` | El bucket tiene más de 2000 objetos de la organización; el exceso no se verificó |
| `ARCHIVED_ORGANIZATION_UNKNOWN` | El bucket tiene una carpeta de una organización que la base ya no lista (o un nombre de carpeta que no es una organización) |
| `ANCHOR_STALE` | El manifiesto más reciente tiene más de 26 horas, o la organización tiene eventos de hace más de 26 horas y ningún manifiesto: `anchor-audit` dejó de correr |

**Manifiestos huérfanos tolerados.** `anchor-audit` publica el manifiesto y *después* confirma su registro local; si la confirmación falla, el bucket (que no deja borrar durante 2 años) queda con un manifiesto que la base no tiene. No es un hallazgo y no hace fallar el cron: se cuenta aparte («manifiestos huérfanos tolerados»). Se tolera solo si su estructura lo demuestra: es el siguiente al último de la base y apunta a su hash (también varios intentos fallidos seguidos del mismo número), es la primera ancla de una organización (número 1, apunta al génesis y es el único objeto), o repite el número de uno de la base apuntando al mismo anterior y anclando una cabeza igual o más antigua; en ambos casos su hash recalculado debe cuadrar y **su evento anclado se sigue comprobando**, así que una base restaurada no se hace pasar por huérfano. El contador cuenta los huérfanos que hay **ahora** en el bucket, no es acumulativo: no baja nunca (el bucket no deja borrarlos), pero un valor que **sube** de una corrida a otra indica que la confirmación de `anchor-audit` está fallando.

No imprime hashes, claves del bucket ni la credencial: solo el identificador de la organización, el código y el número de manifiesto. Una organización recién creada, sin ningún manifiesto todavía, se cuenta aparte («sin ancla todavía») y no es un hallazgo.

## Precondiciones

### La credencial de lectura (una sola vez, la crea Ops)

La credencial de `anchor-audit` solo escribe, a propósito: **no sirve** para este comando. Crea una segunda en Wasabi, propia de la verificación:

1. Política y usuario nuevos con **solo** `s3:ListBucket` y `s3:GetObject` sobre el bucket del ancla. Sin escritura, sin borrado y sin cambiar la configuración de bloqueo.
2. Distinta de la de publicación, de la de los respaldos, de la base y del KMS.
3. **Verifica antes de cargar datos reales:** con esa credencial, listar y leer un manifiesto responde bien, y `PutObject` y borrar responden «acceso denegado».

### El comando

- API compilada: `pnpm --filter @iam/api build` (genera `dist/main.verify-audit-anchors.js`).
- Mismo archivo de entorno que la API (lo custodia Ops; no lo copies a otro lugar):

| Variable | Qué es |
| --- | --- |
| `DATABASE_URL` | Conexión con el **rol de la aplicación** (`iam_app`). Nunca el de migraciones ni uno con `BYPASSRLS`. |
| `AUDIT_ANCHOR_S3_ENDPOINT`, `AUDIT_ANCHOR_S3_REGION`, `AUDIT_ANCHOR_S3_BUCKET` | Las mismas del ancla: es el mismo bucket. |
| `AUDIT_ANCHOR_VERIFY_S3_ACCESS_KEY_ID` | Credencial de **solo lectura** del paso anterior. |
| `AUDIT_ANCHOR_VERIFY_S3_SECRET_ACCESS_KEY` | Su secreto. Nunca se imprime: si falta, el error solo dice el nombre de la variable. |

## Programarlo _(propuesta)_

Una vez al día, **después** de `anchor-audit` (que corre a las `03:23`):

```text
53 3 * * * cd <ruta de la API> && node dist/main.verify-audit-anchors.js >> <ruta de registros>/verify-audit-anchors.log 2>&1
```

## Salida y qué hacer

Una línea de conteos: organizaciones, verificadas, sin ancla todavía, manifiestos huérfanos tolerados, hallazgos y organizaciones sin verificar. Un hallazgo o un fallo por línea en stderr.

- Código de salida `0`: todo coincide.
- Código de salida `1`: hay hallazgos o alguna organización no se pudo verificar.
  - **Un hallazgo no es un fallo del trabajo: es un posible incidente.** `ANCHORED_EVENT_*`, `CHAIN_BEHIND_ANCHOR` y `BUCKET_ENTRY_NOT_IN_LEDGER` indican manipulación o una restauración de la base: sigue [responder a una fuga](data-breach-response.md) y conserva el registro antes de tocar nada. Los demás pueden ser de operación (por ejemplo `ANCHOR_STALE` si `anchor-audit` falló), pero se investigan igual.
  - **«No se pudo verificar» no es un hallazgo.** El nombre del error orienta: `AccessDenied` apunta a la política de lectura, `TimeoutError` a la red.
- Más de 26 horas sin una línea nueva en el registro: la programación dejó de correr. Alerta por ausencia.

**Alertas:** el comando todavía **no** encola una alerta a la Raíz; depende del código de salida y del registro. Conectarlo a la cola de alertas es `TODO.md` COD-7.

## Límites conocidos

- **Verifica todos los manifiestos, no una ventana**: quien pudiera publicar manifiestos nuevos y coherentes decidiría qué queda fuera de una ventana reciente y ocultaría una reescritura de la cadena. El costo es una lectura de ~500 bytes por manifiesto al día (con 8 lecturas simultáneas) y una consulta por organización para los eventos. El tope de 2000 se informa (`ARCHIVE_TOO_LARGE`), no se ignora.
- **Recalcula el hash del manifiesto** con la misma fórmula que la base (`audit_anchor_hash`, migración 0033), porque el bucket tiene versionado (Object Lock lo exige) y quien tuviera la credencial de escritura podría volver a publicar la *misma clave* con otro contenido; el listado y la lectura solo ven la versión vigente. Con el hash recalculado, cambiar el contenido obliga a cambiar el nombre y aparece como `MANIFEST_CONTENT_MISMATCH`, `DUPLICATE_MANIFEST_NUMBER` o `BUCKET_ENTRY_NOT_IN_LEDGER`. La prueba unitaria fija un valor calculado por PostgreSQL; si cambia la función en una migración nueva, hay que actualizar el valor.
- **No ve las versiones anteriores ni los marcadores de borrado.** Usa `ListObjectsV2`, no `ListObjectVersions`: un marcador de borrado que oculte un manifiesto no se distingue de un objeto ausente más que por `LEDGER_ENTRY_NOT_IN_BUCKET`. Cerrarlo necesita el permiso `s3:ListBucketVersions` en la credencial de lectura (`TODO.md` COD-21).
- **El universo de organizaciones sale de la base**, pero se contrasta con las carpetas del bucket: una organización quitada de la base deja su carpeta (`ARCHIVED_ORGANIZATION_UNKNOWN`). Quien fuera dueño de la base también podría alterar otras cosas que el verificador lee; es el límite habitual del modelo y por eso el ancla vive fuera de la base.
- La verificación lee el registro local, después el bucket y al final los eventos: si `anchor-audit` corre a la vez, lo que publique en medio queda como huérfano tolerado, no como falsa alarma. Aun así, no la programes encimada con el ancla.
- Una cantidad enorme de objetos basura bajo el prefijo (con la credencial de escritura) alarga la corrida y llena de líneas la salida; el tope de 2000 acota la lectura, pero el listado y la salida no. Vigila que la corrida termine.

## Verificación

- En un entorno de pruebas, tras `anchor-audit`: salida `0` y «hallazgos: 0».
- Con la credencial de lectura, intenta escribir o borrar un objeto: debe fallar.
- Simulacro: en staging, retira un manifiesto del bucket de pruebas (no del real, que no se puede borrar) y comprueba que sale `LEDGER_ENTRY_NOT_IN_BUCKET`.

## Rollback

Desactiva la entrada del cron. El comando no escribe nada: no hay nada que deshacer.

## No verificado

- Todo contra el bucket real de Wasabi: el listado paginado, la lectura de un objeto con Object Lock y la política de solo lectura.
- Que Wasabi acepte `Range` en `GetObject` (con él la lectura de un objeto ajeno y enorme queda acotada a 16 KiB).

## Historial de ensayos

_Sin ensayos todavía._
