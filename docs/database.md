# Base de datos

Diseño de la base de datos de la plataforma (PostgreSQL 18). Este documento describe lo que **ya existe** en `db/migrations` (fase 1) y cómo quedará la base al terminar las fases 2 a 7. La fuente de verdad del modelo es `plan.md` ("Modelo de dominio y de datos"); si algo contradice al plan en seguridad, manda el plan.

## 1. Visión general

- PostgreSQL es la única fuente de verdad (ADR 003). Un solo esquema de dominio (`public`) y un esquema mínimo `auth` para el acceso previo a la autenticación.
- Aislamiento por organización en tres capas (ADR 006): contexto de petición, **RLS** en la base y claves de cifrado por organización. Este documento cubre la segunda; la tercera está en el plan ("Diseño criptográfico").
- Las migraciones son SQL plano versionado (`db/migrations/NNNN_nombre.sql`), aplicadas por `db/src/migrate.ts` con el rol `iam_migrator`. Nunca se edita una migración aplicada: el ejecutor guarda el SHA-256 de cada archivo en `schema_migrations` y **rechaza** ejecutar si cambia.
- Sin extensiones: los UUIDv7 los genera una función propia de la base de datos (PostgreSQL 18 ya trae `uuidv7()` nativo, pero las migraciones ya aplicadas usan la función propia y no se editan) y los hashes usan el SHA-256 del núcleo. Menos extensiones, menos privilegios que pedir al proveedor gestionado.

### Migraciones existentes

