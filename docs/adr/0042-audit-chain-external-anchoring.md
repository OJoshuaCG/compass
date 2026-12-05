# ADR 0042: Anclaje externo periódico de la cadena de auditoría

- **Estado**: Aceptada (2026-11-13): opción B decidida por el dueño e implementada (2026-11-04); el dueño aceptó el ADR el 2026-11-13. La verificación de Ops del bucket real (puntos de [`docs/runbooks/anchor-audit.md`](../runbooks/anchor-audit.md)) sigue pendiente como tarea de operación, no como condición de la decisión.
- **Fecha**: 2026-10-29
- **Actualización 2026-12-01**: el verificador diario (H1, regla 3 de la decisión) existe como el comando `verify-audit-anchors`, con una credencial de **solo lectura** propia (`AUDIT_ANCHOR_VERIFY_S3_*`) distinta de la de publicación. Comprueba los 35 manifiestos más recientes; ver [su runbook](../runbooks/verify-audit-anchors.md). Sin ensayar contra el bucket real.
- **Referencias**: [ADR 0016](0016-append-only-audit-hash-chain.md) (cadena de hashes); [ADR 0023](0023-audit-advisory-lock-and-long-transactions.md) (lock y tiempos); [ADR 0024](0024-audit-retention-vs-revoke-delete.md) (retención y archivo inmutable); [ADR 0020](0020-reference-cloud-aws.md) (AWS solo para el KMS); [ADR 0038](0038-purge-expired-ephemeral-rows.md) (trabajos programados); [ADR 0039](0039-single-instance-until-redis.md) (instancia única); [`docs/database.md`](../database.md) §8.2 y §8.5; [`docs/threat-model.md`](../threat-model.md) (fila "Reescritura de la historia"); antes `TODO.md` F2, H1 y R1 (la pantalla de auditoría es hoy `TODO.md` COD-5).

## Resumen

**Decidido por el dueño el 2026-11-04 (opción B, implementada):** un trabajo programado **una vez al día** publica en un bucket aparte de Wasabi con Object Lock en modo de cumplimiento un manifiesto con el último `seq` y `hash` de cada organización; la sección «Implementación» lo detalla. Lo que sigue en este resumen es la recomendación original del borrador (cada hora, destino abierto), que se conserva como historia. **Recomendación original (confianza media-alta, alrededor de 75 %):** un trabajo programado cada hora publica en almacenamiento de solo escritura (Object Lock en modo de cumplimiento) un manifiesto con el último `seq` y `hash` de cada organización. La clave en el KMS para firmar cada evento se descarta. Queda abierto **dónde** se publica, porque el ADR 0020 limita AWS al KMS.

## Contexto

Lo que protege hoy la cadena, verificado en el código:

- `audit_events` guarda `prev_hash` y `hash`. El `hash` es un SHA-256 **sin clave** de una lista JSON de catorce campos (`audit_event_hash`, `db/migrations/0006_governance_audit.sql` líneas 134 a 152). Lo calcula el disparador `audit_events_chain`, que toma el advisory lock de la organización (línea 162) y sobrescribe lo que envíe el cliente (líneas 154 a 183).
- La aplicación (`iam_app`) solo puede insertar y leer: `UPDATE`, `DELETE` y `TRUNCATE` están revocados y además hay disparadores que los rechazan (líneas 185 a 197 y 235 a 239). Así que **un fallo de la aplicación no reescribe la historia**.
- Quien sí puede: una persona con rol de dueño de la tabla o superusuario en el servidor de PostgreSQL. Puede desactivar los disparadores, modificar eventos y **recalcular toda la cadena**, porque el algoritmo es público y no hay secreto. `audit_verify_chain()` (líneas 203 a 224) diría "íntegra". Esta es la premisa de la tarea F2 (antes `TODO.md` F2) y se confirma.
- La propia migración lo reconoce: borrar los eventos **más recientes** no se detecta, y lo que ancla la cola es una "exportación externa inmutable (S3 Object Lock)" (líneas 199 a 202; `docs/database.md` §8.2). Esa exportación **no existe**: tampoco existe la verificación diaria (`docs/observability.md` línea 20, antes `TODO.md` H1).
- Hoy hay una sola instancia de la API (ADR 0039) y los trabajos programados son procesos de un solo disparo con cron del anfitrión, como `purge-expired` (cada hora, minuto 17, `docs/runbooks/purge-expired.md`; `apps/api/src/main.purge-expired.ts`).
- AWS se usa solo para el KMS; PostgreSQL y la API corren en un servidor dedicado con Dokploy (adenda del ADR 0020). Cualquier destino en S3 es un servicio y una identidad nuevos.

