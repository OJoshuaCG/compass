# Traspaso: dónde estamos y cómo retomar

Documento de continuidad. Responde tres preguntas: **dónde estamos**, **cómo se retoma el trabajo en otra máquina** y **qué sigue**. Lo pendiente, con su ID, vive en un solo lugar: [`TODO.md`](../TODO.md). Lo pedido y decidido en trabajos con encargo está en [`odd/tasks/`](../odd/tasks/README.md); lo hecho paso a paso, en el cuerpo de los commits.

Se actualiza cuando cambia el estado de una fase. Última verificación contra el código: 2026-11-30 (estática; ver la nota de calidad).

## 1. Dónde estamos

| Fase | Estado | Qué falta (IDs de `TODO.md`) |
| --- | --- | --- |
| 0 · Fundaciones | **Hecha.** Monorepo, aislamiento por organización en todas las tablas, criptografía, auditoría encadenada, interfaz bilingüe | Primera ejecución del CI en GitHub (OPS-11, una ejecución verde antes de producción) |
| 1a · Identidad | **Hecha en lo funcional.** Invitación con enlace, contraseña, 2FA obligatorio (TOTP y passkeys opcionales), sesiones, reautenticación con TOTP o passkey, gestión de personas, cambio de rango, roles y permisos especiales, alta de la primera organización por enlace, códigos de emergencia y recuperación de la Raíz por dos custodios | e2e de navegador (PRB-2), revisión humana (REV-1), decisiones DEC-7 y DEC-8 |
| 1b · Bóveda y 2FA | **Hecha en lo funcional.** Cuentas, credenciales con versiones y restauración, revelado con reautenticación y límite por hora, compartición con personas y grupos, 2FA en el servidor (clave manual, imagen, captura de pestaña, Google Authenticator), importación por CSV, búsqueda con índice ciego, vistas guardadas y etiquetas | Ensayar en Dokploy el generador de TOTP aislado (COD-4 está construido), e2e de navegador (PRB-2), pruebas puntuales (PRB-5), REV-1, decisiones DEC-9. La entrega por celular pasó a v1.1 |
| 1c · Gobernanza | **En curso.** Hechos: bajas con reasignación y rotación a 72 h, transferencia de la Raíz, salud de credenciales, ancla diaria de auditoría y su verificación diaria contra la base, particionado mensual, lectura real de la auditoría (`/audit`, con alcance por permiso), tareas de rotación con su pantalla y cierre automático, panel de alertas `/alerts` (correo, Telegram de infraestructura y SMTP por organización), acceso de emergencia de 1 hora (COD-14), acceso temporal con aprobación (COD-6, 2026-12-04), aviso de eventos críticos a la Raíz y por Telegram a quien vincule su chat, con la pantalla `/security-alerts` (COD-25) | Exportación y línea de tiempo de la auditoría (COD-19, COD-20), retiro de particiones (COD-9) |
| 2 · Proveedor OIDC (SSO) | **Construida, apagada por defecto** (`OIDC_ENABLED`). Clientes por organización, claves de firma cifradas y auditadas, consentimiento, reautenticación, cascada de revocación y cierre por canal trasero | REV-2, OPS-10 (cliente real, modelo de amenazas de `federation`) |
| 4 · Códigos entrantes | **Construida salvo la operación real.** Sondeo IMAP en proceso propio, vistas filtradas por plantilla, compartición, revelado auditado de restablecimientos, borrado y vista previa del correo a petición | OPS-8 (servidor IMAP real). Sin revisión legal externa (2026-12-04). El SMS pasó a v1.1 |
| Puerta de producción | **No iniciada.** **No se carga ninguna credencial real** | Lista completa en `TODO.md`, «Puerta de producción» |
| 3, 5, 6 y 7 | No iniciadas | Ver `plan.md`; reevaluarlas cuando la persona dueña lo pida (DEC-15) |

**Calidad (corrida completa del 2026-11-30, equipo limpio, Podman y Chrome locales).** `pnpm e2e` (entonces la suite completa, hoy `pnpm e2e:full`): 40 de 40. `@iam/web` 1212 de 1212, `@iam/api` 3026 de 3026 (incluida la matriz de autorización), `@iam/ui` 103, `@iam/contracts` 16, `@iam/i18n` 25. `@iam/db` 258 de 258; las pruebas de latencia de auditoría (4) corren aparte con `pnpm test:latency` y pasan (el 2026-11-30 con carga normal, solas), porque dentro de `pnpm test` competían por la máquina con la API. Ninguna prueba marcada `SENSIBLE` tiene revisión humana registrada (REV-1). Detalle en `odd/tasks/e2e-after-merge.md`.

