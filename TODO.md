# Pendientes de Compass

Único backlog del proyecto: aquí solo está lo que **falta**. Lo que ya está hecho se ve en `docs/handoff.md` §1 y en el detalle de cada trabajo en `odd/tasks/`.

Estado verificado contra el código el 2026-11-30, sin ejecutar pruebas porque no había dependencias instaladas. El backlog anterior (épicas A a T) sigue en el historial de git; la columna «Antes» da sus IDs para rastrearlos.

## Reglas

- Cada fila tiene un ID estable que no se reutiliza. Al terminarla, se borra la fila y el cuerpo del commit dice qué se hizo; si cambia el estado de una fase, también en `docs/handoff.md` §1 (al cerrar el lote).
- «Puerta = sí» significa que bloquea cargar credenciales reales (ver «Puerta de producción»).
- Las filas en rutas protegidas necesitan el encargo de la persona dueña (`CLAUDE.md`, «Rutas protegidas»).
- Una decisión del dueño (`DEC-*`) bloquea las filas que la citan; al decidirse, se anota en el ADR o en el documento ODD que corresponda.

## Código

| ID | Qué falta | Área | Puerta | Protegida | Antes | Detalle |
| --- | --- | --- | --- | --- | --- | --- |
| COD-4 | Aislar el generador de TOTP en su propio proceso; hoy corre dentro de la API (`container.ts`). El ADR 0034 lo exige antes de producción. **Ya hay un borrador de cómo** ([ADR 0053](docs/adr/0053-totp-generator-isolation.md), opción B recomendada); falta tu decisión (DEC-19). Tamaño M a L | Bóveda | sí | sí | N4 | `docs/adr/0053-totp-generator-isolation.md` |
| COD-6 | Acceso temporal (solicitud, aprobación, vencimiento, auditoría y pantalla). Solo existe la tabla `access_requests` | Gobernanza | sí | sí | P3 | `docs/business/governance.md` |
| COD-7 | Alertas críticas que faltan: cadena de auditoría rota (conectar `verify-audit-chain` a la cola de alertas), fallo de `audit-partitions`, picos de fallos o negaciones, errores del KMS, desfase del reloj y rotaciones vencidas; canal de seguridad por Telegram para Administradores, con su pantalla | Gobernanza | sí | sí (auditoría) | R2, integrations T4 | `odd/tasks/integrations.md`, `docs/business/governance.md` §5 |
| COD-9 | Retiro y archivo de particiones de auditoría, ETAPA 2: el exportador al archivo inmutable de 2 años (bucket nuevo con Object Lock y credenciales propias, recomendado en la opción A del ADR 0024), el rol `iam_audit_archiver` con login propio y su política de lectura sobre cada partición, el comando periódico (exportar, verificar, registrar la exportación, separar y, tras 30 días, eliminar) y su runbook. La etapa 1 (puntos de control, bitácora del ciclo de vida y funciones con todas las guardas) está hecha en la migración `0048`; sin exportación registrada no retira nada. La etapa 2 también debe: hacer que `verify-audit-anchors` use los puntos de control y perdone las anclas de eventos retirados solo con la exportación comprobada en el archivo inmutable (hoy las reporta como `ANCHORED_EVENT_MISSING`, a propósito); que el manifiesto de cada paquete lleve el hash del anterior (ADR 0024, contenido de la exportación); validar el nombre de partición y limitar `audit_partition_summary` al rol de archivado al concederlo; y decidir qué hacer con una organización inactiva que retrasa el retiro (por ejemplo un evento periódico por organización). Hasta mediados de 2027 no hay ninguna partición retirable | Gobernanza | sí | sí | ADR 0024 | `docs/adr/0024-audit-retention-vs-revoke-delete.md`, `docs/runbooks/audit-partitions.md` |
| COD-11 | Carrera al retirar una clave de firma OIDC. Necesita una migración de criptografía; depende de DEC-11 | OIDC | no (OIDC apagado) | sí | phase-2 L30 | `odd/tasks/phase-2-oidc-sso.md` |
| COD-13 | Lo que falta del diálogo «Acceso»: resumen de permisos por rol, descripciones de unos 50 permisos en el catálogo (texto en los dos idiomas) y una pestaña en la URL (no está definido a qué pestaña se refería la nota original). Ya hechos el 2026-11-30: confirmar al cerrar con cambios y refrescar la gestión de equipo al guardar roles | Identidad | no | no | A6b | `docs/frontend.md` §18 |
| COD-14 | Acceso de emergencia: concederse VIEW a cualquier cuenta con reautenticación, motivo, auditoría crítica y aviso. Hoy solo existe el permiso en el catálogo. Depende de DEC-16 | Gobernanza | según DEC-16 | sí | — | `docs/business/permissions-and-sharing.md` §9 |
| COD-15 | Restablecer los factores de una persona que perdió TOTP, passkeys y códigos: lo hace su responsable (o la Raíz) con reautenticación y motivo, conservando sus comparticiones. Depende de DEC-16 | Identidad | según DEC-16 | sí | AU-13 | `docs/business/authentication.md` |
| COD-17 | Invalidar una versión de clave de datos recién creada si su rotación sale mal (hoy no hay vuelta atrás y las versiones son inmutables). Necesita ADR | Criptografía | sí | sí | F4a | `docs/ops-commands/rotate-dek.md`, `docs/adr/0040-dek-rotation-and-cache-coherence.md` |
| COD-19 | Exportar la auditoría a CSV (governance §1.3). Saca datos de la bitácora: necesita decidir reautenticación, motivo escrito, tope de filas y que la propia exportación quede auditada (evento crítico) | Gobernanza | no | sí | COD-5 | `docs/business/governance.md` §1.3 |
| COD-20 | Línea de tiempo de la auditoría por persona, por cuenta y por credencial, y el enlace «Ver en auditoría» desde roles y cuentas (hoy la pantalla filtra por tipo, periodo y búsqueda, no por objeto) | Gobernanza | no | no | COD-5 | `docs/business/governance.md` §1.3, `docs/frontend.md` |
| COD-21 | Endurecer el verificador del ancla (`verify-audit-anchors`): listar versiones y marcadores de borrado del bucket (`ListObjectVersions`, con `s3:ListBucketVersions` en la credencial de lectura) y reportar claves con más de una versión o con un marcador de borrado. Hoy es un límite documentado en el runbook | Gobernanza | no | sí (auditoría) | COD-16 | `docs/runbooks/verify-audit-anchors.md` |