Lo que **ninguna** de las opciones resuelve: un evento falso insertado legítimamente por una aplicación comprometida. Eso se mitiga con autorización y alertas, no con la cadena.

## Opciones

### A. Sellar cada evento con HMAC cuya clave está en el KMS

- **Cómo sería**: la clave no puede vivir en la base (quien escribe la tabla la leería). PostgreSQL no puede llamar al KMS desde el disparador, así que el HMAC lo calcularía la aplicación y habría que renunciar a la regla de que "la aplicación nunca calcula el hash" (`docs/backend.md` §5.2).
- **A favor**: cierra la brecha incluso sin copia externa; quien solo toca la base no puede falsificar.
- **En contra**:
  - La llamada al KMS caería **dentro del lock** (ADR 0023). El adaptador documenta que KMS responde en "decenas de milisegundos" (`aws-key-management.ts` línea 26, estimación del código, no medida) y el ADR 0023 midió unos 8 a 10 ms de cola por escritura bajo contención. Sumar decenas de ms por evento multiplicaría la cola por varias veces; no está medido y se debe medir antes de elegirla.
  - La disponibilidad del KMS pasaría a ser la de toda acción sensible (la auditoría falla cerrada).
  - Rehace la cadena existente (el formato cambia) y hay que versionar la clave de HMAC para poder rotarla sin perder verificabilidad.
  - Sigue sin detectar el borrado de la cola ni la restauración de una copia antigua de la base.
  - Una aplicación comprometida con acceso al KMS sí puede firmar eventos falsos.

### B. Ancla externa periódica en almacenamiento inmutable (recomendada)

- **Cómo sería**: cada hora, un trabajo recorre las organizaciones (`auth.list_organization_ids()` y el contexto de organización, mismo molde del ADR 0038), lee `seq` y `hash` del último evento de cada una y publica **un manifiesto** con: fecha, número de manifiesto, hash del manifiesto anterior y la lista `(organización, seq, hash)`. El almacenamiento no permite sobrescribir ni borrar durante la retención (≥ 2 años según el ADR 0024).
- **A favor**:
  - Detecta lo que hoy es invisible: borrar la cola, reescribir y recalcular la cadena (el hash recalculado ya no coincide con el anclado) y restaurar una base antigua.
  - **No toca la ruta de escritura**: solo lee, sin el advisory lock; el ADR 0023 queda intacto.
  - No cambia el formato de la cadena ni requiere migración.
  - Ya está en el plan (`plan.md` líneas 613 y 930) y en `docs/database.md` §8.5, que además lo necesita para retirar particiones (tabla `audit_exports`, punto de control).
- **En contra**:
  - Hay una ventana: lo reescrito **después** del último ancla y antes del siguiente no se detecta hasta el ancla siguiente (hasta una hora con la frecuencia propuesta). Si la manipulación ocurre antes de que se publique el ancla siguiente, ese ancla ya registraría lo falso; por eso importa que la frecuencia sea corta y que la credencial de publicación sea distinta de la de la base.
  - Hay que operar un destino nuevo, con una credencial de solo escritura que la API o el anfitrión conservan. Si el atacante tiene root en el anfitrión, puede publicar manifiestos falsos **nuevos**, pero no borrar los anteriores; el versionado y la comparación con el ancla previa lo dejan a la vista.
  - Si el trabajo se detiene en silencio, la protección se degrada sin que nadie lo note. Hace falta una alerta si pasan más de dos horas sin manifiesto.

### C. Ambas: ancla periódica más firma del manifiesto con el KMS

- **Cómo sería**: B, y además cada manifiesto lleva una firma (MAC) con una clave de KMS propia, distinta de la que envuelve las DEK.
- **A favor**: prueba que el manifiesto lo produjo la plataforma y no alguien con permiso de escritura en el destino.
- **En contra**: una clave y una política de KMS más, y un permiso más para el rol de la aplicación, para una amenaza que el modo de cumplimiento del almacenamiento ya cubre en buena parte. No añade protección contra el borrado de la cola.

