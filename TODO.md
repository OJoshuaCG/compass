# Pendientes de Compass

Único backlog del proyecto: aquí solo está lo que **falta**. Lo que ya está hecho se ve en `docs/handoff.md` §1 y en el detalle de cada trabajo en `odd/tasks/`.

Estado verificado contra el código el 2026-11-30, sin ejecutar pruebas porque no había dependencias instaladas. El backlog anterior (épicas A a T) sigue en el historial de git; la columna «Antes» da sus IDs para rastrearlos.

## Reglas

- Cada fila tiene un ID estable que no se reutiliza. Al terminarla, se borra la fila y se anota en la bitácora de su documento de `odd/tasks/`; si cambia el estado de una fase, también en `docs/handoff.md` §1.
- «Puerta = sí» significa que bloquea cargar credenciales reales (ver «Puerta de producción»).
- Las filas en rutas protegidas necesitan el encargo de la persona dueña (`CLAUDE.md`, «Rutas protegidas»).
- Una decisión del dueño (`DEC-*`) bloquea las filas que la citan; al decidirse, se anota en el ADR o en el documento ODD que corresponda.

## Código

| ID | Qué falta | Área | Puerta | Protegida | Antes | Detalle |
| --- | --- | --- | --- | --- | --- | --- |
| COD-1 | Declarar en la matriz de autorización las 14 rutas que faltan: 5 de `/inbound/receipts/…` (borrado y vista previa de correo), 6 de `/integrations/smtp` y 3 de salud de credenciales (`/accounts/:accountId/health`, `/credential-health/groups/:groupId`, `/credential-health/organization`). **Las dos pruebas de la matriz fallan hoy** (verificado el 2026-11-30; es lo único que falla en `@iam/api`, 3021 de 3023) | Transversal | sí | sí (prueba de autorización) | — | `apps/api/test/authorization-matrix.e2e.test.ts`; `odd/tasks/inbound-mail-delete.md`, `odd/tasks/smtp-mail-settings.md`, `odd/tasks/credential-health.md` |
| COD-3 | Agregar el `eyebrow` del encabezado en Seguridad (`/security`), lo único que quedó pendiente de recuperar del diseño perdido al unir `dev` en `main`. Es ruta protegida (`features/security`) y no entró en el encargo del 2026-11-30 | Interfaz | no | sí | adopt-main-ui T4 | `odd/tasks/merge-ui-recovery.md` |
| COD-4 | Aislar el generador de TOTP en su propio proceso; hoy corre dentro de la API (`container.ts`). El ADR 0034 lo exige antes de producción | Bóveda | sí | sí | N4 | `docs/adr/0034-totp-generator-in-api-process.md` |
| COD-5 | API de lectura de auditoría con alcance (toda la organización o subárbol) y pantalla real. `/audit` hoy es una maqueta con datos ficticios, solo en desarrollo | Gobernanza | sí | sí | R1 | `docs/business/governance.md` |
| COD-6 | Acceso temporal (solicitud, aprobación, vencimiento, auditoría y pantalla). Solo existe la tabla `access_requests` | Gobernanza | sí | sí | P3 | `docs/business/governance.md` |
| COD-7 | Alertas críticas que faltan: cadena de auditoría rota (conectar `verify-audit-chain` a la cola de alertas), fallo de `audit-partitions`, picos de fallos o negaciones, errores del KMS, desfase del reloj y rotaciones vencidas; canal de seguridad por Telegram para Administradores, con su pantalla | Gobernanza | sí | sí (auditoría) | R2, integrations T4 | `odd/tasks/integrations.md`, `docs/business/governance.md` §5 |
| COD-8 | Huecos de las bajas: informe para quien recibe la cuenta con lo que la persona conocía (hoy va a quien dio la baja y solo con conteos), medición de la duración, y API y pantalla para atender las tareas de rotación | Gobernanza | sí | sí | P1 | `odd/tasks/offboarding.md` |
| COD-9 | Retiro y archivo de particiones de auditoría (DETACH, rol de archivado, exportación al archivo de 2 años) | Gobernanza | sí | sí | ADR 0024 | `odd/tasks/audit-partitioning.md` |
| COD-10 | Cerrar las sesiones de una persona al cambiar sus roles o permisos especiales, como ya pasa al suspender, desactivar o cambiar rango. Depende de DEC-5 | Identidad | sí | sí | AU-9 | `apps/api/src/modules/access/application/manage-person-roles.ts` |
| COD-11 | Carrera al retirar una clave de firma OIDC. Necesita una migración de criptografía; depende de DEC-11 | OIDC | no (OIDC apagado) | sí | phase-2 L30 | `odd/tasks/phase-2-oidc-sso.md` |
| COD-12 | Reglas de lint `jsx-a11y` y contra textos literales. Requiere una dependencia nueva (DEC-12) | Interfaz | no | no | A7c | `docs/frontend.md` §13 |
| COD-13 | Lo que falta del diálogo «Acceso»: resumen de permisos por rol, descripciones de unos 50 permisos en el catálogo (texto en los dos idiomas) y una pestaña en la URL (no está definido a qué pestaña se refería la nota original). Ya hechos el 2026-11-30: confirmar al cerrar con cambios y refrescar la gestión de equipo al guardar roles | Identidad | no | no | A6b | `docs/frontend.md` §18 |
| COD-14 | Acceso de emergencia: concederse VIEW a cualquier cuenta con reautenticación, motivo, auditoría crítica y aviso. Hoy solo existe el permiso en el catálogo. Depende de DEC-16 | Gobernanza | según DEC-16 | sí | — | `docs/business/permissions-and-sharing.md` §9 |
| COD-15 | Restablecer los factores de una persona que perdió TOTP, passkeys y códigos: lo hace su responsable (o la Raíz) con reautenticación y motivo, conservando sus comparticiones. Depende de DEC-16 | Identidad | según DEC-16 | sí | AU-13 | `docs/business/authentication.md` |
| COD-16 | Verificador diario del ancla: comparar el bucket con la base (el evento anclado sigue existiendo con ese hash y la cadena no retrocede). `verify-audit-chain` solo revisa la cadena dentro de la base | Gobernanza | sí | sí (auditoría) | H1 (verificador) | `docs/runbooks/anchor-audit.md` |
| COD-17 | Invalidar una versión de clave de datos recién creada si su rotación sale mal (hoy no hay vuelta atrás y las versiones son inmutables). Necesita ADR | Criptografía | sí | sí | F4a | `docs/ops-commands/rotate-dek.md`, `docs/adr/0040-dek-rotation-and-cache-coherence.md` |