## Pruebas

| ID | Qué falta | Área | Puerta | Detalle |
| --- | --- | --- | --- | --- |
| PRB-1 | Dejar `pnpm test` y `pnpm e2e` completos en verde. Corrida del 2026-11-30 (ver `docs/handoff.md` §1): todo en verde; la latencia de auditoría corre aparte con `pnpm test:latency` (decisión de la persona dueña, 2026-11-30) | Transversal | sí | — |
| PRB-2 | e2e de navegador que todavía no existen: compartir con persona y con grupo (necesita una segunda persona registrada); flujos del 2FA que faltan (el bloqueo escalonado tras códigos incorrectos y su desbloqueo por otra persona, que necesita una segunda persona); permisos especiales y diálogo «Acceso»; enlace de invitación; `/setup` (necesita otra pila con `FIRST_SETUP_TOKEN`); borrado y vista previa de correo (necesita un servidor IMAP de pruebas); flujo SSO real. Ya cubiertos el 2026-11-30: etiquetas, búsqueda, vistas guardadas, inventario, grupos y el segundo factor (clave manual, código incorrecto, código a demanda, exportar con motivo y retirar) | Transversal | sí | `odd/tasks/e2e-import-specs.md`, `e2e/tests/vault-accounts-search.spec.ts` |
| PRB-3 | e2e HTTP de `POST /setup` y de las rutas de `/inbound/receipts/…` | Identidad, correo | sí | `odd/tasks/first-root-setup.md`, `odd/tasks/inbound-mail-delete.md` |
| PRB-6 | Jueces ciegos y mutación que no tienen registro: enlace de invitación; auditoría de plataforma de claves OIDC (T13, se revisó sin jueces); integraciones T3 | Identidad, OIDC, integraciones | sí | `odd/tasks/invitation-link.md`, `odd/tasks/phase-2-oidc-sso.md`, `odd/tasks/integrations.md` |
| PRB-7 | Medir con volumen real (millones de eventos, 30 días) la consulta de lectura de auditoría con alcance de subárbol: las condiciones `or` con subconsultas pueden impedir el uso de los índices por objeto y por persona. Con `EXPLAIN (ANALYZE, BUFFERS)` en una copia, no en producción | Gobernanza | sí | `apps/api/src/modules/audit/infrastructure/pg-audit-event-reader.ts` |

