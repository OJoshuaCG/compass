# Runbook: Particiones de auditoría

> **Borrador, pendiente de ensayo en staging.** La tabla `audit_events` está particionada por mes ([ADR 0024](../adr/0024-audit-retention-vs-revoke-delete.md), migración `0046`).

## Objetivo

Que siempre exista la partición del mes en curso y de los meses siguientes. Un mes sin partición hace fallar todo insert de auditoría y, con él, toda acción que deba auditarse: la plataforma deja de operar.

## Crear particiones

La migración deja la partición legada más 24 meses por adelantado. Con el rol de migraciones (nunca `iam_app`, que no puede ejecutarla), crear el mes siguiente al último existente:

`select audit_create_month_partition('AAAA-MM-01');`

- El argumento debe ser el primer día de un mes; la función devuelve el nombre `audit_events_pAAAAMM`.
- Si la partición del mes ya existe y está adjunta a `audit_events` con exactamente el rango de ese mes, devuelve su nombre. Si el mes ya lo cubre otra partición (el mes de la migración lo cubre la legada), o si el nombre `audit_events_pAAAAMM` está ocupado por algo que no es esa partición (una tabla común, una partición separada o una con otro rango), falla con `22023`.
- Ante un `22023` por nombre ocupado: revisar qué es esa relación (`\d audit_events_pAAAAMM`) y, si no tiene datos de auditoría que conservar, renombrarla o eliminarla con el rol de migraciones antes de repetir la llamada. Una partición creada a mano no recibe los índices únicos, `FORCE RLS` ni los permisos de la función: créala siempre con ella.
- Dos llamadas simultáneas para el mismo mes pueden hacer que una falle con «la relación ya existe»; repetir la llamada, que entonces devuelve el nombre.
- Cada partición nace con `FORCE RLS`, sus dos políticas, el disparador de `TRUNCATE`, índices únicos propios y sin permisos para `iam_app`.
- Conviene hacerlo en una ventana de poco tráfico: crear la partición toma bloqueos sobre la tabla padre (a confirmar en el ensayo en staging).

## Alerta de margen

El comando `pnpm --filter @iam/api audit-partitions` (en producción, `node dist/main.audit-partitions.js`) deja creados los 24 meses por delante y avisa si el margen previo ya era menor de **6 meses**. Corre con el rol de migraciones: define `MIGRATION_DATABASE_URL`, nunca `iam_app`. Es idempotente y no retira particiones.

- Salida: `Particiones creadas: N; margen antes: X meses; margen ahora: Y meses`. Con el margen previo bajo el mínimo imprime `ALERTA` en el error estándar; si crear un mes falla, imprime solo el nombre y el código del error.
- Código de salida `1` si hubo alerta o fallo; `0` si todo bien. Un fallo no deja huecos: se detiene en el primer mes que falla y la siguiente corrida continúa desde ahí.
- Se corre al menos una vez al mes. Programarlo (cron) y conectar su alerta a un canal es decisión de Ops: el comando no se programa solo ni se conecta a nada.
- El último mes se lee del nombre `audit_events_pAAAAMM` de las particiones adjuntas; una partición hecha a mano con ese nombre pero otro rango no pasa inadvertida (la creación falla con `22023`).

## Verificación diaria de la cadena

`seq` ya no es único por restricción en toda la base: lo garantizan el candado por organización y `audit_verify_chain()`. Ejecutar cada día `pnpm --filter @iam/api verify-audit-chain` (en producción, `node dist/main.verify-audit-chain.js`), que corre `audit_verify_chain()` por organización con el rol de la aplicación (`DATABASE_URL`). Solo lee: no escribe auditoría ni alertas.

- Salida: `Organizaciones: N; cadenas válidas: V; cadenas rotas: R; organizaciones sin verificar: F`. Por cada cadena rota, en el error estándar, el identificador opaco de la organización y el primer `seq` roto; nunca hashes ni contenido de eventos.
- Código de salida `1` si alguna cadena está rota o alguna organización no se pudo verificar. «Sin verificar» es un error al leer (tiempo, conexión), no una cadena rota: repetir antes de escalar.
- Una cadena rota es un `seq` repetido, saltado o un hash roto, y se trata como incidente ([compromiso](compromised-user-or-server-response.md)).
- Recorre la cadena completa de cada organización (unos 7 s por 500 000 eventos en el ensayo local): correrlo en una ventana de poco tráfico. Programarlo (cron) y conectar su alerta es decisión de Ops: el comando no se programa solo.

## Fallo en el límite de mes

Un insert que espere el candado de su organización a través de la medianoche UTC del día 1 puede fallar con `23514` (el evento se enruta al mes que termina y se fecha en el siguiente). La aplicación debe reintentarlo; la ocurrencia es rara.

## Ensayo local de la migración (2026-11-21)