## Pruebas

| ID | Qué falta | Área | Puerta | Detalle |
| --- | --- | --- | --- | --- |
| PRB-1 | Dejar `pnpm test` y `pnpm e2e` completos en verde. Corrida del 2026-11-30 (ver `docs/handoff.md` §1): `pnpm e2e` 32 de 32; falla solo la matriz (COD-1) y, de forma intermitente, la latencia mixta (DEC-18) | Transversal | sí | — |
| PRB-2 | e2e de navegador que todavía no existen: compartir con persona y con grupo (necesita una segunda persona registrada); flujos del 2FA (manual, confirmar, código, exportar, retirar, desbloquear); permisos especiales y diálogo «Acceso»; enlace de invitación; `/setup` (necesita otra pila con `FIRST_SETUP_TOKEN`); borrado y vista previa de correo (necesita un servidor IMAP de pruebas); flujo SSO real. Ya cubiertos el 2026-11-30: etiquetas, búsqueda, vistas guardadas, inventario y grupos | Transversal | sí | `odd/tasks/e2e-import-specs.md`, `e2e/tests/vault-accounts-search.spec.ts` |
| PRB-3 | e2e HTTP de `POST /setup` y de las rutas de `/inbound/receipts/…` | Identidad, correo | sí | `odd/tasks/first-root-setup.md`, `odd/tasks/inbound-mail-delete.md` |
| PRB-5 | Dos pruebas puntuales que siguen sin existir: el plan de ejecución del índice ciego de la búsqueda por usuario (que use el índice y no recorra la tabla) y el `ON CONFLICT` del trigger de techo de rango (A2a, punto 5). Hechas el 2026-11-30: la atomicidad de `restoreVersion` con un cifrado que falla (si se devuelve el error en vez de lanzarlo, falla), el aislamiento de las vistas guardadas entre organizaciones (ya lo cubre `db/tests/rls.test.ts`, que recorre todas las tablas con dos organizaciones) y la migración 0042 (ya tiene `password-fingerprint-strength.test.ts`, que pasa) | Bóveda, identidad | sí | `odd/tasks/vault-search.md`, `docs/adr/0008-authority-rank-and-subtree.md` |
| PRB-6 | Jueces ciegos y mutación que no tienen registro: enlace de invitación; auditoría de plataforma de claves OIDC (T13, se revisó sin jueces); integraciones T3 | Identidad, OIDC, integraciones | sí | `odd/tasks/invitation-link.md`, `odd/tasks/phase-2-oidc-sso.md`, `odd/tasks/integrations.md` |

## Revisión humana

| ID | Qué falta | Puerta | Detalle |
| --- | --- | --- | --- |
| REV-1 | Revisar las pruebas marcadas `SENSIBLE` (unos 67 archivos en `apps`, `db`, `e2e` y `packages`). **No hay registro de ninguna revisión hecha**: autorización, aislamiento, criptografía, auditoría, bóveda, correo entrante, OIDC, bajas y transferencia de la Raíz | sí | `grep -rl SENSIBLE apps db e2e packages`; anotar cada revisión en el documento ODD del trabajo |
| REV-2 | Validar a mano a 375, 768, 1024 y 1440 px: pantallas SSO (`/sso/reauth`, `/sso/consent`, `/sso/clients`), `/inbound/*`, `/alerts` (SMTP y Telegram) | no | `CLAUDE.md`, «Terminado significa» |
| REV-3 | Hojas de revisión de integraciones y hallazgos de un solo juez en las decisiones del 2026-11-04 (L7, L21) | no | `odd/tasks/integrations.md`, `odd/tasks/owner-decisions-2026-11-04.md` |

