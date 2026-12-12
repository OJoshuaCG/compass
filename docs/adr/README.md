# Registro de decisiones de arquitectura (ADR)

Una decisión por archivo, numerada, con contexto, decisión, alternativas y consecuencias (regla de [`plan.md`](../../plan.md), sección "Comentarios y documentación"). Los ADR 0001 a 0020 son las decisiones cerradas de la tabla "Decisiones cerradas (ADR)" del plan y numeran igual que allí (001 a 020). Los ADR 0021 a 0024 nacieron como huecos detectados al analizar el plan (ver [`docs/backend.md`](../backend.md) §16). Con la fase 1a, el 0021 y el 0022 pasaron a **Aceptada (implementada en la fase 1a)**; el 0023 se aceptó el 2026-10-27 (su `lock_timeout` se implementó ese mismo día y la latencia p95 se midió el 2026-10-28, en 7b56776; falta medir con transacciones largas) y el 0024 se aceptó el 2026-11-13 (particionado mensual implementado en la migración `0046`; falta el retiro de particiones, `TODO.md` COD-9). Los ADR 0042, 0043, 0044 y 0045 se aceptaron el 2026-11-13. Hoy no queda ningún ADR en **Propuesta**. Los ADR 0025 a 0030 se escribieron al implementar la fase 1a y nacen **Aceptada**.
Plantilla: [`template.md`](template.md).

## Decisiones cerradas

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0001](0001-modular-monolith-hexagonal.md) | Monolito modular, hexagonal por módulo | Aceptada |
| [0002](0002-nestjs-typescript-monorepo.md) | NestJS + TypeScript de punta a punta, monorepo | Aceptada |
| [0003](0003-postgresql-single-source-of-truth.md) | PostgreSQL como única fuente de verdad | Aceptada |
| [0004](0004-server-side-encryption-kms-per-org-dek.md) | Cifrado del lado del servidor con KMS y DEK por organización | Aceptada |
| [0005](0005-in-memory-dek-cache.md) | Caché en memoria de DEK descifradas, TTL 10 min | Aceptada |
| [0006](0006-multitenancy-ready-rls.md) | Multitenancy preparada: `organization_id` + RLS en todas las tablas | Aceptada |
| [0007](0007-four-actors.md) | 4 actores: Raíz, Administrador, Líder, Operador | Aceptada |
| [0008](0008-authority-rank-and-subtree.md) | Autoridad = rango estrictamente inferior + subárbol de gestión | Aceptada |
| [0009](0009-created-by-vs-managed-by.md) | `created_by` inmutable separado de `managed_by` transferible | Aceptada |
| [0010](0010-managing-people-grants-no-secret-access.md) | Gestionar personas no da acceso a secretos | Aceptada |
| [0011](0011-three-axis-authorization.md) | Autorización en tres ejes: jerarquía, permisos (RBAC), alcance (ACL) | Aceptada |
| [0012](0012-no-permission-escalation.md) | Nadie otorga un permiso que no tiene | Aceptada |
| [0013](0013-server-side-totp-generation.md) | Códigos TOTP generados en el servidor; el secreto no sale | Aceptada |
| [0014](0014-server-sessions-with-cookie.md) | Sesiones de servidor con cookie, no JWT, para la propia app | Aceptada |
| [0015](0015-mandatory-mfa-passkeys-preferred.md) | MFA obligatorio; passkeys como método preferido | Aceptada |
| [0016](0016-append-only-audit-hash-chain.md) | Auditoría append-only con encadenamiento de hashes | Aceptada |
| [0017](0017-five-totp-enrollment-methods.md) | Cinco métodos de registro de 2FA, todos disponibles | Aceptada |
| [0018](0018-sso-provider-oidc-provider-and-samlify.md) | Proveedor SSO con `oidc-provider` (fase 2) y SAML (fase 3) | Aceptada |
| [0019](0019-cerby-style-broker-ports-first.md) | Broker tipo Cerby: puertos e interfaces desde la fase 1, implementación al final | Aceptada |
| [0020](0020-reference-cloud-aws.md) | Nube de referencia AWS, adaptadores intercambiables | Aceptada |