## 2. Qué sigue, en orden

1. **Mantener la suite en verde:** PRB-1 (la latencia de auditoría corre aparte con `pnpm test:latency`; decisión del 2026-11-30).
2. **Decisiones del dueño:** ninguna bloquea la puerta. Siguen abiertas DEC-1 (si se hace una prueba de penetración externa, opcional), DEC-7, DEC-8, DEC-9, DEC-13, DEC-14 y DEC-15, todas sin bloquear (§5).
3. **Cerrar la fase 1c:** COD-9 (etapa 2, fuera de la puerta) y COD-19 y COD-20 (auditoría), todas en rutas protegidas: piden el encargo una sola vez para el lote.
5. **Pruebas y revisión:** PRB-2 y REV-1.
6. **Operación en staging:** OPS-1 a OPS-9, con los runbooks ensayados.
7. **Puerta de producción** (`TODO.md`). La prueba de penetración externa es opcional (DEC-1).

## 3. Qué NO está en el repositorio

| Elemento | Situación | Qué hacer |
| --- | --- | --- |
| Remoto de git | Existe (`origin`, en GitHub) | `git push` solo cuando una persona lo pide, sin `--force` y a la misma rama (`CLAUDE.md`). Copia portátil: `git bundle create compass.bundle --all` |
| Rama `dev` | `origin/dev` tiene 2 commits que no están en `main` (a4bd724 y su unión); el cambio de a4bd724 ya se trajo el 2026-11-30, así que no queda nada por integrar | — |
| Documento original del plan en Word | Sin versionar, solo en la máquina original | La versión viva es `plan.md` |
| Agentes y reglas de IA del proyecto | Versionados en `.claude/agents/` y `.claude/rules/` | Nada: se cargan al abrir Claude Code en la raíz |
| Clave local de pruebas del servicio de claves | Se crea sola al arrancar y está excluida del repositorio | Nada: el entorno local es efímero |
| Secretos, contraseñas reales, datos de producción | **No existen.** Las únicas contraseñas son de prueba | Nada que migrar |

## 4. Cómo retomar en una máquina nueva

1. **Obtener el código** desde `origin` o con `git clone compass.bundle compass`.
2. **Instalar requisitos:** Node.js 24 o superior, pnpm 10, Podman o Docker (las pruebas de integración levantan PostgreSQL real) y Google Chrome (las pruebas de navegador lo usan).
3. **Con Podman,** activar el socket de usuario y exportar las dos variables del `README.md`; sin ellas las pruebas de integración no encuentran el motor de contenedores.
4. **Instalar dependencias:** `pnpm install`. Hay una espera de 7 días tras cada publicación: una versión muy reciente no se instala (es intencional).
5. **Comprobar, en este orden:** `pnpm format:check`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm e2e:full` (en una máquina nueva conviene la suite completa). Una falla en una máquina limpia que no esté en `TODO.md` es un defecto del traspaso: anótala ahí.
6. **Probar a mano:** `pnpm stack` compila, levanta PostgreSQL efímero, crea una organización con su Raíz y sirve la aplicación en `http://localhost:3100` (las passkeys exigen un dominio, no una IP). Imprime el correo y la contraseña de la Raíz y el buzón de pruebas (puerto 3101). La primera vez hay que cambiar la contraseña en `/password/change` y registrar el 2FA. Esta pila no genera códigos de emergencia.
7. **Leer, en este orden:** `docs/business/README.md`, este documento, `TODO.md`, `docs/architecture.md` y las guías `docs/backend.md`, `docs/frontend.md` y `docs/database.md`. El plan completo está en `plan.md`.

### Cómo se organiza el repositorio

| Carpeta | Contenido |
| --- | --- |
| `apps/api` | Backend por módulos: identidad, acceso, directorio, auditoría, criptografía, organización, notificación, aprovisionamiento, idempotencia, bóveda, outbox, mantenimiento, códigos entrantes, integraciones y federación (OIDC). Los comandos de operación son los `src/main.*.ts` |
| `apps/web` | Aplicación web |
| `packages/ui`, `packages/i18n`, `packages/contracts`, `packages/config` | Componentes y tokens, textos en español e inglés, contratos compartidos, configuración común |
| `db` | Migraciones numeradas, ejecutor y pruebas del esquema |
| `e2e` | Pruebas en navegador real (`pnpm e2e` normal, `pnpm e2e:full` completa) y la pila local completa |
| `docs` | Negocio, guías de ingeniería, ADR, amenazas y runbooks |
| `odd/tasks` | Seguimiento de cada trabajo grande |