## Revisión humana

| ID | Qué falta | Puerta | Detalle |
| --- | --- | --- | --- |
| REV-1 | Revisar las pruebas marcadas `SENSIBLE` (unos 67 archivos en `apps`, `db`, `e2e` y `packages`). **No hay registro de ninguna revisión hecha**: autorización, aislamiento, criptografía, auditoría, bóveda, correo entrante, OIDC, bajas y transferencia de la Raíz | sí | `grep -rl SENSIBLE apps db e2e packages`; anotar cada revisión en el documento ODD del trabajo |
| REV-2 | Validar a mano a 375, 768, 1024 y 1440 px: pantallas SSO (`/sso/reauth`, `/sso/consent`, `/sso/clients`), `/inbound/*`, `/alerts` (SMTP y Telegram) | no | `CLAUDE.md`, «Terminado significa» |
| REV-3 | Hojas de revisión de integraciones y hallazgos de un solo juez en las decisiones del 2026-11-04 (L7, L21) | no | `odd/tasks/integrations.md`, `odd/tasks/owner-decisions-2026-11-04.md` |

## Operación

| ID | Qué falta | Puerta | Detalle |
| --- | --- | --- | --- |
| OPS-1 | Programar en el anfitrión los 7 comandos periódicos: `purge-expired`, `anchor-audit`, `verify-audit-anchors`, `audit-partitions`, `verify-audit-chain`, `complete-root-transfers` y `check-quarantined-events` | sí | `docs/deployment.md`, runbooks de cada uno |
| OPS-2 | Crear y verificar el bucket de Wasabi con bloqueo de borrado para el ancla diaria de auditoría, con dos credenciales: una solo de escritura (`anchor-audit`) y otra solo de lectura (`verify-audit-anchors`) | sí | `docs/runbooks/anchor-audit.md`, `docs/runbooks/verify-audit-anchors.md` |
| OPS-3 | Respaldos `pg_dump` cada hora, cifrados, a Wasabi (RPO 1 h, RTO 4 h). No hay script ni cron en el repositorio | sí | `docs/runbooks/restore-backup.md` |
| OPS-4 | Probar el adaptador de AWS KMS contra AWS real | sí | `docs/runbooks/restore-with-kms.md` |
| OPS-5 | Definir los 66 comandos «por definir» de 14 runbooks | sí | `docs/runbooks/`, `docs/ops-commands/` |
| OPS-6 | Ensayar los 19 runbooks (todos están en borrador o sin ensayar), incluido el de caída total, y hacer un simulacro completo de restauración que abra secretos con el KMS real | sí | `docs/runbooks/README.md` |
| OPS-7 | En staging: alta inicial por `/setup`, ensayo del particionado de auditoría y una corrida completa de migraciones en PostgreSQL 18 | sí | `docs/runbooks/audit-partitions.md`, `docs/deployment.md` §2.10 |
| OPS-8 | Ensayar el sondeo contra el servidor IMAP real: UIDPLUS, permiso de borrar y qué devuelve `messageDelete` con un UID inexistente | sí | `docs/runbooks/inbound-poll.md` |
| OPS-9 | SPF, DKIM y DMARC del dominio de correo | sí | `docs/runbooks/configure-mail.md` |
| OPS-10 | SSO: registrar un cliente OIDC interno real, escribir el modelo de amenazas de `federation` y activar `OIDC_ENABLED` | no (antes de activar el SSO) | `docs/threat-model.md`, `odd/tasks/phase-2-oidc-sso.md` |
| OPS-11 | Primera ejecución del CI en GitHub, con `pnpm audit` y escáneres de seguridad. Depende de DEC-3 | según DEC-3 | `.github/workflows/ci.yml` |
| OPS-12 | Fijar por SHA de commit las acciones de `.github/workflows/pages.yml`, como ya hace `ci.yml`. Resolver los SHA necesita un comando de red autorizado | no | `.github/workflows/pages.yml` |