## Decisiones surgidas del análisis del plan y de la fase 1a

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0021](0021-pre-authentication-access-with-rls.md) | Acceso previo a la autenticación con RLS (funciones de lectura mínimas) | Aceptada (implementada en la fase 1a) |
| [0022](0022-audit-of-denials-in-independent-transaction.md) | Auditoría de negaciones en transacción independiente | Aceptada (implementada en la fase 1a) |
| [0025](0025-session-time-single-clock-source.md) | Aislamiento del tiempo de las sesiones: una sola fuente de reloj | Aceptada |
| [0026](0026-atomic-failed-attempt-counting.md) | Intentos fallidos contados de forma atómica | Aceptada |
| [0027](0027-emergency-codes-root-reset-model.md) | Códigos de emergencia: solo los custodios restablecen a la Raíz | Aceptada |
| [0028](0028-passkeys-optional-enforcement-later.md) | Passkeys opcionales para todos; exigirlas queda como configuración futura (resuelve la política pendiente del 0015 sin reemplazarlo) | Aceptada |
| [0029](0029-idempotency-reservation-and-ownership.md) | Idempotencia con reserva y propiedad de la clave | Aceptada |
| [0030](0030-session-bound-webauthn-challenges.md) | Desafíos de WebAuthn ligados a la sesión | Aceptada |
| [0031](0031-reveal-rate-limit-per-user.md) | Límite de revelaciones por usuario | Aceptada (implementada en b3fa673; aviso por correo a la Raíz con el trabajador del outbox, R2a) |
| [0032](0032-blind-index-derived-from-dek.md) | Índice ciego derivado de la clave de datos | Aceptada |
| [0033](0033-reauthentication-totp-and-passkey.md) | Reautenticación con TOTP o passkey (amplía el 0028) | Aceptada (implementada, con prueba de navegador `e2e/tests/reauth-passkey.spec.ts`) |
| [0034](0034-totp-generator-in-api-process.md) | Generador de TOTP en el proceso de la API, aislado antes de producción | Aceptada; el requisito de aislar lo retira el ADR 0054 (2026-12-10) |
| [0035](0035-transactional-outbox-for-events.md) | Eventos mediante bandeja de salida transaccional | Aceptada (trabajador implementado dentro de la API; retención de publicados a 7 días; separarlo es la decisión abierta `TODO.md` DEC-13) |
| [0036](0036-effective-access-computed-on-the-fly.md) | Acceso efectivo calculado al vuelo | Aceptada |
| [0037](0037-root-recovery-dual-custody.md) | Recuperación de la Raíz por operaciones con control dual de los custodios | Aceptada |
| [0038](0038-purge-expired-ephemeral-rows.md) | Purga de filas efímeras vencidas y recorrido de organizaciones | Aceptada |
| [0039](0039-single-instance-until-redis.md) | Instancia única de la API, con Redis solo cuando haga falta escalar | Aceptada |
| [0040](0040-dek-rotation-and-cache-coherence.md) | Rotación de la clave de datos, recifrado e índices ciegos | Aceptada |
| [0041](0041-global-unique-email-across-organizations.md) | El correo es único en toda la plataforma mientras una persona pertenezca a una sola organización | Aceptada |

## Decisiones posteriores (nacieron como propuestas o encargos; hoy todas aceptadas)