## Recomendación (propuesta)

**Opción B, con la opción C como mejora posterior si el análisis de amenazas la pide.** Rechazar A: es la más cara en el punto más sensible (el lock) y no sustituye a la copia externa.

Reglas que se derivan si se acepta:

1. **Frecuencia**: cada hora, junto al cron de `purge-expired` (otro minuto). Un ancla adicional inmediata tras acciones críticas (restablecimiento de la Raíz, rotación por incidente) queda como mejora opcional.
2. **El trabajo no está en la transacción de negocio**: si falla, no bloquea escrituras; alerta por ausencia de manifiestos y se reintenta. Es idempotente: dos ejecuciones solapadas producen manifiestos repetidos, no daño (con instancia única y un solo cron no se espera solape).
3. **Verificación diaria** (que es H1): por organización, `audit_verify_chain()` y, además, para cada manifiesto del periodo, comprobar que existe el evento con ese `seq` y ese `hash` y que el último `seq` actual no es menor que el anclado. Cualquier diferencia es una alerta de seguridad. También se verifica la cadena de manifiestos.
4. **Credencial**: la que publica puede solo escribir objetos nuevos; no lee ni borra. Es distinta de la de la base y del KMS.
5. **Interacción con el ADR 0024**: los manifiestos son los puntos de control que necesita el retiro de particiones; no se retira una partición sin un ancla que cubra su último evento.
6. **Estado de la documentación**: `docs/database.md` §8.2 y el comentario de la migración ya prometen este mecanismo; se actualizan al implementarlo, no antes.

## Consecuencias (si se acepta)

- **Positivas**: se cierra la brecha del administrador de base de datos sin costo en la ruta de escritura; es la base de R1 y del retiro de particiones.
- **Negativas o costos**: un destino y una credencial nuevos que operar; ventana de detección de hasta una hora; la protección depende de que el trabajo siga corriendo.
- **Implementación**: auditoría es ruta protegida. Requiere encargo humano explícito, revisión adversarial con dos revisores ciegos y pruebas revisadas por una persona. Probablemente no requiere migración (solo lectura), salvo que se decida guardar un registro local de lo anclado (`audit_exports`, que sirve para el control de particiones, no como evidencia).
- **Verificación**: prueba que altera un evento recalculando la cadena y comprueba que la verificación contra el manifiesto lo detecta; prueba de borrado de la cola; mutación manual (quitar la comparación con el ancla y comprobar que alguna prueba falla).

## Preguntas abiertas para una persona

1. **¿Dónde se publica?** Es la pregunta clave. Opciones: S3 con Object Lock en AWS (agrega un servicio y una identidad al ADR 0020; idealmente en una cuenta aparte), o almacenamiento compatible con S3 del proveedor del servidor (**no se verificó** que soporte bloqueo de objetos en modo de cumplimiento). Un destino sin inmutabilidad real no sirve.
2. ¿Una hora es una ventana aceptable? ¿O basta una vez al día, o se quiere cada pocos minutos? El costo es despreciable en objetos (24 al día); lo que cambia es cuánto tarda en notarse una manipulación.
3. ¿Quién recibe la alerta de manifiesto ausente o discrepante y qué hace? Depende de la observabilidad que aún no existe.
4. ¿Se justifica la opción C (firma con KMS)? Depende de quién se considere el atacante: con acceso al anfitrión, la firma tampoco lo detiene.

## Decisión del dueño (2026-11-04)

- **Opción B.** Destino: un bucket **aparte en Wasabi** (el proveedor que ya guarda los respaldos, antes `TODO.md` L2; hoy OPS-3), con Object Lock en modo de cumplimiento y una credencial que solo puede escribir objetos nuevos, distinta de la de los respaldos, de la base y del KMS. Antes de implementar hay que verificar que Wasabi ofrece el modo de cumplimiento con la retención de 2 años.
- **Frecuencia: una vez al día** (no cada hora). Consecuencia aceptada: una manipulación puede tardar hasta un día en notarse.
- **Alertas configurables por la Raíz**: un panel donde la Raíz elige cómo recibir estas alertas, por correo, por Telegram o por ambos. Telegram es una integración nueva (comando de red y un token de bot que es un secreto, a cifrar con el módulo de criptografía): se trata como tarea aparte.
- La opción C (firma del manifiesto con el KMS) no se pidió; queda como mejora posterior.
- El estado sigue en «Propuesta» hasta verificar el soporte de Wasabi.