| Archivo                             | Contenido                                                                                                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001_base_roles_functions.sql`     | Verifica los roles; crea el esquema `auth`, la función generadora de UUIDv7 y el trigger que actualiza la fecha de modificación                                                     |
| `0002_organizations_identity.sql`   | `organizations`, `users`, `user_passwords`, `webauthn_credentials`, `user_totp_factors`, `user_recovery_codes`, `sessions`, `invitations`                                           |
| `0003_crypto_infra.sql`             | `data_keys`, `outbox_events`, `idempotency_keys`                                                                                                                                    |
| `0004_directory_access.sql`         | `groups`, `group_memberships`, `roles`, `user_roles`                                                                                                                                |
| `0005_vault.sql`                    | `platforms` (con catálogo global sembrado), `accounts`, `credentials`, `credential_secrets`, `shares`, `password_fingerprints`                                                      |
| `0006_governance_audit.sql`         | `access_requests`, `rotation_tasks`, `totp_handoffs`, `audit_events` (cadena de hashes)                                                                                             |
| `0007_effective_access_view.sql`    | Vista `effective_access`                                                                                                                                                            |
| `0008_auth_functions.sql`           | Funciones `auth.*` (`SECURITY DEFINER`)                                                                                                                                             |
| `0009_totp_replay_protection.sql`   | Columna `last_used_step` en `user_totp_factors`: un código TOTP solo se acepta si su paso es mayor al último aceptado                                                               |
| `0010_emergency_codes.sql`          | Columna `kind` (`recovery` por defecto, o `emergency`) en `user_recovery_codes`, para los códigos de emergencia de la Raíz                                                          |
| `0011_webauthn_challenges.sql`      | Tabla `webauthn_challenges` (desafíos de las ceremonias de passkey) con aislamiento por fila                                                                                        |
| `0017_audit_actor_action_index.sql` | Índice `(organization_id, actor_id, action, created_at desc)` en `audit_events`, para contar los eventos de una persona en una ventana de tiempo (límite de revelaciones, ADR 0031) |
| `0019_outbox_deliveries.sql`        | Tabla `outbox_deliveries` (acuses de entrega de los manejadores del outbox, con aislamiento por fila y sin clave foránea hacia `outbox_events`; ver ADR 0035)                       |
| `0020_shares_granted_by_index.sql`   | Índice parcial `shares_org_granted_by_live` sobre `shares (organization_id, granted_by)` donde `revoked_at is null`: lista de comparticiones vivas que otorgó una persona al cambiar su rango |
| `0022_outbox_deliveries_retention.sql` | `grant delete on outbox_deliveries to iam_app` para la retención de eventos publicados (D6, ADR 0035); sin tablas ni políticas nuevas |
| `0021_credential_restore_version_permission.sql` | Permiso `credential.restore_version` (techo 3) en `permission_rank_ceiling()` (si no, el trigger de techo de rango de 0015 lo rechazaría como desconocido) y concesión a los roles de sistema vivos que ya tienen `credential.update`: levanta el aislamiento forzado de `roles` y lo restablece en la misma transacción (patrón de 0005), sube `version` en 1 por rol, no toca roles personalizados ni archivados y no escribe auditoría (la cadena de auditoría solo la agrega la aplicación) |
| `0023_inbound_permissions.sql` | Permisos `inbound.read_codes` (techo 3), `inbound.configure` (techo 2) e `inbound.reveal_reset` (techo 1) en `permission_rank_ceiling()` (se redefine con todas las líneas de 0021 más estas tres) y concesión por ancla a los roles de sistema vivos: `credential.use_totp` recibe `read_codes`, `account.archive` recibe `configure` y `platform.manage` recibe `reveal_reset` (ADR 0045, IC-2a). Levanta y restablece el aislamiento forzado de `roles` en la misma transacción, sube `version` en 1 por permiso concedido (Root y Administrador +3, Líder +2, Operador +1), no toca roles personalizados ni archivados y no escribe auditoría; sin tablas nuevas |
| `0024_inbound_codes_tables.sql` | Lectura de códigos entrantes (ADR 0045, IC-2b): `inbound_templates`, `mail_sources` (dirección única en toda la base, en minúsculas), `mail_views`, `mail_view_templates`, `inbound_items` (valor cifrado e inmutable; CHECK de falla cerrada: solo un `login_code` puede ser visible y un enlace solo existe con una plantilla `reset_link`, y el tipo del elemento viaja en la clave foránea de su plantilla) e `inbound_receipts` (historial, deduplicación por organización, fuente y huella, y cuarentena solo con metadatos; `item_id` se suelta al purgar el elemento). Todas con aislamiento forzado por organización; `iam_app` solo actualiza columnas mutables (no `address`, `channel`, `kind` ni `source_id`) y no borra fuentes, plantillas ni vistas. Amplía `shares` a `mail_source` y `mail_view` (CHECK de `resource_type` y `shares_check_refs` redefinidos) |
| `0025_inbound_resolution_and_worker_role.sql` | Códigos entrantes (ADR 0045, IC-2c): `auth.resolve_inbound_address(canal, dirección)` (excepción de aislamiento previa a la organización, molde de la 0008: dueño `iam_auth_reader`, `search_path` fijo, búsqueda exacta, una dirección archivada responde igual que una inexistente); guardia entre `mail_sources.address` y `accounts.recovery_email_alias` mediante triggers con función definer y candado consultivo por dirección (la misma dirección solo coincide si la fuente está ligada a esa cuenta; mismo error 23505 sin eco); rol `iam_inbound_worker` con permisos mínimos (lee lo necesario para extraer, inserta elementos y recibos, no lee el valor cifrado, no actualiza ni borra) |
| `0026_invitation_link_permission.sql` | Permiso `user.invite_link` (techo 2) en `permission_rank_ceiling()` (se redefine con todas las líneas de 0023 más esta) y concesión a los roles de sistema vivos que ya tienen `user.invite` (Raíz, Administrador y Líder). Levanta y restablece el aislamiento forzado de `roles` en la misma transacción, sube `version` en 1, no toca roles personalizados ni archivados y no escribe auditoría; sin tablas nuevas |
| `0027_personal_roles.sql` | Roles personales (permisos especiales de una persona): columna `roles.personal_user_id` (con comentario), clave foránea compuesta a `users (organization_id, id)`, restricción que impide que un rol personal sea de sistema, índice único parcial de un rol personal vivo por persona y reemplazo del índice único de nombres vivos para excluir los roles personales (así un rol con el nombre interno no bloquea ni revela permisos especiales). Sin tablas nuevas; el trigger de techo de rango de 0015 sigue aplicando porque la asignación usa `user_roles` |
| `0028_first_organization_setup.sql` | Alta de la primera organización desde el enlace de configuración de un solo uso (ADR 0046): `grant insert (id, name, slug) on organizations to iam_auth_reader` y la función `auth.*` `SECURITY DEFINER` que crea solo la fila de la organización y se niega (`IAM01`) si ya existe cualquier organización; sin tablas nuevas |
| `0029_inbound_mail_connections.sql` | Conexión IMAP de las fuentes de correo (ADR 0045): tablas `mail_source_connections` (host, puerto, usuario, `tls_mode`, `authserv_id`, `accepted_recipients` y la contraseña cifrada: `password_ciphertext`, `password_nonce`, `dek_version`, `secret_version`) y `mail_source_poll_state` (cursor `uid_validity`/`last_uid`, arrendamiento `claimed_until`, `consecutive_failures`, `next_attempt_at`, `last_error_code`; sin secretos), ambas con aislamiento por filas. Función `auth.list_pollable_inbound_sources()` (`SECURITY DEFINER`, dueño `iam_auth_reader`, ejecutable solo por `iam_inbound_worker`) que lista las fuentes activas con contraseña y sondeo vencido. Concesiones a `iam_inbound_worker`: `select` por columnas sobre `mail_source_connections` (incluye el texto cifrado de la contraseña), `select, insert, update` por columnas sobre `mail_source_poll_state` y `select` por columnas `(organization_id, version, wrapped_dek, kms_key_ref, status)` sobre `data_keys`, para descifrar la contraseña |
| `0030_inbound_receipt_template.sql` | Códigos entrantes (ADR 0045, IC-5a): `inbound_receipts.template_id` (solo en recepciones aceptadas, CHECK `inbound_receipts_template_only_accepted`; clave foránea compuesta con la organización a `inbound_templates`) para atribuir el historial de una vista después de que el elemento se purga a los 10 minutos. Índice parcial `(organization_id, template_id, received_at desc, id desc)` para la paginación por cursor. Sin relleno de filas previas: el sondeo aún no está desplegado, así que no hay recepciones aceptadas sin plantilla |
| `0031_alerts_permissions.sql` | Permisos `alerts.infra.manage` (techo 0) y `alerts.security.manage` (techo 1) en `permission_rank_ceiling()` (ADR 0047) y concesión a los roles de sistema vivos que corresponden; sin tablas nuevas |
| `0032_integrations.sql` | Integraciones configurables por la persona administradora (ADR 0047): tablas `integrations` (configuración no secreta) e `integration_secrets` (secreto cifrado por el módulo de criptografía, mismo patrón que la contraseña del buzón de 0029), ambas con aislamiento por filas. Solo `iam_app` las toca y ninguna permite `DELETE`: se archiva y el secreto se reemplaza |
| `0033_audit_anchors.sql` | Registro local del ancla externa de la auditoría (ADR 0042): tabla `audit_anchors`, de solo lectura e inserción para `iam_app`, con aislamiento por filas. Un trigger asigna el número de manifiesto, la cabeza anclada y los hashes, y otro rechaza cambios y borrados incluso del dueño |
| `0034_alert_settings.sql` | Preferencias de alerta de la Raíz (decisión del dueño del 2026-11-04): tabla `alert_settings`, una fila por organización con los canales de las alertas de infraestructura (correo y/o Telegram). Un `check` exige al menos un canal encendido; `iam_app` lee, inserta y actualiza, sin borrar ni cambiar la organización; aislamiento por filas. Sin fila rigen ambos canales encendidos |
| `0035_root_transfers.sql` | Transferencia de la Raíz (decisión del dueño del 2026-11-04): tabla `root_transfers` (de quién a quién, `status` `pending_acceptance` \| `waiting` \| `completed` \| `cancelled` \| `expired`, caducidad de la propuesta a los 7 días y espera de 72 horas desde la aceptación, motivo de cancelación). Un índice único parcial permite una sola transferencia abierta por organización; CHECK de personas distintas y de fechas coherentes con el estado; aislamiento forzado por organización. `iam_app` lee, inserta y actualiza solo las columnas del proceso; sin `DELETE` (cada transferencia queda como historia) |
| `0036_saved_account_views.sql` | Vistas guardadas del listado «Mis cuentas» (`odd/tasks/vault-search.md`, T5): tabla `saved_account_views` (`user_id`, `name` de 1 a 60 caracteres, `search_text` y/o `quick_filter` `review` \| `no-2fa`; CHECK de al menos un criterio). Nombre único por persona sin distinguir mayúsculas; el aislamiento por persona lo impone el SQL del almacén y la política solo filtra por organización; aislamiento forzado por organización. `iam_app` hace `select, insert, delete`, sin `UPDATE` (se borra y se vuelve a crear) |
| `0037_inbound_mail_delete.sql` | Borrado de correo a petición (ADR 0045, enmienda 2026-11-10): `inbound_receipts.mailbox_uid_validity` y `mailbox_uid` (posición del mensaje en el buzón; solo enteros, sin asunto, remitente ni cuerpo; van juntas o ambas nulas; nulas en SMS y en recibos anteriores, de los que no se puede borrar nada). Permiso `inbound.delete_mail` (techo 2) en `permission_rank_ceiling()` y concedido a los roles de sistema vivos que ya tienen `inbound.configure` |
| `0038_inbound_mail_delete_requests.sql` | Tabla `mail_delete_requests` (ver §5.7) con aislamiento forzado por organización, índice único parcial de una sola petición pendiente por recibo, permisos por columna para `iam_app` y `iam_inbound_worker`, y la función `auth.list_sources_with_pending_mail_deletes()` para que el worker descubra fuentes con peticiones pendientes |
| `0039_mail_delete_requests_expiry.sql` | Caducidad de 24 horas de las peticiones de borrado (`odd/tasks/inbound-mail-delete.md`, L9). No edita la 0038: concede `select (requested_at)` a `iam_inbound_worker` y a `iam_auth_reader`, documenta el resultado `EXPIRED` y agrega `auth.list_sources_with_stale_mail_deletes(cutoff)` (definer, dueño `iam_auth_reader`, ejecutable solo por `iam_inbound_worker`), que lista las fuentes con peticiones pendientes anteriores al corte **sin exigir fuente activa**, para que una fuente suspendida no deje la petición pendiente para siempre. El límite (24 h) vive en el código del worker y llega como parámetro |
| `0042_password_fingerprint_strength.sql` | Agrega `strength_score` (0 a 4, de zxcvbn) y `strength_scored_at` a `password_fingerprints`: el puntaje de fortaleza de la contraseña vigente se guarda junto a su huella, nunca el texto (salud de credenciales; ver §5) |
| `0047_platform_audit_events.sql` | Auditoría de plataforma para la rotación de claves de firma OIDC (ADR 0052, opción C; `odd/tasks/phase-2-oidc-sso.md`, T13): tabla `platform_audit_events` sin organización (`event_type` en `oidc_signing_key.added` o `.retired`, `subject` = kid, `details` sin material de clave, `actor` obligatorio `os:<usuario>` o `system:api-process`). Solo inserción para todos los roles, incluido el dueño de la tabla (disparadores que fallan con P0001 en UPDATE, DELETE y TRUNCATE); un superusuario sí puede deshabilitarlos (`ALTER TABLE … DISABLE TRIGGER`, que queda en el registro de la base), y la tabla no está encadenada por hash como `audit_events` (cadena de hash diferida el 2026-12-04; rol propio y auditoría de negaciones, COD-27); `iam_app` no la toca. Redefine `auth.add_oidc_signing_key` (5 argumentos) y `auth.retire_oidc_signing_key` (2 argumentos): cambian la clave y escriben la fila de auditoría en la misma sentencia, y fallan cerrado sin actor; se eliminan las firmas anteriores para que no exista ruta sin auditoría |
| `0048_audit_partition_retirement.sql` | Retiro seguro de particiones antiguas de la auditoría, ETAPA 1 (ADR 0024, COD-9): `audit_chain_checkpoints` (por organización: `seq` y `hash` del último evento retirado, con aislamiento forzado, solo agregar), `audit_partition_lifecycle` (sin organización, solo agregar, sin privilegios para `iam_app`: exportada, separada y eliminada) y las funciones `audit_record_partition_export`, `audit_detach_partition` y `audit_drop_detached_partition` (con variantes `_as_of` para ensayar el reloj), solo ejecutables por el dueño. Guardas: solo la partición más antigua, con más de 6 meses completos, con una exportación verificada cuyo contenido sigue idéntico, con un ancla que cubra el último evento de cada organización, y nunca la que tiene el último evento de alguna; eliminar exige 30 días desde separarla. Reemplaza `audit_events_chain` (continúa desde el punto de control si la organización no tiene eventos en línea) y `audit_verify_chain` (arranca desde el punto de control). Sin exportación registrada no retira nada; el exportador y el rol `iam_audit_archiver` son la etapa 2 |
| `0049_oidc_signing_key_last_guard.sql` | COD-11 (L30 de `odd/tasks/phase-2-oidc-sso.md`): `auth.retire_oidc_signing_key` bloquea las claves de firma activas y se niega (SQLSTATE `55000`) a retirar la última, así que dos retiros simultáneos ya no dejan cero. Mismo dueño, firma y privilegios que en 0047 |
| `0050_user_reset_factors_permission.sql` | COD-15 (AU-13): permiso `user.reset_factors` (techo 2) en `permission_rank_ceiling()` y concesión a los roles de sistema vivos que ya tienen `user.deactivate` (Raíz, Administrador y Líder). No agrega tablas |
| `0051_totp_generator_role.sql` | COD-4 (ADR 0053): permisos del rol `iam_totp_generator` (proceso generador de códigos TOTP): `select` solo de las columnas necesarias de `credential_secrets` y `data_keys`, y una política restrictiva que le deja ver únicamente la versión vigente del campo `totp_uri`. Sin escritura ni otras tablas. Falla si el `bootstrap` no creó el rol |
| `0052_alert_recipients.sql` | COD-25 (ADR 0047): tabla `alert_recipients`, una fila por persona y organización con su propio chat de Telegram para los avisos de seguridad (`status` `pending` \| `linked` \| `unlinked`, `chat_id` solo mientras está vinculada, huella SHA-256 y caducidad del código de un solo uso, `event_codes` subconjunto de los 5 eventos críticos). CHECK que liga chat, huella y caducidad al estado; un chat por persona y organización; aislamiento por filas; sin DELETE (la baja borra el chat y conserva la fila) |
| `0053_alert_recipients_release_chat.sql` | COD-26: disparador `users_release_alert_chat` (después de actualizar `users.status` o `users.rank`, solo si pasa a `deactivated` o a un rango mayor a 1) que deja la fila de `alert_recipients` de esa persona en `unlinked` sin chat, huella ni caducidad. Corre con los privilegios de quien actualiza (sin SECURITY DEFINER); una suspensión no borra el chat |
| `0054_platform_audit_least_privilege.sql` | PRB-6 (hallazgo de los jueces de la 0047): `iam_auth_reader` pierde `select` sobre `platform_audit_events` (y su política) y el `insert` a nivel de tabla; queda `insert` solo de `event_type`, `subject`, `details` y `actor` (`id` y `occurred_at` salen por omisión) |
| `0055_signing_keys_operator_and_denials.sql` | COD-27 (antes DEC-16 a y c; encargo de la persona dueña, 2026-12-04): `iam_app` pierde `auth.add_oidc_signing_key`, `auth.retire_oidc_signing_key` y todo `p_actor`; solo conserva `auth.add_initial_oidc_signing_key` (4 argumentos, actor fijo `system:api-process`, se niega con 55000 si ya hay una clave activa). Alta, retiro y registro de negaciones (`auth.record_oidc_signing_key_denial`) pasan a `iam_migrator`, el rol del comando `signing-keys` (`MIGRATION_DATABASE_URL`). El CHECK de `platform_audit_events.event_type` admite `oidc_signing_key.retire_denied` (motivo en `details.reason`: `last_active_key` o `not_active_or_unknown`) |
| `0045_oidc_provider.sql` | Proveedor OIDC (ADR 0050, 0051 y 0052; `odd/tasks/phase-2-oidc-sso.md`, T3): tablas `oidc_clients` (aplicaciones cliente que registra la Raíz; secreto cifrado), `oidc_payloads` (almacenamiento de `oidc-provider`, ligado a la sesión de Compass con `compass_session_id`, identificadores guardados como SHA-256) y `oidc_signing_keys` (claves de firma; una de las tres tablas sin organización (las otras son `platform_audit_events`, de 0047, y `audit_partition_lifecycle`, de 0048), solo alcanzable por funciones). Agrega `sessions_org_id_unique` en `sessions` para las claves foráneas compuestas, tres funciones de solo lectura `auth.find_oidc_*` que resuelven la organización antes del contexto y tres funciones de claves (`auth.list/add/retire_oidc_signing_key`). Aislamiento forzado por organización en las dos primeras; `oidc_clients` sin DELETE |
| `0044_smtp_mail_integration.sql` | Amplía los CHECK de `integrations.kind` (agrega `smtp_mail`) e `integration_secrets.field` (agrega `smtp_password`) y crea el índice único parcial `integrations_one_active_smtp_mail`: un servidor SMTP activo por organización. No agrega tablas |
| `0043_credential_health_permission.sql` | Permiso `credential.view_health` (techo 2) en `permission_rank_ceiling()` y concedido a los roles de sistema vivos que ya tienen `group.manage_members` (Raíz, Administrador y Líder). Autoriza los paneles de salud de credenciales por grupo y por organización; no agrega tablas |
| `0041_mail_preview_requests_per_person.sql` | Cambia el índice único parcial de `mail_preview_requests` para que incluya a quien pidió: cada persona tiene su propia petición viva por recibo y clase (ver §5.7) |
| `0040_mail_preview_requests.sql` | Vista previa transitoria del asunto o cuerpo de un correo del buzón (enmienda de S4 del ADR 0045): tabla `mail_preview_requests` (ver §5.7), con aislamiento forzado por organización, permisos por columna para `iam_app` (`select, insert, delete`), `iam_inbound_worker` (lee lo necesario, actualiza estado, resultado y contenido cifrado, y borra) y `iam_auth_reader` (solo ids y estado), y las funciones `auth.list_sources_with_pending_mail_previews(now_at)` y `auth.list_sources_with_expired_mail_previews(now_at)` |

### Cómo se ejecuta

El CLI de `db/src/cli.ts` ofrece tres operaciones, todas con la dirección de la base de datos en la variable de entorno `DATABASE_URL`:

| Operación                    | Quién la ejecuta                          | Cuándo                                       |
| ---------------------------- | ----------------------------------------- | -------------------------------------------- |
| Preparar roles (`bootstrap`) | Una conexión de administrador del clúster | Una sola vez por clúster                     |
| Preparar usuarios (`setup`): `bootstrap` más `LOGIN` y contraseña desde `IAM_*_PASSWORD` | Una conexión de administrador del clúster | Una vez por clúster y al rotar una contraseña |
| Migrar (`migrate`)           | El rol de migraciones                     | En cada despliegue, antes de arrancar la API |

El ejecutor aplica cada archivo en su propia transacción junto con su registro en la tabla de control de migraciones, serializa ejecuciones concurrentes con un bloqueo consultivo y rechaza tres situaciones: huella (SHA-256) distinta de un archivo ya aplicado, archivo aplicado que desapareció y archivo nuevo numerado antes del último aplicado. Patrón _expandir y contraer_: se agrega, se despliega código compatible, y se retira lo viejo en otra migración.

Los **respaldos de datos** dentro de una migración deben recordar que el aislamiento forzado por organización aplica también al dueño de las tablas. Hay dos caminos: recorrer una organización a la vez fijando su contexto solo para esa transacción, o desactivar el aislamiento forzado de la tabla y restablecerlo **dentro de la misma transacción** (así siembra la migración 0005 el catálogo global).

## 2. Convenciones

| Convención               | Detalle                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identificadores          | `id` es la clave primaria, un UUIDv7 generado por defecto: ordenable por tiempo, buena localidad en índices, no expone conteos                                                                                                                                            |
| Tenant                   | `organization_id uuid not null references organizations(id)` en toda tabla de dominio (salvo `organizations` y las filas globales de `platforms`)                                                                                                                         |
| Tiempo                   | `timestamptz` siempre (UTC). `created_at` y `updated_at`; un trigger mantiene `updated_at` en las tablas editables                                                                                                                                                        |
| Bajas lógicas            | `status` o `archived_at` / `revoked_at`. Nada del dominio se borra físicamente (ver excepciones abajo)                                                                                                                                                                    |
| Concurrencia optimista   | `version integer not null default 1` en agregados editables. Lo incrementa el repositorio al guardar, solo si la versión sigue siendo la esperada (la misma que el cliente envía en la cabecera de condición de la petición), y no un trigger, para no doblar incrementos |
| Nombres                  | Inglés, `snake_case`                                                                                                                                                                                                                                                      |
| Integridad entre tenants | Claves foráneas **compuestas** `(organization_id, x_id) -> tabla(organization_id, id)`. Las comprobaciones de FK ignoran RLS, así que esta es la única defensa contra referencias entre organizaciones                                                                    |
| Índices                  | Todo índice compuesto empieza por `organization_id`. Una prueba de CI lo verifica para toda tabla descubierta dinámicamente                                                                                                                                               |
| Secretos                 | Cifrados con AES-256-GCM: `ciphertext` (incluye el tag de 16 bytes), `nonce` de 12 bytes, `dek_version`. Tokens y claves de un solo uso: solo su SHA-256 (`bytea`, 32 bytes)                                                                                              |
| Estados                  | Texto con una restricción que lista los valores permitidos. Se prefiere a `enum` porque agregar un valor es una migración trivial y reversible                                                                                                                            |

**Excepciones a "nada se borra"** (el rol de la aplicación tiene `DELETE` solo ahí):

- Datos efímeros con TTL: `sessions`, `invitations`, `totp_handoffs`, `idempotency_keys`, `webauthn_challenges`, `outbox_events` (publicados).
- Filas de relación cuya historia vive en la auditoría: `group_memberships`, `user_roles`.
- Versiones antiguas de secretos (`credential_secrets` con `is_current = false`), que un job destruye a los 30 días. Una política RLS de `DELETE` impide borrar la versión vigente. Hoy `purge-expired` ya destruye así las del campo `totp_uri` (H1b) y las de `password` (30 días, constante `REPLACED_PASSWORD_SECRET_RETENTION_DAYS`), ambas según el [ADR 0038](adr/0038-purge-expired-ephemeral-rows.md): la fecha de reemplazo es la de creación de la versión posterior, porque la tabla no guarda otra. El usuario, los códigos de recuperación y las notas siguen sin purga (C9, retención pendiente de decisión del dueño).

`users`, `groups`, `roles`, `accounts`, `credentials`, `shares`, `audit_events` y `data_keys` no admiten `DELETE` para `iam_app`.

## 3. Roles de base de datos

Los roles son del clúster, no de la base, por eso **no** los crea una migración (el migrador no tiene `CREATEROLE`): los provisiona una vez `bootstrapRoles()` (`db/src/bootstrap.ts`) con una conexión de administrador, y `0001` solo verifica que existan. Se crean `NOLOGIN`; `setup` (`db/src/setup.ts`, `pnpm db:setup`) los crea y además da `LOGIN` y contraseña a `iam_migrator` e `iam_app` (y a `iam_inbound_worker` o `iam_totp_generator` si se da su variable), con valores del gestor de secretos; ninguna credencial vive en el repositorio.

| Rol               | Es                                            | Puede                                                                                 | No puede                                                                                                                                           |
| ----------------- | --------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iam_migrator`    | Dueño de todas las tablas, vistas y funciones | DDL, sembrar el catálogo global                                                       | Reescribir `audit_events` (se revocó `UPDATE`/`DELETE`/`TRUNCATE` incluso al dueño). Con `FORCE RLS` tampoco lee datos de tenants sin `app.org_id` |
| `iam_app`         | Rol de la API y los workers                   | `SELECT/INSERT/UPDATE` (y `DELETE` en las excepciones) con RLS; `EXECUTE` en `auth.*` | `BYPASSRLS`, ser dueño, DDL, `UPDATE/DELETE` en `audit_events`, modificar el catálogo global, reescribir `ciphertext` o `wrapped_dek`              |
| `iam_auth_reader` | Dueño de las funciones `auth.*`               | `SELECT` por columnas, solo a través de esas funciones                                | Login, `BYPASSRLS`, leer otras columnas                                                                                                            |
| `iam_inbound_worker` | Proceso que recibe y procesa códigos entrantes (ADR 0045) | `SELECT` por columnas de fuentes, plantillas y vistas; `INSERT` de elementos y recibos; `SELECT` por columnas de la conexión IMAP de cada fuente (con la contraseña cifrada), del estado de sondeo (también lo escribe) y de `data_keys` (versión, DEK envuelta, referencia KMS y estado); `EXECUTE` de `auth.resolve_inbound_address` y `auth.list_pollable_inbound_sources` (0025, 0029) y de las funciones de descubrimiento de borrados y vistas previas (0038 a 0040); `UPDATE` por columnas de estado y resultado en `mail_delete_requests` (0038) y en `mail_preview_requests` (0040, también el contenido cifrado), y `DELETE` solo de vistas previas (purga) | `BYPASSRLS`, ser dueño, leer el valor cifrado de los códigos, `UPDATE`/`DELETE` de cualquier otra tabla, tocar cuentas, usuarios, comparticiones o auditoría. Puede fijar `app.org_id` como cualquier sesión de la aplicación; que el valor vaya cifrado es disciplina del código |