## 5. Decisiones vigentes

Solo la decisión y dónde está su detalle; lo abierto está en `TODO.md` como `DEC-*`.

| Tema | Decisión | Detalle |
| --- | --- | --- |
| Nube y escala | Dokploy en Linode, PostgreSQL dedicado, AWS KMS; menos de 20 clientes el primer año | [ADR 0020](adr/0020-reference-cloud-aws.md), [`deployment.md`](deployment.md) |
| Respaldos | `pg_dump` cada hora a Wasabi; RPO 1 h, RTO 4 h | OPS-3 |
| Instancias | Una sola instancia de la API; Redis descartado y se reabre solo si se escala | [ADR 0039](adr/0039-single-instance-until-redis.md), [runbook](runbooks/single-instance-operation.md) |
| PostgreSQL | Versión 18 | — |
| Correo saliente | SMTP del dominio propio, configurable por organización en `/alerts`; las variables `MAIL_TRANSPORT`, `SMTP_*` y `MAIL_FROM` quedan de respaldo; producción exige `MAIL_TRANSPORT=smtp` | [ADR 0047](adr/0047-user-configured-integrations.md), [runbook](runbooks/configure-mail.md) |
| Ancla de auditoría | Publicación diaria en un bucket aparte de Wasabi con bloqueo de borrado; alerta a la Raíz si una organización queda sin ancla | [ADR 0042](adr/0042-audit-chain-external-anchoring.md) |
| Retención | Auditoría: particionado mensual y archivo de al menos 2 años. Versiones de contraseña reemplazadas: 30 días. El correo entrante no se guarda (solo, cifrado y de forma transitoria, lo que una persona pidió ver) | [ADR 0024](adr/0024-audit-retention-vs-revoke-delete.md), [ADR 0038](adr/0038-purge-expired-ephemeral-rows.md) |
| Códigos de emergencia de la Raíz | Dos custodios distintos del equipo de desarrollo, registrados como alias Compa1 (grupo A) y Compa2 (grupo B). Ningún Administrador puede restablecer la Raíz; solo reciben la alerta | [ADR 0027](adr/0027-emergency-codes-root-reset-model.md), [ADR 0037](adr/0037-root-recovery-dual-custody.md) |
| Transferencia de la Raíz | Espera de 72 h desde la aceptación; la propuesta caduca a los 7 días; al completarse se anulan los códigos de emergencia y se reemiten con los custodios | [ADR 0048](adr/0048-root-transfer-and-emergency-code-reissue.md) |
| Bajas | Rotación en 72 h con prioridad alta para lo que la persona reveló; reasignación dentro de la rama, luego al Administrador más cercano con permisos, si no, sin responsable y con aviso; el suspendido conserva sus comparticiones | [`odd/tasks/offboarding.md`](../odd/tasks/offboarding.md) |
| Passkeys | Opcionales para todos, como alternativa al TOTP; exigirlas se pospone para después de producción | [ADR 0028](adr/0028-passkeys-optional-enforcement-later.md) |
| Reautenticación | TOTP o passkey; nunca el código de recuperación | [ADR 0033](adr/0033-reauthentication-totp-and-passkey.md) |
| Revelar una contraseña | Sin motivo escrito: basta la reautenticación y la auditoría. Límite de 30 por hora por persona, con aviso a la Raíz. El motivo sigue al exportar el secreto 2FA | [ADR 0031](adr/0031-reveal-rate-limit-per-user.md) |
| Permisos por defecto | El Operador no tiene `credential.reveal_password`; los roles de sistema se sincronizan solos en cada arranque | `system-roles.ts`, `docker/start.sh` |
| Invitaciones y directorio | Quien invita puede definir el responsable dentro de su subárbol. El directorio muestra nombre, correo y rango de las personas activas. Un rol archivado deja de otorgar permisos | `docs/business/actors-and-hierarchy.md` |
| Índice ciego | Derivado de la clave de datos de la organización; se recalcula al recifrar | [ADR 0032](adr/0032-blind-index-derived-from-dek.md) |
| 2FA, primera entrega | Clave manual, imagen, captura de pestaña e importación de Google Authenticator; la entrega por celular pasa a v1.1. Lector de QR: `jsqr` 1.4.0 (sin mantenimiento desde 2021, riesgo aceptado) | [ADR 0017](adr/0017-five-totp-enrollment-methods.md) |
| Códigos entrantes | Lectura por IMAP del servidor de correo propio, sin subdominio ni verificación DKIM en el worker. Un mensaje del buzón se borra solo a petición de quien dio de alta la fuente o de un Administrador | [ADR 0045](adr/0045-inbound-codes-mail-and-sms.md) |
| SSO | `oidc-provider` con una sola sesión de Compass como raíz; apagado por defecto | [ADR 0050](adr/0050-sso-libraries-evidence-and-saml-conditions.md) a [0052](adr/0052-oidc-provider-storage-clients-and-signing-keys.md) |
| Cambio de roles | No cierra sesiones: el servidor recalcula los permisos en cada petición y la pantalla se actualiza sola al recibir un 403 por permiso (decisión de la persona dueña, 2026-11-30). Suspender, desactivar y cambiar el rango sí cierran sesiones | `odd/tasks/phase-1a-closure.md` L7, `docs/business/authentication.md` AU-9 |
| Prueba de penetración | Opcional y ya no es condición de la puerta (2026-12-04); si se hace, su alcance incluye los códigos entrantes | DEC-1 |
| Acceso temporal | Nadie aprueba su propia solicitud; al crearla se avisa a quienes tienen MANAGE sobre la cuenta por el canal de avisos existente (2026-12-04) | `odd/tasks/temporary-access.md`, `docs/business/governance.md` §4 |
| Retiro de particiones de auditoría (COD-9, etapa 2) | Fuera de la puerta de producción: hasta mediados de 2027 no hay partición retirable (2026-12-04) | `TODO.md` COD-9 |
| Sistema interno | Es un sistema propio y a la medida, no un producto público (2026-12-04). Piso que no se relaja: cifrado, aislamiento por organización, autorización y auditoría de lo sensible. Todo control extra cita el incidente que evita. La revisión legal externa del correo entrante (DEC-10) se descartó | `CLAUDE.md` «Alcance: sistema interno» |
| Simplicidad | La seguridad no suma pasos visibles al usar el sistema; simple primero, supuesto en vez de decisión, versión 1 mínima (2026-12-01) | `CLAUDE.md` «Simplicidad» |
| Generador de TOTP | Opción B construida (2026-12-01): proceso aparte, en un segundo contenedor, que descifra él mismo con su rol de solo lectura; canal por socket local con permisos; falla cerrada; registrar, confirmar y exportar siguen en la API. Producción exige `TOTP_GENERATOR_MODE=remote` | [ADR 0053](adr/0053-totp-generator-isolation.md), [runbook](runbooks/totp-generator.md) |
| Recuperación de personas | El restablecimiento de factores por el responsable ya existe (`user.reset_factors`, 2026-12-01); el acceso de emergencia de 1 hora ya existe (`vault.emergency_access`, 2026-12-01) | COD-14, `docs/business/authentication.md` §7 |
| Contraseña inicial de la Raíz | Se regenera con un comando de terminal mientras la Raíz nunca completó su alta (`regenerate-root-password`); el enlace de un solo uso queda diferido (2026-12-01) | `docs/runbooks/regenerate-root-initial-password.md` |
| Avisos de seguridad | Solo «navegador nuevo», por cookie `__Host-device` (hecho); el resto diferido (2026-12-01) | `odd/tasks/security-notices.md` |
| Alertas críticas | Destinatarios configurables por organización y por tipo, todos a la vez (2026-12-01). Ya vigila picos de ingresos fallidos (más de 20 en 5 min) y de negaciones (más de 30 en 5 min), desfase del reloj (más de 2 s), rotaciones vencidas y cadena de auditoría rota; el canal de seguridad y los destinatarios configurables ya existen (COD-25). El fallo de `audit-partitions` no avisa a nadie: el comando sale con código 1 y escribe en stderr, y lo ve quien programa el cron; los errores del KMS quedan en el registro de la API (decisión de la persona dueña, 2026-12-04, antes COD-24) | [runbook](runbooks/operational-signals.md) |
| Auditoría de plataforma OIDC | Hecho (2026-12-04, antes DEC-16 y COD-27): la API solo crea la clave inicial con actor fijo; `signing-keys` usa el rol de operaciones y las negaciones de retiro se auditan. Cadena de hash diferida | [ADR 0052](adr/0052-oidc-provider-storage-clients-and-signing-keys.md), `docs/database.md` (0055) |
| Rotación de claves de datos | No se agrega «invalidar una versión nueva»: si algo falla se repite `reencrypt` (2026-12-04, antes COD-17) | `docs/ops-commands/rotate-dek.md` |
| CI | Condición de la puerta: una ejecución verde antes de producción (2026-12-01) | OPS-11 |
| Supuestos de lectura de auditoría y de tareas de rotación | Confirmados tal como están: la opción más estrecha, reversible sin migración (2026-12-01) | `odd/tasks/phase-1c-governance-batch.md` |
| OIDC | La base se niega a retirar la última clave de firma (migración 0049, 2026-12-01); el diálogo del secreto se cierra con Escape, como ya hacía | `docs/database.md` |