## Implementación (2026-11-04)

- **Comando**: `anchor-audit` (`apps/api/src/main.anchor-audit.ts`), una vez al día desde el cron del anfitrión. Procedimiento, variables y verificación del bucket en [`docs/runbooks/anchor-audit.md`](../runbooks/anchor-audit.md).
- **Un manifiesto por organización, no uno global.** Cambia lo propuesto en la opción B: toda tabla lleva organización y aislamiento por filas, y el rol de la aplicación solo ve la organización fijada. Cada objeto es `audit-anchors/<organización>/<número>.json` y los manifiestos se encadenan dentro de cada organización.
- **Registro local `audit_anchors`** (migración `0033`). Hace falta porque la credencial del bucket solo escribe y no puede leer el manifiesto anterior para encadenarlo. Como en `audit_events`, la base asigna el número, la cabeza anclada, el hash anterior, el hash propio y la fecha. El rol de la aplicación solo lee e inserta, y la tabla rechaza cambios y borrados incluso del dueño. Es el registro que pide el control de retiro de particiones del ADR 0024 (antes llamado `audit_exports`); **no es evidencia**: la evidencia es la copia en el bucket.
- **Primero se publica, después se confirma.** Si la publicación falla, el registro local se revierte y esa organización queda sin ancla ese día (código de salida `1`). Si la confirmación fallara después de publicar, el bucket guarda una versión de más con ese número; el verificador la ve como repetida.
- **Retención**: 2 años de calendario en modo de cumplimiento (`AUDIT_ANCHOR_RETENTION_YEARS`), no 730 días: con un 29 de febrero de por medio, 730 días quedan un día corto respecto a la retención de auditoría de 2 años. Si el área legal (A10) pide más, se alarga en el código; los objetos ya publicados no se pueden acortar.
- **Nombre del objeto**: `audit-anchors/<organización>/<número de 12 dígitos>-<hash del manifiesto>.json`. Con solo el número, una base restaurada que reutilice números escribiría una versión nueva del mismo objeto; con el hash, cada manifiesto distinto tiene su propio nombre.
- **Espera acotada**: el registro local fija `lock_timeout` de 5 s antes de insertar; si otra ancla de la misma organización tiene el turno, esa organización falla en vez de colgar el trabajo.
- **Wasabi**: su documentación (`docs.wasabi.com`, «Object Locking») confirma el modo de cumplimiento, que no se puede revertir «por ningún motivo ni por ningún usuario», y que el bloqueo se habilita al crear el bucket y exige versionado. No confirma de forma explícita la retención de 2 años ni una política de solo `PutObject`: el runbook las deja como verificación obligatoria antes de cargar datos reales.
- **Alerta**: si una organización queda sin ancla, el comando encola para ella una alerta de infraestructura (`integration.infra_alert`, código `job_failed`) en una transacción aparte de la del ancla, y la API la entrega a la Raíz por correo, por Telegram o por ambos, según lo que ella elija ([ADR 0047](0047-user-configured-integrations.md), enmienda del 2026-11-04). No se agrupan: se encola una por organización con fallo y por ejecución, y la entrega exige el publicador del outbox (`OUTBOX_WORKER_ENABLED=true`). Siguen sin cubrirse el cron que no corre y la alerta que no se puede encolar: para eso queda el código de salida y la ausencia de registro (más de 26 horas). La pantalla del panel donde la Raíz elige los canales todavía no existe.
- **Pendiente**: el verificador diario (antes `TODO.md` H1) que compara el bucket con la base; `verify-audit-chain` verifica la cadena dentro de la base, pero no la compara con el bucket; la opción C (firma con KMS) sigue sin pedirse.

## No verificado

- Object Lock en Wasabi: confirmado en su documentación, no probado en un bucket real (lo verifica Ops según el runbook).
- Latencia real de una llamada de firma al KMS desde el servidor (la cifra del código es una estimación).
- Que el modo de cumplimiento permita la retención necesaria con el presupuesto disponible (política C9 pendiente con el área legal).