Además: `revoke create on schema public from public` y `revoke temporary on database ... from public`. Los grants son por tabla y explícitos; los `UPDATE` de `credential_secrets` y `data_keys` son **por columna** (`is_current` y `status`), de modo que el texto cifrado y el material de claves son inmutables para la aplicación.

Una prueba (`db/tests/migrations.test.ts`) verifica que `iam_app` no sea superusuario ni tenga `BYPASSRLS`, y que `iam_migrator` sea el único dueño de las tablas.

## 4. Diagramas entidad-relación

En todas las relaciones de dominio la clave foránea es compuesta `(organization_id, ...)`; los diagramas la abrevian a la columna de negocio. Se omiten `created_at`, `updated_at` y `version`.

### 4.1 Identidad

```mermaid
erDiagram
  organizations ||--o{ users : "organization_id"
  users ||--o| user_passwords : "user_id"
  users ||--o{ webauthn_credentials : "user_id"
  users ||--o| user_totp_factors : "user_id (vivo)"
  users ||--o{ user_recovery_codes : "user_id"
  users ||--o{ webauthn_challenges : "user_id"
  users ||--o{ sessions : "user_id"
  users ||--o{ invitations : "invited_by / managed_by"
  users |o--o{ users : "managed_by / created_by"

  organizations {
    uuid id PK
    text name
    text slug UK
    text status
    jsonb settings
    text default_locale
  }
  users {
    uuid id PK
    uuid organization_id FK
    text email UK
    text display_name
    smallint rank "0..3"
    text status
    uuid managed_by FK
    uuid created_by FK
    text locale
    text timezone
    timestamptz last_login_at
  }
  user_passwords {
    uuid id PK
    uuid user_id FK
    text argon2_hash
    timestamptz changed_at
    boolean must_change
  }
  webauthn_credentials {
    uuid id PK
    uuid user_id FK
    bytea credential_id UK
    bytea public_key
    bigint sign_count
    text_array transports
    text name
    timestamptz last_used_at
    timestamptz revoked_at
  }
  user_totp_factors {
    uuid id PK
    uuid user_id FK
    bytea secret_ciphertext
    bytea nonce
    int dek_version
    timestamptz verified_at
    timestamptz revoked_at
  }
  user_recovery_codes {
    uuid id PK
    uuid user_id FK
    bytea code_hash
    timestamptz used_at
    text kind
  }
  webauthn_challenges {
    uuid id PK
    uuid user_id FK
    uuid session_id
    text purpose
    text challenge
    timestamptz expires_at
    timestamptz used_at
  }
  sessions {
    uuid id PK
    uuid user_id FK
    bytea token_hash UK
    inet ip
    text user_agent
    timestamptz mfa_at
    timestamptz reauth_at
    timestamptz last_seen_at
    timestamptz expires_at
    timestamptz revoked_at
  }
  invitations {
    uuid id PK
    text email
    smallint rank "1..3"
    uuid invited_by FK
    uuid managed_by FK
    uuid_array role_ids
    bytea token_hash UK
    timestamptz expires_at
    timestamptz accepted_at
    timestamptz revoked_at
  }
```

### 4.2 Directorio y acceso

```mermaid
erDiagram
  users ||--o{ group_memberships : "user_id"
  groups ||--o{ group_memberships : "group_id"
  users ||--o{ groups : "created_by"
  users ||--o{ user_roles : "user_id"
  roles ||--o{ user_roles : "role_id"
  users |o--o{ roles : "created_by"

  groups {
    uuid id PK
    uuid organization_id FK
    text name
    text description
    uuid created_by FK
    timestamptz archived_at
  }
  group_memberships {
    uuid id PK
    uuid group_id FK
    uuid user_id FK
    text role "manager | member"
    uuid added_by FK
  }
  roles {
    uuid id PK
    uuid organization_id FK
    text name
    boolean is_system
    text_array permissions
    uuid created_by FK
    timestamptz archived_at
  }
  user_roles {
    uuid id PK
    uuid user_id FK
    uuid role_id FK
    uuid granted_by FK
  }
```

### 4.3 Bóveda