## Decisiones del dueño

| ID | Pregunta | Bloquea | Detalle |
| --- | --- | --- | --- |
| DEC-1 | Proveedor y presupuesto de la prueba de penetración externa. Se iba a retomar el 2026-11-09 y no hay registro | Puerta | Su alcance incluye los códigos entrantes |
| DEC-2 | Guardia: orden de aviso y quién recibe cada alerta | COD-7 | — |
| DEC-3 | ¿El CI es condición de la puerta (decisión del 2026-11-04) o sigue despriorizado? | OPS-11 | — |
| DEC-6 | Avisos de seguridad pendientes: qué es un «dispositivo nuevo», acción para regenerar códigos de recuperación, aviso al responsable y aviso a la Raíz cuando `recover-root` le quita el TOTP | — | `odd/tasks/security-notices.md` |
| DEC-7 | Cambio de rango: qué falta para los grupos ahora que ya se comparte con grupos | — | `odd/tasks/rank-change-roles.md` |
| DEC-8 | Techo de rango: revalidar a quienes ya tienen un rol cuando se edita, democión y quién actúa en la base | — | `docs/adr/0008-authority-rank-and-subtree.md` |
| DEC-9 | Bóveda: las decisiones abiertas de la alerta de revelaciones y del aviso de 24 h; secreto retirado sin sucesora; retención de 7 días del outbox; umbral de 10 intentos del TOTP; tarea de rotación al exportar; filtro «Sin 2FA» por tipo; operación de recifrar; texto de búsqueda de las vistas guardadas en claro | — | `odd/tasks/phase-1b-worker.md`, `odd/tasks/totp-confirm-limit.md`, `odd/tasks/vault-search.md` |
| DEC-10 | Correo entrante: revisión legal de privacidad (A10) y supuestos L12 y L13 de la vista previa del correo | Puerta (A10) | `odd/tasks/inbound-mail-delete.md` |
| DEC-11 | OIDC: encargo para la migración que corrige el retiro de claves (L30) y si el diálogo del secreto se cierra con Escape (L34) | COD-11 | `odd/tasks/phase-2-oidc-sso.md` |
| DEC-13 | ¿Se da por cerrado el «punto de entrada del worker» con el diseño actual (outbox dentro de la API y comandos periódicos aparte)? | — | `docs/adr/0035-transactional-outbox-for-events.md` |
| DEC-14 | Bajas: confirmar el supuesto de que la Raíz no sirve de respaldo fuera de la rama (L12) | — | `odd/tasks/owner-decisions-2026-11-04.md` |
| DEC-15 | Reevaluar las fases 3 y 7 después de la prueba de penetración | — | `plan.md` |
| DEC-16 | ¿El acceso de emergencia (COD-14) y el restablecimiento de factores por el responsable (COD-15) entran antes de producción o se difieren? Hoy una persona sin factores ni códigos no tiene recuperación dentro del sistema | COD-14, COD-15 | `docs/business/permissions-and-sharing.md` §9, `docs/business/authentication.md` |
| DEC-17 | Canal seguro para entregar la contraseña inicial regenerada de la Raíz (hoy no hay comando propio para regenerarla) | OPS-5 | `docs/runbooks/regenerate-root-initial-password.md` |
| DEC-19 | Aislamiento del generador de TOTP (ADR 0053): ¿opción B (proceso aparte que descifra él mismo) o C (con clave KMS propia)?, ¿es aceptable que registrar, confirmar y exportar sigan viendo la semilla en la API?, ¿falla cerrada si el generador cae? y ¿segundo contenedor o segundo proceso? Mi recomendación está en el ADR | COD-4 | `docs/adr/0053-totp-generator-isolation.md` |
| DEC-20 | Lectura de la auditoría (COD-5), tres supuestos a confirmar: 1) «sus propios recursos» de `audit.read_scope` = lo que la persona gestiona con nivel MANAGE, **hoy**, de forma retroactiva (ve el historial previo de ese recurso y pierde el de uno cuyo MANAGE se le retira); 2) quien lee un recurso gestionado ve también la IP y los metadatos (por ejemplo, el motivo escrito de una revelación) de quienes actuaron fuera de su subárbol; 3) leer la auditoría no deja un evento propio. Se tomó la opción más estrecha que cumple el documento; todo es reversible sin migración | — | `odd/tasks/phase-1c-governance-batch.md` |
| DEC-21 | Tareas de rotación y bajas (COD-8), supuestos a confirmar: 1) el informe de baja de quien recibe la cuenta es la pantalla «Tareas de rotación» (con de quién viene cada tarea), no un correo, porque el correo no lleva nombres de cuentas ni de credenciales; 2) Raíz y Administradores ven las tareas de toda la organización y el resto solo las asignadas a su persona; 3) una contraseña distinta cierra las tareas de baja aunque la credencial tenga segundo factor (el segundo factor solo se exige rotar cuando se exportó; en una credencial solo de segundo factor, cierra confirmar un factor nuevo). 4) con solo `rotation.manage`, Raíz y Administradores ven los nombres de las cuentas y credenciales con tarea de toda la organización aunque no tengan `vault.inventory.read`; 5) quien tiene una tarea asignada sigue viendo el nombre de la cuenta aunque haya perdido acceso a ella, hasta que se cierre. Se tomó la opción más estrecha; todo es reversible sin migración | — | `odd/tasks/phase-1c-governance-batch.md` |