| ADR | Tema | Estado | Se necesita antes de |
| --- | --- | --- | --- |
| [0023](0023-audit-advisory-lock-and-long-transactions.md) | Advisory lock de auditoría y transacciones largas | Aceptada (2026-10-27; `lock_timeout` implementado; p95 medido el 2026-10-28; falta medir con transacciones largas) | Fase 1b (primeras acciones sensibles concurrentes) |
| [0024](0024-audit-retention-vs-revoke-delete.md) | Retención de auditoría frente a `REVOKE DELETE` | Aceptada (2026-11-13; particionado mensual implementado en la migración `0046`; falta el retiro de particiones, `TODO.md` COD-9) | Fase 1c (auditoría con retención) |
| [0042](0042-audit-chain-external-anchoring.md) | Anclaje externo periódico de la cadena de auditoría (antes `TODO.md` F2) | Aceptada (2026-11-13; opción B implementada el 2026-11-04; la verificación del bucket real es la tarea de operación `TODO.md` OPS-2) | Puerta de producción (verificación diaria y R1) |
| [0043](0043-kms-encryption-context-bound-to-organization.md) | Contexto de cifrado del KMS ligado a la organización y control de usos anómalos (antes `TODO.md` F5) | Aceptada (2026-11-13; AWS KMS, opción A) | Prueba contra AWS real (`TODO.md` OPS-4) |
| [0044](0044-identities-and-memberships-model.md) | Modelo de `identities` y `memberships` (antes `TODO.md` C5) | Aceptada (2026-11-13; una persona, una organización) | Sin disparador: la separación queda descartada por decisión de producto |
| [0045](0045-inbound-codes-mail-and-sms.md) | Lectura de códigos entrantes por correo y SMS, compartida por vistas filtradas (encargo del dueño, 2026-10-30; antes `TODO.md` épica T) | Aceptada (2026-11-13; implementada de IC-1 a IC-6 por IMAP; el SMS pasó a v1.1) | Servidor IMAP real (`TODO.md` OPS-8) y revisión legal (DEC-10) antes de operar |
| [0046](0046-first-root-one-time-setup.md) | Alta de la primera organización y su Raíz por un enlace de un solo uso, sin rol privilegiado (encargo del dueño, 2026-11-02) | Aceptada | Al desplegar un entorno nuevo |
| [0047](0047-user-configured-integrations.md) | Integraciones configurables por la persona administradora: alertas de infraestructura por correo y/o Telegram (Raíz) y recepción de SMS por API genérica de consulta (encargo del dueño, 2026-11-03) | Aceptada | Al construir las integraciones |
| [0048](0048-root-transfer-and-emergency-code-reissue.md) | Transferencia de la Raíz con espera de 72 horas y reemisión de los códigos de emergencia | Aceptada | Al transferir la Raíz |
| [0049](0049-compass-visual-system.md) | Sistema visual de Compass: acento latón, dos temas (oscuro y claro) y cristal solo en capas flotantes (encargo del dueño, 2026-11-04) | Aceptada | Al crear o cambiar cualquier pantalla o componente |
| [0050](0050-sso-libraries-evidence-and-saml-conditions.md) | Evidencia sobre `oidc-provider` y `samlify` y condiciones para usar SAML (complementa al 0018) | Aceptada (2026-11-17; spike hecho el 2026-11-18; pendiente solo la consulta a Meta, de la fase 3) | Antes de abrir la fase 2 (SSO) y antes de escribir código SAML en la fase 3 |
| [0051](0051-single-session-across-sso-protocols.md) | Una sola sesión de Compass para OIDC y SAML: revocación en cascada y vidas de token acotadas (decisiones D1 a D4 aceptadas) | Aceptada (2026-11-17; implementada en la fase 2, apagada por defecto con `OIDC_ENABLED`) | Antes de abrir la fase 2 (SSO) |
| [0052](0052-oidc-provider-storage-clients-and-signing-keys.md) | Almacenamiento, clientes y claves de firma del proveedor OIDC (decisiones 1A a 4A) | Aceptada (2026-11-18; implementada en la fase 2, apagada por defecto con `OIDC_ENABLED`) | Al cambiar clientes OIDC o rotar claves de firma |

| [0053](0053-totp-generator-isolation.md) | Aislamiento del generador de TOTP: opciones y recomendación para cumplir el requisito del ADR 0034 (`TODO.md` COD-4, DEC-19) | Aceptada (2026-12-01); la exigencia de producción la reemplaza el ADR 0054 | Antes de empezar COD-4 |
| [0054](0054-totp-codes-in-api-process-again.md) | Los códigos TOTP vuelven a generarse dentro de la API; el generador aparte queda opcional | Aceptada (2026-12-10) | Antes de desplegar o de reactivar el generador aparte |

Las fases indicadas son una recomendación de este registro, no una decisión del plan.

## ADR futuro ya anunciado en el plan

La tabla `identities` separada de `memberships` (una persona en varias organizaciones) quedó descartada: el [ADR 0044](0044-identities-and-memberships-model.md) fija que una persona pertenece a una sola organización. La nota de ADR futuro de la sección "Identidad y organizaciones" del plan queda superada.

## Cómo añadir un ADR

1. Copia [`template.md`](template.md) a `NNNN-slug.md` con el siguiente número libre (slug en inglés, como el resto de nombres de archivo del repositorio).
2. Escribe el estado, la fecha y las secciones. Marca las alternativas inferidas.
3. Añade la fila al índice de este archivo.
4. Si reemplaza a otro, cambia el estado del anterior a "Reemplazada por ADR NNNN" sin reescribir su contenido.