```mermaid
erDiagram
  platforms ||--o{ accounts : "platform_id"
  groups |o--o{ accounts : "owner_group_id"
  accounts ||--o{ credentials : "account_id"
  credentials ||--o{ credential_secrets : "credential_id"
  credentials ||--o| password_fingerprints : "credential_id"
  data_keys ||--o{ credential_secrets : "dek_version"
  accounts ||--o{ shares : "resource_id (account)"
  users ||--o{ shares : "grantee_id (user)"
  groups ||--o{ shares : "grantee_id (group)"

  platforms {
    uuid id PK
    uuid organization_id FK "NULL = catalogo global"
    text name
    text slug
    text login_url
    text icon
    boolean supports_totp
    jsonb login_strategy
    jsonb mail_rules
    jsonb password_policy
    timestamptz archived_at
  }
  accounts {
    uuid id PK
    uuid organization_id FK
    uuid platform_id FK
    text display_name
    text handle
    text recovery_email_alias UK
    uuid owner_group_id FK
    text_array tags
    text status
    uuid created_by FK
  }
  credentials {
    uuid id PK
    uuid account_id FK
    text label
    text kind
    timestamptz last_rotated_at
    jsonb health
    uuid created_by FK
  }
  credential_secrets {
    uuid id PK
    uuid credential_id FK
    text field
    int version
    bytea ciphertext
    bytea nonce
    int dek_version FK
    boolean is_current
    bytea blind_index
    uuid created_by FK
  }
  password_fingerprints {
    uuid id PK
    uuid credential_id FK
    bytea hmac
  }
  shares {
    uuid id PK
    text resource_type
    uuid resource_id
    text grantee_type
    uuid grantee_id
    text level "USE|VIEW|EDIT|MANAGE"
    timestamptz expires_at
    uuid granted_by FK
    text reason
    timestamptz revoked_at
    uuid revoked_by FK
  }
```

### 4.4 Gobernanza y auditoría

```mermaid
erDiagram
  users ||--o{ access_requests : "requester_id / decided_by"
  accounts ||--o{ access_requests : "account_id"
  shares |o--o| access_requests : "share_id"
  credentials ||--o{ rotation_tasks : "credential_id"
  users ||--o{ rotation_tasks : "assigned_to / triggered_by_user"
  users |o--o{ audit_events : "actor_id"
  users ||--o{ totp_handoffs : "user_id"
  credentials ||--o{ totp_handoffs : "credential_id"

  access_requests {
    uuid id PK
    uuid requester_id FK
    uuid account_id FK
    text level
    text reason
    interval duration
    text status
    uuid decided_by FK
    timestamptz decided_at
    uuid share_id FK
  }
  rotation_tasks {
    uuid id PK
    uuid credential_id FK
    text trigger
    uuid triggered_by_user FK
    uuid assigned_to FK
    text priority
    text status
    timestamptz due_at
    timestamptz completed_at
  }
  audit_events {
    uuid id PK
    uuid organization_id FK
    bigint seq "UK por organizacion"
    uuid actor_id FK
    text action
    text target_type
    uuid target_id
    text outcome
    text reason_code
    inet ip
    text request_id
    jsonb metadata
    bytea prev_hash
    bytea hash
  }
  totp_handoffs {
    uuid id PK
    uuid user_id FK
    uuid credential_id FK
    bytea token_hash UK
    text status
    timestamptz expires_at
    bytea payload_ciphertext
    bytea payload_nonce
    int payload_dek_version
  }
```

### 4.5 Criptografía e infraestructura

```mermaid
erDiagram
  organizations ||--o{ data_keys : "organization_id"
  organizations ||--o{ outbox_events : "organization_id"
  organizations ||--o{ idempotency_keys : "organization_id"

  data_keys {
    uuid id PK
    uuid organization_id FK
    int version "UK con organization_id"
    bytea wrapped_dek
    text kms_key_ref
    text status "active | retired"
  }
  outbox_events {
    uuid id PK
    uuid organization_id FK
    text aggregate
    text type
    jsonb payload
    timestamptz published_at
    int attempts
    timestamptz next_attempt_at
  }
  idempotency_keys {
    uuid id PK
    uuid organization_id FK
    text key
    uuid actor_id
    bytea request_hash
    jsonb response
    smallint status_code
    timestamptz expires_at
  }
```

### 4.6 Códigos entrantes

```mermaid
erDiagram
  accounts |o--o{ mail_sources : "account_id"
  mail_sources ||--o| mail_source_connections : "source_id"
  mail_sources ||--o| mail_source_poll_state : "source_id"
  mail_sources ||--o{ mail_views : "source_id"
  mail_views ||--o{ mail_view_templates : "view_id"
  inbound_templates ||--o{ mail_view_templates : "template_id"
  mail_sources ||--o{ inbound_items : "source_id"
  inbound_templates ||--o{ inbound_items : "template_id"
  mail_sources ||--o{ inbound_receipts : "source_id"
  inbound_items |o--o{ inbound_receipts : "item_id"
  inbound_templates |o--o{ inbound_receipts : "template_id"
  data_keys ||--o{ inbound_items : "dek_version"
  data_keys |o--o{ mail_source_connections : "dek_version"
  mail_sources ||--o{ shares : "resource_id (mail_source)"
  mail_views ||--o{ shares : "resource_id (mail_view)"
```

## 5. Catálogo de tablas (fase 1)

Notación: **PK** clave primaria (`id`), **UK** único, **FK(c)** clave foránea compuesta con `organization_id`. Todas las tablas (salvo `organizations`) tienen además `organization_id uuid not null`, `id uuid` (UUIDv7) y `created_at timestamptz not null default now()`; las editables, `updated_at` y, donde se indica, `version`. Las columnas `created_at`/`updated_at`/`version` no se repiten abajo.

Las columnas del plan ("Tablas de la fase 1") están todas. Las columnas **adicionales** que el propio plan exige en otros apartados se marcan con `+`.

### 5.1 Organización e identidad

**`organizations`** (sin `organization_id`; la fila es el tenant). `version`.

| Columna        | Tipo  | Restricciones                                 |
| -------------- | ----- | --------------------------------------------- |
| name           | text  | not null, 1 a 200 caracteres                  |
| slug           | text  | not null, **UK**, `^[a-z0-9][a-z0-9-]{1,62}$` |
| status         | text  | `active` \| `suspended`, default `active`     |
| settings       | jsonb | not null, objeto, default `{}`                |
| default_locale | text  | `es-MX` \| `en-US`, default `es-MX`           |

**`users`** `version`. Índices: `users_one_active_root` (único parcial: `(organization_id) where rank = 0 and status <> 'deactivated'`), `(organization_id, status)`, `(organization_id, managed_by)`, `(organization_id, rank)`, `unique (organization_id, id)`.

| Columna           | Tipo        | Restricciones                                                                                                        |
| ----------------- | ----------- | -------------------------------------------------------------------------------------------------------------------- |
| email             | text        | not null, **UK global** (el correo de login es único globalmente), `email = lower(email)`                            |
| display_name      | text        | not null                                                                                                             |
| rank              | smallint    | not null, `CHECK rank between 0 and 3`                                                                               |
| status            | text        | `invited` \| `active` \| `suspended` \| `deactivated`, default `invited`                                             |
| managed_by        | uuid        | FK(c) a `users`; una restricción exige que solo la Raíz (rango 0) carezca de responsable; nunca es el propio usuario |
| created_by        | uuid        | FK(c) a `users`, nullable (la Raíz del bootstrap); inmutable por regla de dominio                                    |
| locale / timezone | text        | `es-MX`\|`en-US` / default `UTC`                                                                                     |
| last_login_at     | timestamptz | nullable                                                                                                             |

Los ciclos en la cadena `managed_by` y el cambio de rango no se validan en SQL: son reglas de dominio (`puedeGestionar`) con pruebas de matriz.

**`user_passwords`**: `user_id` FK(c) **UK**(org, user), `argon2_hash text` (`like '$argon2id$%'`), `changed_at`, `must_change boolean default false`.

**`webauthn_credentials`**: `user_id` FK(c), `credential_id bytea` **UK**, `public_key bytea`, `sign_count bigint >= 0`, `transports text[]`, `name`, `last_used_at`, `revoked_at +` (retirar una passkey no la borra). Índice `(organization_id, user_id)`.

**`user_totp_factors`** (MFA del propio sistema): `user_id` FK(c), `secret_ciphertext bytea`, `nonce bytea(12) +`, `dek_version int +` (necesarios para abrir el texto cifrado), `verified_at`, `revoked_at +`. Único parcial `(organization_id, user_id) where revoked_at is null`: un solo factor vivo.

**`user_recovery_codes`**: `user_id` FK(c), `code_hash bytea(32)`, `used_at`, `kind text not null default 'recovery'` (`recovery` \| `emergency`, migración 0010), `custody_group text` (`A` \| `B` o nulo, migración 0013; solo los códigos de `emergency` pueden tenerlo y reparte los ocho entre los dos custodios para el control dual de la [recuperación de la Raíz](adr/0037-root-recovery-dual-custody.md); los códigos anteriores a la migración quedan con valor nulo y no sirven para ese control). **UK** `(organization_id, user_id, code_hash)`. Los códigos de emergencia (8, solo de la Raíz, emitidos al crear la organización) usan el mismo hash y el mismo uso único; al registrar un segundo factor nuevo solo se reemiten los de `recovery`, y los de `emergency` sin usar siguen vigentes.

**`webauthn_challenges`** (efímera, migración 0011): `user_id` (FK compuesta con `organization_id` a `users`), `session_id`, `purpose` (`registration` \| `authentication`), `challenge text` (16 a 512 caracteres), `expires_at`, `used_at`. Un desafío es aleatorio, de un solo uso, de 5 minutos y ligado a la persona, al propósito y a la sesión que lo pidió: el emitido para una ceremonia no valida otra, otra sesión de la misma persona no puede gastarlo y solo hay uno vigente por sesión y propósito ([ADR 0030](adr/0030-session-bound-webauthn-challenges.md)). Índice parcial `(organization_id, user_id, session_id, purpose, created_at) where used_at is null`. _Limitación conocida: los desafíos vencidos aún no se purgan._ `ENABLE + FORCE RLS` con la política de aislamiento por organización en la misma migración.

**`sessions`** (efímera): `user_id` FK(c), `token_hash bytea(32)` **UK**, `ip inet`, `user_agent`, `mfa_at`, `reauth_at`, `last_seen_at +` (caducidad por inactividad de 30 min), `expires_at not null`, `revoked_at`. Índices `(organization_id, user_id) where revoked_at is null`, `(organization_id, expires_at)`.

**`invitations`** (efímera): `email` (minúsculas), `rank` `CHECK between 1 and 3` (nadie se invita como Raíz), `invited_by` FK(c), `managed_by +` FK(c) (el responsable elegido al invitar), `role_ids uuid[] +` (no se puede forzar con FK; el dominio la revalida al aceptar), `token_hash bytea(32)` **UK**, `expires_at`, `accepted_at`, `revoked_at +` (reenviar invalida la anterior). Único parcial `(organization_id, email) where accepted_at is null and revoked_at is null`.

### 5.2 Directorio y acceso

**`groups`** `version`: `name`, `description`, `created_by` FK(c), `archived_at`. Único parcial `(organization_id, lower(name)) where archived_at is null`; `unique (organization_id, id)`.

**`group_memberships`**: `group_id` FK(c), `user_id` FK(c), `role` `manager` \| `member`, `added_by` FK(c). **UK** `(organization_id, group_id, user_id)`; índice `(organization_id, user_id)`. Que un gestor tenga rango 0 a 2 es regla de dominio.

**`roles`** `version`: `name`, `is_system boolean`, `permissions text[]`, `created_by` FK(c) (nulo solo en las plantillas del sistema, por restricción), `archived_at +`. Único parcial `(organization_id, lower(name)) where archived_at is null`; `unique (organization_id, id)`. Los permisos viven en código; aquí solo sus nombres.

**`user_roles`**: `user_id`, `role_id`, `granted_by` (todas FK(c)). **UK** `(organization_id, user_id, role_id)`; índice `(organization_id, role_id)`.

### 5.3 Bóveda

**`platforms`** `version`. `organization_id` **nullable**: nulo = catálogo global.