## Diferido o descartado (no se trabaja)

| Trabajo | Situación |
| --- | --- |
| Entrega del 2FA por celular | Diferido a v1.1 (ADR 0017) |
| SMS (puerto, adaptador y pantalla) | Diferido a v1.1, a la espera del proveedor |
| Tabla de ajustes del sistema | Diferido hasta que haya un caso que la necesite (`odd/tasks/system-settings.md`) |
| Exigir passkeys a la Raíz y a los Administradores | Pospuesto para después de producción, salvo que la prueba de penetración lo pida |
| Señal «correo de recuperación externo» en la salud de credenciales | Pospuesta para después de producción |
| Reautenticación con código de recuperación | Descartada (ADR 0033) |
| Redis para los contadores | Descartado: una sola instancia de la API (ADR 0039) |

## Puerta de producción

No se carga ninguna credencial real hasta cumplir todo esto:

1. Código: COD-4, COD-6 a COD-9, COD-17, y COD-14 y COD-15 si DEC-16 los incluye.
2. Pruebas: PRB-1, PRB-2, PRB-3 y PRB-6 en verde, con fecha.
3. Revisión humana de las pruebas `SENSIBLE` (REV-1).
4. Operación: OPS-1 a OPS-9 hechos y ensayados.
5. Prueba de penetración externa sin hallazgos altos ni críticos abiertos (DEC-1) y revisión legal del correo entrante (DEC-10).
6. CI en verde en GitHub, si DEC-3 lo confirma (OPS-11).