## 6. Cómo se trabaja aquí

Las reglas de trabajo (seguridad, rutas protegidas, revisión con dos jueces ciegos, dependencias, commits, autonomía y cómo preguntar) están en [`CLAUDE.md`](../CLAUDE.md) y valen para cualquier persona o agente. Las de interfaz están en `.claude/rules/web-ui.md` y en [`frontend.md`](frontend.md) §17.

## 7. Trampas conocidas del entorno

| Síntoma | Causa | Solución |
| --- | --- | --- |
| Las pruebas de integración no encuentran el motor de contenedores | Podman sin socket o variables sin exportar; Turborepo filtra el entorno | Variables del `README.md`; `turbo.json` ya las deja pasar |
| El análisis estático falla con TypeScript 7 | Aún no es compatible | No pasar de 6.0 |
| Un servidor Nest muere sin mensaje al arrancar | Por defecto aborta ante errores de inicio | Ya desactivado: falla con mensaje y código de salida |
| Las pruebas se cuelgan con muchas peticiones simultáneas | Pool agotado por transacciones anidadas | Las transacciones independientes usan un pool propio |
| Un código TOTP repetido se rechaza en las pruebas | Protección contra reutilización (intencional) | Generar códigos de pasos nuevos |
| Violación de CSP al abrir un diálogo | Hoja de estilos fija de la biblioteca de diálogos | Permitida por hash exacto; si se actualiza la biblioteca, la prueba de navegador da el hash nuevo |
| Pruebas de interfaz intermitentes | Espera de datos no terminada | Arreglar la espera; no subir reintentos |
| `pkill -f` mata la propia terminal | El patrón coincide con la línea de comandos | Usar el identificador exacto del proceso |
| Una dependencia recién publicada no se instala | Espera de 7 días (intencional) | Elegir una versión más antigua |