| Columna         | Tipo        | Restricciones                                                                          |
| --------------- | ----------- | -------------------------------------------------------------------------------------- |
| name, slug      | text        | slug `^[a-z0-9][a-z0-9-]{0,62}$`                                                       |
| login_url       | text        | nulo (plataforma "Personalizada") o `https://...`                                      |
| icon            | text        |                                                                                        |
| supports_totp   | boolean     | default true                                                                           |
| login_strategy  | jsonb       | objeto, default `{}` (fase 1: vacío)                                                   |
| mail_rules      | jsonb       | objeto, default `{}` (fase 1: vacío)                                                   |
| password_policy | jsonb +     | objeto; límites de longitud/símbolos por plataforma (plan, "Generador de contraseñas") |
| archived_at     | timestamptz |                                                                                        |

Índices: único parcial `(slug) where organization_id is null` y `(organization_id, slug) where organization_id is not null`. La migración `0005` siembra 11 filas globales: Instagram, Facebook, TikTok, YouTube / Google, X, LinkedIn, Pinterest, Threads, Gmail, Outlook y Personalizada.

**`accounts`** `version`: `platform_id` FK simple a `platforms(id)` (puede ser global; un trigger `accounts_check_platform_visible` comprueba como invocador, es decir con RLS, que la plataforma sea visible), `display_name`, `handle` (en claro, se busca y muestra), `recovery_email_alias text` **UK global** (en la fase 4 el alias identifica por sí solo la cuenta y la organización), `owner_group_id` FK(c), `tags text[]`, `status` `active` \| `archived` (consistente con `archived_at`), `created_by + ` FK(c). Índices `(organization_id, platform_id)`, `(organization_id, owner_group_id)`, `(organization_id, lower(handle))`, GIN en `tags`, `unique (organization_id, id)`, y (migración 0016) `(organization_id, lower(display_name), id)` parcial sobre las cuentas activas, que sirve el orden de los listados por cursor.

**`credentials`** `version`: `account_id` FK(c), `label`, `kind` `password` \| `password_totp` \| `totp_only`, `last_rotated_at`, `health jsonb` (puntaje, nunca el secreto), `created_by +` FK(c), `archived_at +`. Índice `(organization_id, account_id)`.

**`credential_secrets`**: `credential_id` FK(c), `field` `username` \| `password` \| `totp_uri` \| `recovery_codes` \| `secret_notes`, `version int > 0`, `ciphertext bytea` (con tag GCM), `nonce bytea(12)`, `dek_version` FK(c) a `data_keys(organization_id, version)`, `is_current boolean`, `blind_index bytea(32) +` (HMAC por organización para búsqueda exacta de usuario), `created_by` FK(c). **UK** `(organization_id, credential_id, field, version)`; único parcial `(organization_id, credential_id, field) where is_current` (una versión vigente por campo); índice `(organization_id, field, blind_index)`. `iam_app` solo puede actualizar `is_current` y borrar versiones no vigentes.

**`credential_totp`** (migración 0018): una fila por credencial con el estado del segundo factor vigente: `secret_version`, `status` `pending` \| `verified` \| `retired`, parámetros públicos (`algorithm`, `digits`, `period_seconds`), `registered_by` FK(c), `registered_at`, `verified_at`, `retired_at`, `exposed_at` y `pending_notice_at` (cuándo se encoló el aviso de "pendiente por más de 24 h"; nulo hasta entonces, y un re-registro lo limpia). El secreto NO está aquí: es el campo cifrado `totp_uri` de `credential_secrets`. **UK** `(organization_id, credential_id)`. Índice parcial `(organization_id, registered_at) where status = 'pending'`, que usa el barrido del aviso de 24 h (N1a, sin migración nueva: la columna y el índice ya existían). Aislamiento por fila forzado; la aplicación puede leer, insertar y actualizar.

**`shares`**: `resource_type` (`account`, `mail_source` o `mail_view`; las dos últimas desde la 0024), `resource_id`, `grantee_type` `user` \| `group`, `grantee_id` (polimórficos, sin FK; el trigger `shares_check_refs` comprueba como invocador que existan en la organización), `level` `USE` \| `VIEW` \| `EDIT` \| `MANAGE`, `expires_at`, `granted_by` FK(c), `reason`, `revoked_at +`, `revoked_by +` FK(c) (consistentes entre sí). Revocar marca `revoked_at`: quién tuvo acceso y cuándo es evidencia forense. Único parcial `(organization_id, resource_type, resource_id, grantee_type, grantee_id) where revoked_at is null`; índice `(organization_id, grantee_type, grantee_id) where revoked_at is null`; `unique (organization_id, id)`.

**`password_fingerprints`**: `credential_id` FK(c) **UK**(org, credential), `hmac bytea(32)`; índice `(organization_id, hmac)` para detectar reutilización sin guardar texto. Desde la 0042 guarda además `strength_score` (`smallint` 0 a 4, de zxcvbn; null en filas anteriores hasta que la contraseña se vuelva a escribir) y `strength_scored_at`: se calculan al escribir la contraseña, que es cuando el servidor tiene el texto en claro, y se reemplazan junto con la huella.

### 5.4 Gobernanza

**`access_requests`**: `requester_id`, `account_id`, `decided_by` (FK(c)), `level`, `reason not null`, `duration interval > 0`, `status` `pending` \| `approved` \| `denied` \| `cancelled` \| `expired`, `decided_at`, `share_id + ` FK(c) (la compartición con `expires_at` creada al aprobar). `CHECK`: `approved`/`denied` exigen `decided_by` y `decided_at`. Índices `(organization_id, requester_id)`, `(organization_id, account_id, status)`.

**`rotation_tasks`**: `credential_id`, `triggered_by_user`, `assigned_to` (FK(c)), `trigger` `user_deactivated` \| `share_revoked` \| `totp_exported` \| `manual` \| `age_policy`, `priority + ` `low` \| `normal` \| `high` (plan: "con prioridad según el tipo de exposición"), `status` `pending` \| `in_progress` \| `done` \| `cancelled`, `due_at`, `completed_at +` (consistente con `done`). Índices `(organization_id, assigned_to, status)`, `(organization_id, credential_id)`, `(organization_id, due_at) where status in ('pending','in_progress')`.

**`totp_handoffs`** (efímera, 5 min): `user_id`, `credential_id` (FK(c)), `token_hash bytea(32)` **UK**, `status` `pending` \| `received` \| `confirmed` \| `expired` \| `cancelled`, `expires_at`, `payload_ciphertext bytea`, `payload_nonce +`, `payload_dek_version +` (los tres presentes o ausentes a la vez). Índices `(organization_id, user_id)`, `(organization_id, expires_at)`.

**`audit_events`**: ver sección 8. Columnas: `seq bigint +`, `actor_id` (nulo para sistema y eventos previos a autenticación), `action`, `target_type`, `target_id`, `outcome` `success` \| `denied` \| `failure`, `reason_code`, `ip inet`, `request_id`, `metadata jsonb` (objeto; pasa por lista blanca en la aplicación), `prev_hash bytea`, `hash bytea`. **UK** `(organization_id, seq, created_at)` en el padre y `(organization_id, seq)` por partición (ver §8.5). Índices `(organization_id, target_type, target_id, seq desc)`, `(organization_id, actor_id, seq desc)`, `(organization_id, action, seq desc)`, `(organization_id, request_id)`.

### 5.5 Criptografía e infraestructura

**`data_keys`**: `version int > 0` **UK**(org, version), `wrapped_dek bytea`, `kms_key_ref`, `status` `active` \| `retired`. Único parcial `(organization_id) where status = 'active'`. `iam_app` solo puede actualizar `status`.

**`outbox_events`**: `aggregate`, `type`, `payload jsonb`, `published_at`, `attempts int +`, `next_attempt_at +` (reintentos con _backoff_). Índice parcial de pendientes `(organization_id, next_attempt_at) where published_at is null`.

**`outbox_deliveries`**: `event_id` (sin clave foránea, a propósito: el trabajador retiene `FOR UPDATE` sobre el evento mientras el manejador escribe el acuse en otra conexión), `handler_key` (nombre del manejador; los avisos de revelaciones y de segundo factor sin confirmar agregan `:<id de la destinataria>`, máx. 100 caracteres), `delivered_at +`. **PK** `(organization_id, event_id, handler_key)`. La aplicación puede leer, insertar y, desde la migración `0022`, borrar (nunca actualizar): `purge-expired` borra los acuses de los eventos publicados hace más de 7 días antes de borrar esos eventos, bajo la política de aislamiento `for all` existente. Las filas de eventos sin publicar o en cuarentena y sus acuses no se borran.

**`idempotency_keys`**: `key` (8 a 200), `actor_id`, `request_hash bytea(32)`, `response jsonb`, `status_code smallint +`, `expires_at`. **UK** `(organization_id, actor_id, key)`. La respuesta se conserva 24 horas; mientras la petición original corre, la fila es una reserva de 1 minuto que otra petición puede tomar de forma atómica al vencer (ver [`backend.md`](backend.md) §7.2.1). _Limitación conocida: las filas vencidas aún no se purgan; falta un trabajo de limpieza._

### 5.6 Vista `effective_access`

`effective_access(organization_id, resource_type, resource_id, user_id, level, sources)`: une comparticiones **directas** y **por grupo** vigentes (sin `revoked_at`, sin `expires_at` vencido, grupos no archivados) y devuelve el nivel máximo (`USE < VIEW < EDIT < MANAGE`) y su origen (`{direct}`, `{group}` o ambos). Se declara `security_invoker = true`: corre con los privilegios de quien consulta, así RLS de `shares`, `groups` y `group_memberships` sigue aplicando. Sin esa opción correría como dueño y las políticas se evaluarían contra el dueño, no contra el tenant. Los listados la unen en SQL; nunca se filtra en memoria. Los permisos (RBAC) y la jerarquía no están aquí: la vista responde solo "¿sobre qué recursos?".

### 5.7 Códigos entrantes

Migraciones 0024, 0025, 0029, 0030, 0037, 0038, 0039, 0040 y 0041 ([ADR 0045](adr/0045-inbound-codes-mail-and-sms.md)). Todas llevan aislamiento por filas; `iam_inbound_worker` solo tiene los permisos que se indican.

**`inbound_templates`** `version`: `name`, `kind` `login_code` \| `reset_code` \| `reset_link`, `definition jsonb` (objeto), `platform_id +` (opcional), `created_by` FK(c), `archived_at +`. **UK** `(organization_id, id, kind)` para que un elemento no contradiga el tipo de su plantilla.

**`mail_sources`** `version`: `channel` `mail` \| `sms`, `address` (en minúsculas; **UK** `(channel, address)` en toda la base, para resolver la organización por la dirección), `display_name`, `account_id +` (opcional), `status` `active` \| `suspended` \| `archived` (consistente con `archived_at`), `created_by` FK(c). La función `auth.resolve_inbound_address` (0025) y los disparadores que impiden que una dirección coincida con `accounts.recovery_email_alias` de otra cuenta viven en el esquema `auth`.

**`mail_source_connections`** `version` (0029): una por fuente (**PK** `(organization_id, source_id)`). `host`, `port`, `username`, `tls_mode` `tls` \| `starttls`, `authserv_id`, `accepted_recipients text[]` (1 a 10), y la contraseña cifrada (`password_ciphertext`, `password_nonce`, `dek_version` FK(c) a `data_keys`, nulas las tres a la vez) con `secret_version` para el contexto de cifrado. `iam_app` puede reemplazar el texto cifrado (la rotación de DEK lo necesita).

**`mail_source_poll_state`** (0029): cursor y retroceso del sondeo de una fuente (**PK** `(organization_id, source_id)`): `uid_validity`, `last_uid`, `last_polled_at`, `claimed_until` (arrendamiento), `consecutive_failures`, `next_attempt_at`, `last_error_code`. Sin secretos.