Una sola corrida en PostgreSQL 18 (contenedor local), 2 000 000 de eventos sintéticos (4 organizaciones, cadena válida generada por el disparador real), sin red. No sustituye el ensayo en staging con datos reales.

| Medida | Antes | Después (25 particiones) |
| --- | --- | --- |
| Migración `0046` completa | n/a | 7,8 s |
| Bloqueo máximo visto por una consulta a `audit_events` durante la migración | n/a | 7,8 s (toda la migración) |
| `audit_verify_chain()` con 500 000 eventos de una organización | 9,4 s | 6,7 s |
| Insert de un evento (media / p95) | 5,6 ms / 23 ms | 4,5 ms / 8,5 ms |

- La migración corre en una sola transacción: durante todo ese tiempo `audit_events` no responde (ni lectura ni escritura). Con 2 millones de eventos son unos 8 s; con más volumen crece, probablemente de forma lineal (suposición, no medida). Conviene correrla en una ventana de mantenimiento.
- No se observó degradación del insert ni de `audit_verify_chain()` con 25 particiones. Los eventos de la prueba están todos en la partición legada, así que no mide el reparto entre varias particiones con datos. Es una sola corrida, con ruido.
- No se midió el bloqueo de `audit_create_month_partition` en línea (sigue pendiente en staging).

## Retirar una partición antigua (etapa 1: solo la base; todavía no se puede operar)

> **No se puede ejecutar todavía.** La migración `0048` dejó las funciones, pero sin la exportación al archivo inmutable (etapa 2) ninguna guarda se cumple y no hay forma de retirar nada. Esta sección describe lo que existe y lo que hará falta; se completa con la etapa 2. Hasta mediados de 2027 no habrá ninguna partición retirable: se retira el mes completo cuando todo él supera los 6 meses.

Todas las funciones las ejecuta solo el dueño (rol de migraciones o administrador); ni `iam_app` ni ningún rol de la aplicación tienen acceso. Cada una tiene una variante `_as_of` que recibe la hora y existe solo para ensayar los márgenes: la que se concederá a quien archive siempre usa `now()`.

| Paso | Función | Qué comprueba |
| --- | --- | --- |
| 1. Registrar la exportación | `audit_record_partition_export(partición, clave del objeto, SHA-256, filas, resumen por organización, versión del formato, actor)` | La partición ya cerró (ya no puede recibir eventos), el resumen y el total coinciden con el contenido REAL (la base no confía en quien exporta) y un ancla ya publicada cubre el último evento de cada organización. Se registra una sola vez por partición |
| 2. Separar | `audit_detach_partition(partición, actor)` | Es la partición más antigua; todo su rango supera 6 meses; hay una exportación registrada y el contenido sigue idéntico; un ancla cubre el último evento de cada organización; **no contiene el último evento de ninguna organización**. Su primer eslabón empalma con el punto de control anterior (o con el génesis) y no faltan filas. Escribe un punto de control por organización y separa la partición. Se deshace con `alter table audit_events attach partition ...` (con los límites de la partición) y se puede volver a separar: la espera de 30 días vuelve a contar desde la última separación |
| 3. Eliminar | `audit_drop_detached_partition(partición, actor)` | La partición fue separada por la función, pasaron 30 días y su contenido sigue siendo el exportado. Es lo único que destruye datos |

- **Qué deja rastro:** `audit_partition_lifecycle` (exportada, separada, eliminada, con quién y cuándo) y `audit_chain_checkpoints` (el último eslabón retirado de cada organización). Ambas son de solo agregar, incluso para el dueño.
- **La cadena sigue verificable:** `audit_verify_chain()` arranca desde el punto de control y el disparador de encadenado continúa desde él. `verify-audit-anchors` **no usa** los puntos de control: seguirá avisando `ANCHORED_EVENT_MISSING` por las anclas de eventos retirados. Es a propósito: los puntos de control los escribe quien administra la base y no prueban que el retiro fue legítimo (si el verificador los aceptara, un dueño comprometido ocultaría un borrado o un hash alterado). Perdonarlos exige comprobar la exportación en el archivo inmutable, que llega con la etapa 2; hasta entonces ese aviso es el comportamiento correcto ante un retiro (y ninguno es posible antes de mediados de 2027).
- **Una organización inactiva retrasa el retiro:** si su último evento está en la partición, esa partición no se puede separar hasta que la organización tenga un evento más nuevo.
- **Separar toma un bloqueo exclusivo breve** sobre `audit_events` (espera como máximo 5 s y falla en vez de detener la auditoría): hacerlo en una ventana de poco tráfico.
- **Pendiente de la etapa 2:** el exportador al archivo inmutable, el rol `iam_audit_archiver` con login propio y su política de lectura, y el ensayo contra el bucket real.