## Operación

| ID | Qué falta | Puerta | Detalle |
| --- | --- | --- | --- |
| OPS-1 | Programar en el anfitrión los 6 comandos periódicos: `purge-expired`, `anchor-audit`, `audit-partitions`, `verify-audit-chain`, `complete-root-transfers` y `check-quarantined-events` | sí | `docs/deployment.md`, runbooks de cada uno |
| OPS-2 | Crear y verificar el bucket de Wasabi con bloqueo de borrado para el ancla diaria de auditoría | sí | `docs/runbooks/anchor-audit.md` |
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
| DEC-5 | ¿Se cierran las sesiones al cambiar los roles de una persona? | COD-10 | — |
| DEC-6 | Avisos de seguridad pendientes: qué es un «dispositivo nuevo», acción para regenerar códigos de recuperación, aviso al responsable y aviso a la Raíz cuando `recover-root` le quita el TOTP | — | `odd/tasks/security-notices.md` |
| DEC-7 | Cambio de rango: qué falta para los grupos ahora que ya se comparte con grupos | — | `odd/tasks/rank-change-roles.md` |
| DEC-8 | Techo de rango: revalidar a quienes ya tienen un rol cuando se edita, democión y quién actúa en la base | — | `docs/adr/0008-authority-rank-and-subtree.md` |
| DEC-9 | Bóveda: las decisiones abiertas de la alerta de revelaciones y del aviso de 24 h; secreto retirado sin sucesora; retención de 7 días del outbox; umbral de 10 intentos del TOTP; tarea de rotación al exportar; filtro «Sin 2FA» por tipo; operación de recifrar; texto de búsqueda de las vistas guardadas en claro | — | `odd/tasks/phase-1b-worker.md`, `odd/tasks/totp-confirm-limit.md`, `odd/tasks/vault-search.md` |
| DEC-10 | Correo entrante: revisión legal de privacidad (A10) y supuestos L12 y L13 de la vista previa del correo | Puerta (A10) | `odd/tasks/inbound-mail-delete.md` |
| DEC-11 | OIDC: encargo para la migración que corrige el retiro de claves (L30) y si el diálogo del secreto se cierra con Escape (L34) | COD-11 | `odd/tasks/phase-2-oidc-sso.md` |
| DEC-12 | Aprobar la dependencia para el lint de accesibilidad y de textos literales | COD-12 | — |
| DEC-13 | ¿Se da por cerrado el «punto de entrada del worker» con el diseño actual (outbox dentro de la API y comandos periódicos aparte)? | — | `docs/adr/0035-transactional-outbox-for-events.md` |
| DEC-14 | Bajas: confirmar el supuesto de que la Raíz no sirve de respaldo fuera de la rama (L12) | — | `odd/tasks/owner-decisions-2026-11-04.md` |
| DEC-15 | Reevaluar las fases 3 y 7 después de la prueba de penetración | — | `plan.md` |
| DEC-16 | ¿El acceso de emergencia (COD-14) y el restablecimiento de factores por el responsable (COD-15) entran antes de producción o se difieren? Hoy una persona sin factores ni códigos no tiene recuperación dentro del sistema | COD-14, COD-15 | `docs/business/permissions-and-sharing.md` §9, `docs/business/authentication.md` |
| DEC-17 | Canal seguro para entregar la contraseña inicial regenerada de la Raíz (hoy no hay comando propio para regenerarla) | OPS-5 | `docs/runbooks/regenerate-root-initial-password.md` |
| DEC-18 | La prueba de latencia mixta de la auditoría (ADR 0023: 40 escritores cortos y 10 bajas simultáneas en una organización) pasa 8 de 8 en un equipo limpio, con p95 de 844 ms contra el umbral de 1000 ms, pero es sensible a la carga de la máquina: falla cuando corre junto con otra carga pesada (por ejemplo, en paralelo con la API dentro de `pnpm test` en un equipo saturado). Ese margen estrecho es real: las bajas comparten el bloqueo de jerarquía de la organización y se encolan. ¿Se acepta la carga como irreal para el tamaño previsto (menos de 20 clientes de unas 3 personas) y se ajusta la carga o el umbral, se ejecuta esa prueba aparte de la suite general, o se revisa el diseño? | PRB-1 | `db/tests/audit-latency-mixed.test.ts`, `docs/adr/0023-audit-advisory-lock-and-long-transactions.md`, `odd/tasks/e2e-after-merge.md` |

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

1. Código: COD-1, COD-4 a COD-10, COD-16, COD-17, y COD-14 y COD-15 si DEC-16 los incluye.
2. Pruebas: PRB-1, PRB-2, PRB-3, PRB-5 y PRB-6 en verde, con fecha.
3. Revisión humana de las pruebas `SENSIBLE` (REV-1).
4. Operación: OPS-1 a OPS-9 hechos y ensayados.
5. Prueba de penetración externa sin hallazgos altos ni críticos abiertos (DEC-1) y revisión legal del correo entrante (DEC-10).
6. CI en verde en GitHub, si DEC-3 lo confirma (OPS-11).