**`mail_views`** `version`: `source_id` FK(c), `name` (único entre las vivas de una fuente), `created_by` FK(c), `archived_at +`. **`mail_view_templates`**: **PK** `(organization_id, view_id, template_id)`, relación N a N entre vistas y plantillas.

**`inbound_items`**: código o enlace extraído, inmutable: `source_id`, `template_id`, `kind`, `value_type` `code` \| `link`, `visibility` `visible_with_use` \| `sensitive`, `ciphertext`, `nonce bytea(12)`, `dek_version` FK(c), `expires_at`. CHECK: solo un `login_code` puede ser `visible_with_use`; `value_type = 'link'` si y solo si `kind = 'reset_link'`. `iam_app` tiene `select, insert, delete` y ningún `UPDATE`.

**`inbound_receipts`**: un recibo por mensaje procesado: `source_id`, `message_fingerprint` (**UK** con la fuente), `outcome` `accepted` \| `quarantined`, `reason` (obligatoria si y solo si hay cuarentena), `signing_domain`, `template_kind`, `item_id` (se anula si el elemento se purga; solo en aceptados), `template_id` (0030, solo en aceptados; atribuye el historial), `received_at`. **0037:** `mailbox_uid_validity` (`bigint`, 0 a 4294967295) y `mailbox_uid` (`bigint`, 1 a 4294967295), la posición del mensaje en el buzón IMAP para poder borrarlo a petición; CHECK `inbound_receipts_mailbox_position_together` (ambas o ninguna). Se purgan con la fila del historial.

**`mail_delete_requests`** (0038): peticiones de borrar un correo del buzón real. `organization_id`, `source_id` (FK compuesta a `mail_sources`), `receipt_id` (**sin FK a propósito**: la purga del historial puede borrar el recibo y no debe bloquearse por una petición vieja), `mailbox_uid_validity` y `mailbox_uid` (copiados del recibo al pedir, porque el worker no lee esas columnas de `inbound_receipts`), `requested_by` (FK compuesta a `users`), `requested_at`, `status` `pending` \| `done` \| `failed`, `result_code` (`^[A-Z_]{1,64}$`; en código: `DELETED`, `NOT_FOUND`, `POSITION_CHANGED`, `UNSUPPORTED`, `CONNECTION`, `CONNECTION_MISSING`, `UNEXPECTED` y, desde la 0039, `EXPIRED`; nunca texto del servidor) y `completed_at`. CHECK: pendiente sin resultado ni cierre, y cerrada con ambos. Índice único parcial `(organization_id, receipt_id) where status = 'pending'` y `(organization_id, source_id, requested_at desc)`. Sin asunto, remitente ni cuerpo. Aislamiento forzado por organización. `iam_app` solo `select` e `insert`; `iam_inbound_worker` lee `id`, `organization_id`, `source_id`, posición, `status` y (0039) `requested_at`, y solo actualiza `status`, `result_code` y `completed_at`; nadie borra (la fila es el registro de lo pedido y de lo ocurrido). `auth.list_sources_with_pending_mail_deletes()` (definer, dueño `iam_auth_reader`) devuelve las fuentes de correo activas con peticiones pendientes. **0039:** `auth.list_sources_with_stale_mail_deletes(cutoff)` devuelve las fuentes con pendientes anteriores al corte (24 h), activas o no; el worker las cierra como `EXPIRED` sin abrir el buzón.

**`mail_preview_requests`** (0040): vista previa **transitoria y cifrada** del asunto o cuerpo de un correo del buzón; es la única tabla de entrada que guarda contenido de un correo. `organization_id`, `source_id` (FK compuesta a `mail_sources`), `receipt_id` (**sin FK**, por la misma razón que en `mail_delete_requests`), `mailbox_uid_validity` y `mailbox_uid` (copiados del recibo), `kind` `subject` \| `body`, `requested_by` (FK compuesta a `users`), `requested_at`, `status` `pending` \| `ready` \| `failed`, `result_code` (`^[A-Z_]{1,64}$`; en código: `READY`, `NOT_FOUND`, `POSITION_CHANGED`, `CONNECTION`, `CONNECTION_MISSING`, `TOO_LARGE`, `EMPTY`, `UNEXPECTED`), `completed_at`, el contenido cifrado (`ciphertext` de 16 bytes a 256 KiB, `nonce` de 12 bytes, `dek_version` con FK compuesta a `data_keys`) y `expires_at`. CHECK de estado coherente: `pending` sin resultado ni contenido, `ready` con resultado y los tres campos de cifrado, `failed` con resultado y sin contenido. Índice único parcial `(organization_id, receipt_id, kind, requested_by) where status <> 'failed'` (una sola petición viva por recibo, clase y persona, desde la 0041; la de una persona nunca la consume otra; una fallida no impide volver a pedir) y dos índices de apoyo, `(organization_id, source_id, status, expires_at)` y `(organization_id, expires_at)`. `expires_at` nace con la petición y el worker lo reinicia a **15 minutos** al dejar el contenido; lo vencido nunca se entrega y el worker lo purga. El cifrado usa un campo propio (`mail_preview`) con el id de la fila en el AAD, así que copiar el texto cifrado a otra fila u organización hace fallar el descifrado. Aislamiento forzado por organización. Permisos: `iam_app` `select`, `insert` y `delete` (sin `UPDATE`: el contenido solo lo deja el worker; la API lo descifra al entregar y borra la fila en esa misma sentencia); `iam_inbound_worker` lee `id`, `organization_id`, `source_id`, posición, `kind`, `status` y `expires_at`, actualiza `status`, `result_code`, `completed_at`, `ciphertext`, `nonce`, `dek_version` y `expires_at`, y borra (purga); `iam_auth_reader` lee solo `organization_id`, `source_id`, `status` y `expires_at`. Funciones de descubrimiento (definer, dueño `iam_auth_reader`, ejecutables solo por `iam_inbound_worker`, solo ids): `auth.list_sources_with_pending_mail_previews(now_at)` (peticiones pendientes no vencidas de fuentes de correo activas) y `auth.list_sources_with_expired_mail_previews(now_at)` (filas vencidas, **sin exigir fuente activa**, para no dejar contenido cifrado sin purgar).

## 6. RLS

### 6.1 Política

Toda tabla de dominio activa el aislamiento por fila **y lo fuerza también para su dueño** en la misma migración que la crea. La condición es una sola: la organización de la fila debe ser igual a la organización fijada en el contexto de la transacción (la variable `app.org_id`).

- Si la variable nunca se fijó, la comparación no es verdadera para ninguna fila: **cero filas** (falla cerrada), tanto al leer como al insertar o modificar.
- La condición trata el valor vacío igual que la ausencia de valor. Es necesario: tras cerrar una transacción, el valor del contexto sobrevive como texto vacío en esa conexión del pool, y convertir un texto vacío a identificador produciría un error en lugar de cero filas. Una prueba lo cubre (conexión reutilizada).
- Forzar el aislamiento hace que el dueño de las tablas también esté sujeto a las políticas.
- Cada transacción de la API fija el contexto de organización solo para esa transacción (mediante la unidad de trabajo), nunca fuera de una transacción.
- `organizations` no tiene `organization_id`: su política compara `id` con el contexto y solo permite `SELECT` y `UPDATE` de columnas editables. Crear organizaciones es un script de operación auditado, no `iam_app`.
- Una política por tabla (`FOR ALL`), salvo donde conviene separar comandos: `platforms`, `credential_secrets` y `audit_events`.

Límites honestos: RLS contiene errores de la aplicación (olvidar un `WHERE`), no a una aplicación comprometida que fije otro `app.org_id`. Esa contención es la tercera capa: el AAD de cada secreto incluye `organization_id`, y la DEK de otra organización no abre su texto cifrado.

### 6.2 Catálogo global de plataformas

Las filas con `organization_id` nulo son de lectura para cualquier organización y nadie las modifica desde la aplicación. Políticas de `platforms`:

| Comando             | Condición                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `SELECT`            | hay `app.org_id` **y** (`organization_id is null` **o** coincide). Sin contexto, tampoco se ve el catálogo: sin casos especiales |
| `INSERT` / `UPDATE` | `organization_id = app.org_id` (con `NULL` nunca coincide: no se pueden crear ni editar filas globales ni "adoptar" una global)  |
| `DELETE`            | sin política y sin privilegio                                                                                                    |

El catálogo global lo siembra y cambia solo una migración.

### 6.3 Qué verifica CI

Para **toda** tabla con `organization_id` (descubierta en `pg_class`/`pg_attribute`, no de una lista): RLS habilitado y forzado, al menos una política y un índice cuya primera columna es `organization_id`. Una tabla nueva sin RLS rompe la prueba. Además, aislamiento con dos organizaciones conectado como `iam_app`: A no lee, cuenta, modifica, inserta ni referencia filas de B.

## 7. Acceso previo a la autenticación (esquema `auth`)

### 7.1 Problema

Cuatro operaciones ocurren **antes** de conocer `app.org_id` y, con falla cerrada, devolverían cero filas:

| Operación                             | Dato que se tiene           | Dato que se necesita                      |
| ------------------------------------- | --------------------------- | ----------------------------------------- |
| Login por correo                      | correo                      | usuario, organización, hash de contraseña |
| Búsqueda de sesión                    | SHA-256 del token de cookie | sesión, organización, estado del usuario  |
| Token de invitación                   | SHA-256 del token           | invitación, organización                  |
| Token de handoff (página del celular) | SHA-256 del token           | handoff, organización                     |

### 7.2 Decisión

Cuatro funciones de lectura mínimas, que se ejecutan con los privilegios de su dueño y no del llamador (`SECURITY DEFINER`), en el esquema `auth` (migración `0008`). Tras la búsqueda, el llamador fija el contexto de organización con la organización devuelta y hace todo lo demás bajo RLS normal.

| Función                                     | Entrada | Devuelve                                                                                                     |
| ------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `auth.find_login_by_email(text)`            | correo  | `user_id, organization_id, status, argon2_hash, must_change`                                                 |
| `auth.find_session_by_token_hash(bytea)`    | SHA-256 | `session_id, organization_id, user_id, user_status, expires_at, revoked_at, mfa_at, reauth_at, last_seen_at` |
| `auth.find_invitation_by_token_hash(bytea)` | SHA-256 | `invitation_id, organization_id, email, rank, expires_at, accepted_at, revoked_at`                           |
| `auth.find_handoff_by_token_hash(bytea)`    | SHA-256 | `handoff_id, organization_id, user_id, credential_id, status, expires_at`                                    |

### 7.3 Por qué es seguro

- **Dueño sin `BYPASSRLS`.** Las funciones pertenecen a `iam_auth_reader` (`NOLOGIN`, sin `BYPASSRLS`). Ve filas solo mediante una política `to iam_auth_reader using (true)` por tabla, y solo tiene `SELECT` **por columnas** (no lee `user_agent`, `payload_ciphertext`, `credential_secrets`, etc.). Comprometer una función no da acceso a otras columnas. No se usó `BYPASSRLS` porque crear ese rol exige superusuario y porque un rol así lee todo.
- **Una clave exacta de entrada**, nunca un patrón ni una lista; ninguna función recibe un `organization_id`. No hay forma de enumerar organizaciones ni filas ajenas (una prueba lo intenta con `%`, comillas, cadena vacía y `NULL`).
- **`search_path` fijo** a `pg_catalog` y todas las tablas calificadas con esquema (clase CVE-2018-1058).
- **`EXECUTE` revocado a `PUBLIC`**, concedido solo a `iam_app`. `iam_app` no puede hacer `SET ROLE iam_auth_reader`.
- **Solo lectura** (`STABLE`). Las escrituras posteriores (marcar la invitación aceptada, el handoff recibido) ocurren bajo RLS con el contexto ya fijado.
- **Mínimo devuelto.** No se devuelve `token_hash`, ni el texto cifrado del handoff. El `argon2_hash` sí, porque Argon2id se verifica en la aplicación; es `NULL` para usuarios sin contraseña.