## 8. Deuda y riesgos conocidos

- **Una sola instancia.** El bloqueo de intentos y el límite por IP viven en memoria; escalar a varias instancias exige reabrir el ADR 0039.
- **Idempotencia.** El reintento no vuelve a comprobar permisos durante 24 horas; nunca se aplica a respuestas con secretos.
- **Passkeys.** Las opciones de ingreso devuelven los identificadores de las credenciales de quien ya verificó la contraseña.
- **Caída total.** Si se agotan los códigos de emergencia de un custodio y la Raíz no puede entrar, no hay recuperación dentro del sistema; el runbook [`total-outage.md`](runbooks/total-outage.md) es un borrador sin ensayar.
- **Negaciones de auditoría.** Si falla la escritura de una negación, hoy el error llega a la petición (ADR 0022); no hay decisión distinta.
- **Producción sin ensayar.** El adaptador de AWS KMS tiene sonda de permisos al arrancar, pero nunca se probó contra AWS real; el `Dockerfile` se probó en local con Podman, no en Dokploy; ningún runbook se ha ensayado.
- **Tamaño del frontend.** El JavaScript inicial mide unos 200,04 KB comprimido, apenas por encima de la meta de 200 KB (no se hace cumplir).
- **CI.** `.github/workflows/ci.yml` nunca se ha ejecutado y no tiene escáneres de seguridad.

## 9. Mapa de documentación

| Pregunta | Documento |
| --- | --- |
| ¿Qué hace el producto y qué reglas aplica? | `docs/business/` |
| ¿Qué fases futuras hay, en lenguaje de negocio? | `docs/business/future-phases.md` |
| ¿Qué falta? | [`TODO.md`](../TODO.md) |
| ¿Qué se pidió y se decidió en un trabajo con encargo? | [`odd/tasks/`](../odd/tasks/README.md) y el cuerpo de sus commits |
| ¿Cómo está construido? | `docs/architecture.md`, `docs/backend.md`, `docs/frontend.md`, `docs/database.md` |
| ¿Por qué se decidió así? | `docs/adr/` (0001 a 0053) |
| ¿Qué amenazas se contemplan? | `docs/threat-model.md` |
| ¿Cómo se opera y qué hacer ante un incidente? | `docs/runbooks/` (todos en borrador, sin ensayar) |