### 7.4 Reglas para quien las usa

- El login devuelve el **mismo error** para "no existe" y "contraseña incorrecta", y compara con un hash ficticio para igualar tiempos; la función no resuelve eso.
- Rate limiting por correo y por IP antes de llamar a la función.
- El correo se normaliza a minúsculas (la función también lo hace; el índice es sobre el valor ya en minúsculas).
- Toda función nueva en `auth` requiere ADR: es la superficie que rompe el aislamiento por diseño.

### 7.5 Trabajos de fondo

Los jobs transversales corren fuera de una petición y deben recorrer organizaciones. Se resuelve con `auth.list_organization_ids()` (migración `0014`, mismo molde que las funciones de preautenticación: `SECURITY DEFINER`, solo `id`, solo `iam_app`) y el job fija `app.org_id` por organización con `TenantScope.runAs`, de modo que el aislamiento por filas sigue vigente ([ADR 0038](adr/0038-purge-expired-ephemeral-rows.md)). Ya lo usa la purga de `idempotency_keys`, `webauthn_challenges` de las versiones reemplazadas del secreto TOTP y de los eventos del outbox publicados hace más de 7 días con sus acuses (`purge-expired`). También lo usa el ancla diaria de la auditoría (`anchor-audit`, ADR 0042). Pendientes sobre el mismo recorrido: verificación diaria de la cadena de auditoría, vencimiento de comparticiones y handoffs, publicación del _outbox_ y rotación de DEK.

## 8. Auditoría

### 8.1 Append-only

- `iam_app` tiene solo `SELECT` e `INSERT`; `UPDATE`, `DELETE` y `TRUNCATE` se revocan explícitamente (a `iam_app`, a `PUBLIC` y al propio dueño `iam_migrator`).
- Solo hay políticas RLS de `SELECT` e `INSERT`: sin política de `UPDATE`/`DELETE`, esos comandos no coinciden con ninguna fila.
- Defensa en profundidad: triggers `BEFORE UPDATE OR DELETE` y `BEFORE TRUNCATE` que lanzan `42501`, para que ni un rol que conserve el privilegio (superusuario incluido) reescriba historia por accidente.

### 8.2 Cadena de hashes por organización

Un trigger `BEFORE INSERT` (`audit_events_chain`) asigna **en la base de datos**, ignorando lo que envíe el cliente: `seq` (1, 2, 3... por organización), `prev_hash` (el `hash` del evento anterior; 32 ceros en el primero), `created_at` (`clock_timestamp()`) y `hash`. La aplicación inserta solo los datos del evento (`actor_id`, `action`, `target_*`, `outcome`, `reason_code`, `ip`, `request_id`, `metadata`).

El hash de cada evento es el SHA-256 de una lista ordenada con estos catorce datos: el hash anterior en hexadecimal, la organización, el número de secuencia, el identificador del evento, la fecha en microsegundos, el actor, la acción, el tipo y el identificador del objetivo, el resultado, el código de motivo, la dirección IP, el identificador de petición y los metadatos.

Una lista JSON es una codificación sin ambigüedad (sin colisiones por separadores) y el texto de `jsonb` es canónico. Calcularlo en SQL evita reimplementar la serialización en TypeScript y que una divergencia rompa la cadena. La verificación también es SQL: `audit_verify_chain()` devuelve el `seq` del primer evento roto de la organización actual (`app.org_id`), o `NULL` si está íntegra; el job diario la llama por organización y alerta. Detecta alteraciones, saltos de `seq` y empalmes; **no** detecta el borrado de los eventos más recientes: eso lo ancla el trabajo diario `anchor-audit` (ADR 0042), que registra el último `seq` y `hash` de cada organización en `audit_anchors` (migración `0033`) y publica el mismo manifiesto en un bucket con Object Lock en modo de cumplimiento. El hash del manifiesto se calcula en SQL (`audit_anchor_hash`) con la misma codificación que los eventos y encadena cada manifiesto con el anterior de la organización.

### 8.3 Advisory lock y su costo

El trigger toma un bloqueo consultivo de transacción, cuya clave se deriva de la organización, para que dos escritores concurrentes no lean el mismo "evento anterior" y bifurquen la cadena. El lock vive **hasta el `COMMIT`**, así que serializa las transacciones de una organización que auditan. Consecuencias y mitigación:

- Escribir el evento de auditoría como **última sentencia** de la transacción de negocio, para retener el lock lo mínimo.
- Evitar transacciones largas que auditen (importaciones masivas: un evento resumen al final, no uno por fila dentro de una transacción de minutos).
- Con una organización y decenas de usuarios, el costo es despreciable; se midió con 8 escritores concurrentes sin bifurcación. Si algún día una organización pide miles de eventos por segundo, la alternativa es lotes por transacción o cadenas por partición (decisión futura, con ADR).
- Ordenar siempre en el mismo sentido: cualquier otro recurso bloqueado en la transacción debe tomarse **antes** de insertar la auditoría, para no crear ciclos de bloqueo.

### 8.4 Recomendación: auditar negaciones en una transacción independiente

El plan exige auditar las negaciones, pero la auditoría se escribe en la misma transacción que la acción y, ante una negación, esa transacción se revierte: el evento se perdería. Recomendación:

1. Al denegar, el caso de uso lanza el error y **la transacción de negocio hace `ROLLBACK`**.
2. Un _interceptor_ de la capa HTTP (o la unidad de trabajo, con una opción para el caso de negación) abre **después del rollback** una transacción nueva y breve: fija el contexto de organización, inserta un evento de auditoría con resultado "negado" y su código de motivo, y confirma.
3. **No** escribirla desde dentro de la transacción original con una segunda conexión: si la original ya auditó algo, retiene el advisory lock y la transacción independiente esperaría a la original, que a su vez espera al interceptor (interbloqueo dentro de la misma petición).
4. Falla cerrada **solo para acciones sensibles exitosas**: si no se puede registrar una negación, la negación igual se devuelve al usuario (nunca se convierte en permiso) y se genera una alerta operativa y una métrica; la pérdida de un evento de negación no debe abrir una acción.
5. Las negaciones son ruidosas (un patrón de ellas es señal de abuso): permitir `metadata` mínima y agrupación en reportes, y un rate limit propio para que una ráfaga de negaciones no sature la cadena.

### 8.5 Recomendación: retención y archivado

El plan retenía 2 años en línea y más en archivo; el dueño decidió el 2026-10-28 reducir lo de en línea a 6 meses (archivo de al menos 2 años, pendiente de legal), pero `DELETE` está revocado. Propuesta:

- **Particionado mensual de `audit_events` sobre `created_at`: hecho** (migración `0046`, [ADR 0024](adr/0024-audit-retention-vs-revoke-delete.md)). La tabla anterior no se copió: pasó a ser `audit_events_legacy` y se adjuntó como primera partición (hasta el fin del mes en que se migró); la migración crea además 24 meses por adelantado (`audit_events_pYYYYMM`) y la función `audit_create_month_partition(mes)` crea los siguientes (runbook [Particiones de auditoría](runbooks/audit-partitions.md)). En una tabla particionada la llave primaria y las únicas deben incluir `created_at`: el padre lleva `primary key (id, created_at)` y `unique (organization_id, seq, created_at)`. **`seq` e `id` ya no son únicos en toda la base**: cada partición lleva sus propios índices únicos `(organization_id, seq)` e `(id)`, y la unicidad entre particiones descansa en el candado consultivo por organización de `audit_events_chain()`, en `audit_verify_chain()` (reporta un `seq` repetido aunque esté en dos particiones) y en UUIDv7 para `id`. Cada partición lleva `FORCE RLS`, sus dos políticas, el disparador de `TRUNCATE` y ningún permiso directo para `iam_app`. Un mes sin partición hace fallar todo insert de auditoría (falla cerrada).
- Crear el rol **`iam_audit_archiver`** (`NOLOGIN` en reposo; lo usa un job separado con credencial propia). Permisos: lectura de la tabla de auditoría mediante una política propia del rol (igual que `iam_auth_reader`) y ejecución de una única función privilegiada de retiro de particiones. Esa función recibe la partición y la huella del manifiesto de exportación, y **solo** separa y elimina la partición completa si existe un ancla en `audit_anchors` (migración `0033`, con el último `seq` y `hash` por organización) cuyo manifiesto en el bucket con Object Lock fue verificado y la partición ya superó la ventana en línea de 6 meses (decisión del dueño del 2026-10-28; el archivo inmutable se conserva al menos 2 años). El plazo exacto de retiro queda pendiente de ratificación en el [ADR 0024](adr/0024-audit-retention-vs-revoke-delete.md), que sigue como propuesta. Nunca se borra fila por fila; `iam_app` sigue sin poder borrar.
- **Etapa 1 hecha (migración `0048`)**: los puntos de control, la bitácora del ciclo de vida y las funciones de retiro con todas sus guardas existen y están probadas, pero solo las ejecuta el dueño y ninguna guarda se cumple sin una exportación registrada. **Falta la etapa 2**: el exportador al archivo inmutable, el rol `iam_audit_archiver` (con login propio) y su política de lectura sobre cada partición. Hasta entonces `verify-audit-anchors` no usa los puntos de control ni perdona las anclas de eventos retirados: los puntos de control los escribe quien administra la base y no prueban que el retiro fue legítimo.
- Antes de retirar una partición, guardar un **punto de control** por organización (`audit_chain_checkpoints`: `organization_id, seq, hash`) para que `audit_verify_chain()` pueda arrancar desde él en lugar de exigir el génesis.
- La verificación de la exportación y el rol de archivado los revisa seguridad; la política de retención final queda en la lista de decisiones pendientes (validar con el área legal).

### 8.6 Medición de la lectura de la auditoría con volumen (PRB-7, 2026-12-02)

`PgAuditEventReader.list` con alcance de subárbol arma sus condiciones con `or` y subconsultas. Se midió con `EXPLAIN (ANALYZE, BUFFERS)` en una base de pruebas generada (nunca producción): **3 000 000 de eventos en 30 días** de una organización con 297 personas (8 Administradores, 48 Líderes y 240 Operadores), 3 000 cuentas, 9 000 credenciales y 50 recursos que gestiona la persona que lee; páginas de 50 filas.

| Consulta | Ejecución |
| --- | --- |
| Raíz (toda la organización), primera página | 0.8 ms |
| Subárbol de 36 personas, primera página, categoría «negadas» y página profunda | 3.7 a 4.6 ms |
| Subárbol con búsqueda de texto que sí coincide | 19.7 ms |
| **Peor caso:** persona sin eventos propios, sin subárbol y sin recursos, primera página | **1 484 ms** |
| Peor caso con categoría «negadas» | 910 ms |
| Peor caso: subárbol con búsqueda de texto sin coincidencias | 4 571 ms |

- **El plan no es patológico:** recorre en orden inverso el índice `(organization_id, seq)` y aplica el alcance como filtro. Cuando muchos eventos cumplen el alcance, la página se llena en milisegundos. Cuando casi ninguno lo cumple, el filtro descarta todas las filas del periodo (3 000 000 en el peor caso): el costo crece de forma lineal con los eventos del periodo y los índices por persona y por objeto no se usan (el planificador prefiere el orden por `seq`).
- **Qué significa hoy:** hasta cerca de 1 000 000 de eventos en 30 días el peor caso queda en torno a medio segundo. Con 3 000 000, 1 a 5 segundos. No hace falta cambiar la consulta antes de la puerta de producción; sí vigilar la latencia de `GET /audit` de quienes leen su ámbito.
- **Si el volumen o la latencia lo piden**, en este orden: (1) acortar el periodo por omisión; (2) un `statement_timeout` en esta lectura; (3) reescribir el alcance como la unión de tres lecturas por índice (por persona, por objeto y por recurso gestionado) ordenadas por `seq` y fusionadas, con sus propias pruebas de aislamiento por alcance.
- **Límites de la medición:** PostgreSQL con datos en memoria (`tmpfs`, `fsync=off`), así que no mide el costo de leer del disco en frío; los eventos cayeron en la partición antigua (`audit_events_legacy`, que cubría el periodo) y no en particiones mensuales (el plan es el mismo, con una fusión ordenada más); distribución uniforme de actores y objetos. Repetir en un entorno de staging con datos reales antes de la prueba de penetración si el volumen esperado supera el millón al mes.

## 9. Estado final (fases 2 a 7)

Cómo quedará la base de datos al terminar la hoja de ruta. Las tablas de esta sección **no existen todavía**, salvo las de la fase 4 (correos), que ya existen con otros nombres y están en §5.7: solo se documentan para que nombres y relaciones no choquen. Todas seguirán las mismas convenciones (UUIDv7, `organization_id`, índice compuesto, `ENABLE + FORCE RLS` y política en la misma migración) y cada una llega con su prueba de aislamiento.

### 9.1 Mapa por fase

| Fase            | Entrega                                  | Tablas nuevas (reservadas)                                         | Cambios a tablas existentes                                                                                                                |
| --------------- | ---------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 2 · SSO OIDC    | Proveedor OpenID Connect                 | `oidc_clients`, `oidc_grants`, `signing_keys`                      | Permisos `sso.clients.manage` (en código); acciones de auditoría nuevas                                                                    |
| 3 · SAML y SCIM | SAML IdP, SCIM como cliente              | `saml_service_providers`, `scim_targets`, `federated_identities`   | `users.external_id` (expandir) si el SCIM lo requiere                                                                                      |
| 4 · Correos     | Lectura de códigos entrantes por IMAP (hecha salvo los adaptadores reales) | Ya existen (§5.7): `inbound_templates`, `mail_sources`, `mail_source_connections`, `mail_source_poll_state`, `mail_views`, `mail_view_templates`, `inbound_items`, `inbound_receipts` | `shares.resource_type` admite `mail_source` y `mail_view`; `accounts.recovery_email_alias` no puede coincidir con la dirección de otra fuente (disparadores de la 0025) |
| 5 · SMS         | Números virtuales                        | `sms_numbers`                                                      | `mail_sources.channel` ya admite `sms`; falta el canal                                                                                     |
| 6 · Extensión   | Autocompletado con sesión de dispositivo | (ninguna nueva)                                                    | `sessions.kind` (`web` \| `device`) y `sessions.device_id` para el tipo de sesión `device`                                                 |
| 7 · Broker      | Login USE sin revelar contraseña         | `login_intents`, `broker_sessions`                                 | `platforms.login_strategy` se llena; acciones de auditoría `credential.injected`, `broker.session.started`, `credential.rotated_by_system` |

### 9.2 Tablas reservadas y relaciones previstas

Las claves foráneas serán compuestas con `organization_id` salvo que se indique. Las columnas son una propuesta que se confirma con un ADR en la apertura de cada fase.

**Fase 2 (OIDC)**

- `oidc_clients`: registro de aplicaciones por administradores (sin registro dinámico). `client_id` único, `client_secret_hash` (solo hash, nunca el secreto), `redirect_uris text[]` (coincidencia exacta), `grant_types`, `scopes`, `claims_mapping jsonb`, `status`, `created_by` → `users`. Relación: 1 organización a N clientes.
- `oidc_grants` (**implementada como `oidc_payloads`**, migración 0045; ver ADR 0052): lo que `oidc-provider` necesita persistir (sesiones, códigos de autorización, _access/refresh tokens_, consentimientos) mediante un adaptador propio: `kind`, `payload jsonb` (cifrado o solo hashes de tokens), `client_id` → `oidc_clients`, `user_id` → `users`, `grant_id` (para revocar en cascada lógica ante reuso de _refresh token_), `expires_at` (TTL con purga física). Al desactivar un usuario se revocan sus grants y se dispara el _back-channel logout_.
- `signing_keys` (**implementada como `oidc_signing_keys`**, migración 0045, sin organización y accesible solo por funciones `auth.*`; ver ADR 0052): claves de firma ES256/RS256 generadas por el sistema: `kid` único, `alg`, `public_jwk jsonb`, `private_key_ciphertext/nonce/dek_version` (cifrado con `SecretCipher`, como cualquier secreto), `status` (`active` \| `rotating` \| `retired`), `not_before`, `not_after`. Rotación cada 90 días con superposición. Relación: N por organización, una `active`.

**Fase 3 (SAML y SCIM)**

- `saml_service_providers`: un proveedor de servicio por fila: `entity_id` único por organización, `acs_url`, `metadata_xml` (entrada no confiable: se valida y no se resuelven entidades externas), `signing_key_id` → `signing_keys`, `encrypt_assertions boolean`, `attribute_mapping jsonb`, `platform_id` → `platforms` (p. ej. Meta Business), `status`.
- `scim_targets`: SaaS que aprovisionamos: `platform_id` → `platforms`, `base_url`, `auth_secret_ciphertext/nonce/dek_version`, `status`, `last_sync_at`; más una cola de sincronización (por `outbox_events` o `scim_sync_items` con reintentos) y el mapeo `users` ↔ id remoto.
- `federated_identities`: vínculo de un usuario con una identidad externa para el puerto `ExternalIdentityProvider`: `user_id` → `users`, `provider`, `subject`, `email_at_link`; único `(provider, subject)`. Es el paso previo a la separación `identities`/`memberships` si una persona necesita varias organizaciones (ADR futuro): entonces el correo deja de ser único global y `auth.find_login_by_email` devolverá varias filas.

**Fase 4 (correos)**

- Construida con otros nombres que los previstos aquí (`mailboxes`, `mail_aliases`, `inbound_messages` y `extracted_codes` no existen): ver §5.7 y [ADR 0045](adr/0045-inbound-codes-mail-and-sms.md).

**Fase 5 (SMS)**

- `sms_numbers`: números virtuales: `e164` único global, `provider`, `provider_ref`, `account_id` o `group_id` (uno por cuenta o por grupo de cuentas), `status`. Misma tubería que el correo: recepción, asociación, extracción hacia `inbound_items`, auditoría. También necesita su resolución previa a la autenticación (número → organización).

**Fase 6 (extensión)**

- Sin tablas nuevas: `sessions` gana `kind` (`web` \| `device`) y `device_id`; los tokens de dispositivo están ligados al dispositivo y a su `organization_id`. Se agrega con _expandir y contraer_ (columna con default `web`).

**Fase 7 (broker)**

- `login_intents`: "intención de login" de vida corta: `credential_id` → `credentials`, `user_id` → `users`, `purpose` (`INJECT`), `token_hash` (solo SHA-256), `status`, `expires_at`, `consumed_at`. Se genera solo con nivel USE y se audita (`credential.injected`).
- `broker_sessions`: sesión entregada al usuario: `login_intent_id` → `login_intents`, `credential_id`, `user_id`, `strategy` (copia de `login_strategy` versionada), `status` (`starting` \| `active` \| `failed` \| `ended`), `started_at`, `ended_at`, `failure_code`; base del monitoreo de fallas.

### 9.3 Diagrama del estado final

```mermaid
erDiagram
  organizations ||--o{ users : ""
  users ||--o{ federated_identities : "user_id"
  users ||--o{ oidc_grants : "user_id"
  oidc_clients ||--o{ oidc_grants : "client_id"
  signing_keys ||--o{ saml_service_providers : "signing_key_id"
  platforms ||--o{ saml_service_providers : "platform_id"
  platforms ||--o{ scim_targets : "platform_id"
  users ||--o{ scim_targets : "mapeo remoto"
  accounts ||--o{ sms_numbers : "account_id"
  credentials ||--o{ login_intents : "credential_id"
  users ||--o{ login_intents : "user_id"
  login_intents ||--o| broker_sessions : "login_intent_id"
  sessions ||--o| sessions : "kind device"

  oidc_clients { uuid id PK }
  oidc_grants { uuid id PK }
  signing_keys { uuid id PK }
  saml_service_providers { uuid id PK }
  scim_targets { uuid id PK }
  federated_identities { uuid id PK }
  sms_numbers { uuid id PK }
  login_intents { uuid id PK }
  broker_sessions { uuid id PK }
```

### 9.4 Cómo cambiarán las garantías

- **Superficie `auth`.** Pasa de 4 a ~8 funciones de lectura (la fase 4 ya sumó `auth.resolve_inbound_address` y `auth.list_pollable_inbound_sources`; falta la del SMS en la fase 5, y el listado de organizaciones para workers). Cada una con ADR.
- **Secretos nuevos**, mismo molde: claves de firma, secretos de SCIM, cuerpos de correo y códigos extraídos se cifran con `SecretCipher` (AAD con `organization_id`); nunca texto plano en la base.
- **Datos efímeros** (códigos, intenciones de login, grants vencidos, mensajes): con TTL y purga física permitida a `iam_app`, igual que `sessions`.
- **Auditoría.** Mismas reglas: tablas de dominio nuevas solo se tocan en transacciones que auditan; las acciones reservadas (`credential.injected`, etc.) usan `audit_events` sin cambios de esquema. Con el volumen del correo y SMS se evalúa el particionado de la sección 8.5.
- **Particionado e índices.** `inbound_receipts` e `inbound_items` son las primeras candidatas a particionar por tiempo.
- **Tamaño esperado.** La tabla dominante seguirá siendo `audit_events`; el resto crece con usuarios y cuentas de plataforma (miles), no con tráfico.
- **Multiorganización.** Si llega una segunda organización o una persona que entra a varias (ADR futuro), `identities` se separa de `memberships` y `users.email` deja de ser único global; el cambio toca `auth.find_login_by_email` y las pruebas de aislamiento, no las políticas RLS.

## 10. Pruebas

`db/tests` (Vitest + Testcontainers, `postgres:18-alpine` real). Se ejecutan con el script de pruebas del espacio de trabajo `@iam/db`. Los comandos exactos, incluida la configuración para Podman, están en el [`README.md`](../README.md) raíz.

| Archivo                  | Cubre                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `migrations.test.ts`     | Aplicación limpia e idempotente, checksum alterado rechazado, archivo faltante, orden, _rollback_ de una migración fallida, roles |
| `rls.test.ts`            | Estructura de RLS para toda tabla con `organization_id`, falla cerrada, aislamiento A/B, referencias cruzadas, catálogo global    |
| `audit.test.ts`          | Append-only, cadena de hashes, concurrencia sin bifurcación, detección de manipulación                                            |
| `auth-functions.test.ts` | Mínimo devuelto, sin enumeración, `SECURITY DEFINER`, `search_path`, privilegios                                                  |
| `constraints.test.ts`    | Raíz única, rango 0..3, estados, `effective_access`, UUIDv7, secretos                                                             |
