# Trabajos (`odd/tasks/`)

Cada documento guarda el detalle de un trabajo grande: lo pedido (citado), las tareas y la bitácora. El estado vigente del proyecto está en [`docs/handoff.md`](../../docs/handoff.md) §1 y lo que falta, con su ID, en [`TODO.md`](../../TODO.md); aquí solo se enlaza.

**Mantenimiento.** Al terminar un pendiente se borra su fila de `TODO.md` y se anota en la bitácora del documento que corresponde, junto con su línea de estado (debajo del título) y la fila de esta tabla. Las bitácoras no se reescriben: son historia. Si algo de una bitácora quedó superado, manda la línea de estado.

Estados: **HECHO** (construido; puede quedar revisión, pruebas u operación con ID), **EN CURSO** (una parte construida y otra pendiente), **PENDIENTE** (sin empezar), **DIFERIDO** (no se trabaja hasta que se cumpla su condición) y **REGISTRO** (solo registra decisiones o trabajo de apoyo).

Estado verificado contra el código el 2026-11-30.

| Documento | Trabajo | Estado | Pendiente (IDs de `TODO.md`) |
| --- | --- | --- | --- |
| [account-tags.md](account-tags.md) | Etiquetas de cuentas: verlas, filtrar y sugerirlas | HECHO | PRB-1, PRB-2, REV-1 |
| [adopt-main-ui.md](adopt-main-ui.md) | Llevar a `dev` la interfaz de `main` | EN CURSO | COD-3 |
| [merge-ui-recovery.md](merge-ui-recovery.md) | Recuperar la interfaz perdida en la unión de `dev` con `main` | HECHO | COD-3 (solo `/security`) |
| [e2e-after-merge.md](e2e-after-merge.md) | Pruebas de navegador rotas tras la unión | HECHO | PRB-7 |
| [agent-rules-alignment.md](agent-rules-alignment.md) | Reglas de agentes y precedencia entre documentos | REGISTRO | Fijar por SHA las acciones de `pages.yml` (OPS-12) |
| [audit-partitioning.md](audit-partitioning.md) | Particionado mensual de la auditoría | HECHO | COD-9, OPS-1, OPS-7, REV-1 |
| [credential-health.md](credential-health.md) | Salud de credenciales | HECHO | PRB-5, REV-1 |
| [docs-inbound-sync.md](docs-inbound-sync.md) | Documentación tras los códigos entrantes | HECHO | — |
| [e2e-import-specs.md](e2e-import-specs.md) | e2e de importaciones y de reautenticación con passkey | EN CURSO | PRB-1 |
| [first-root-setup.md](first-root-setup.md) | Alta de la primera Raíz por enlace único | HECHO | PRB-2, PRB-3, OPS-7, REV-1 |
| [groups.md](groups.md) | Grupos y compartir con grupos | HECHO | PRB-2, REV-1 |
| [inbound-codes.md](inbound-codes.md) | Códigos entrantes por correo (IMAP) | HECHO | OPS-8, OPS-9, DEC-1, DEC-10, REV-1. SMS diferido a v1.1 |
| [inbound-mail-delete.md](inbound-mail-delete.md) | Borrado y vista previa del correo a petición | HECHO | COD-1, PRB-2, PRB-3, OPS-8, DEC-10, REV-1, REV-2 |
| [integrations.md](integrations.md) | Integraciones: Telegram y SMS | EN CURSO | COD-7, PRB-6, REV-2, REV-3. SMS diferido a v1.1 |
| [invitation-link.md](invitation-link.md) | Enlace de invitación visible para quien invita | HECHO | PRB-2, PRB-6, REV-1 |
| [offboarding.md](offboarding.md) | Bajas: qué pasa con las cuentas de quien se va | EN CURSO | COD-8, PRB-2, REV-1, DEC-14 |
| [outbox-hardening.md](outbox-hardening.md) | Endurecimiento del outbox | HECHO | DEC-9, OPS-1 |
| [owner-decisions-2026-11-04.md](owner-decisions-2026-11-04.md) | Decisiones del dueño del 2026-11-04 | REGISTRO | COD-8, COD-9, OPS-2, DEC-14, REV-3 |
| [phase-0-foundations.md](phase-0-foundations.md) | Fase 0: fundaciones | HECHO | OPS-11 |
| [phase-1a-closure.md](phase-1a-closure.md) | Cierre de la fase 1a | HECHO | COD-10, OPS-11 |
| [phase-1a-identity.md](phase-1a-identity.md) | Fase 1a: identidad | HECHO | PRB-2, REV-1, OPS-11 |
| [phase-1b-vault.md](phase-1b-vault.md) | Fase 1b: bóveda y segundo factor | HECHO | COD-4, PRB-2, PRB-5, REV-1, DEC-9 |
| [phase-1b-worker.md](phase-1b-worker.md) | Publicador del outbox y sus manejadores | HECHO | DEC-9, DEC-13, OPS-1, REV-1 |
| [phase-2-oidc-sso.md](phase-2-oidc-sso.md) | Fase 2: Compass como proveedor OIDC (apagado por defecto) | HECHO | COD-11, DEC-11, PRB-2, PRB-4, PRB-6, REV-1, REV-2, OPS-10 |
| [rank-change-roles.md](rank-change-roles.md) | Cambio de rango: roles, protecciones y aviso | HECHO | REV-1, DEC-7 |
| [restore-version-permission.md](restore-version-permission.md) | Permiso propio para restaurar una versión | HECHO | PRB-5, OPS-7, REV-1 |
| [roles-and-special-permissions.md](roles-and-special-permissions.md) | Roles y permisos especiales por persona | HECHO | PRB-1, PRB-2, COD-13, REV-1 |
| [root-recovery.md](root-recovery.md) | Recuperación de la Raíz por dos custodios | HECHO | OPS-6, REV-1 |
| [security-notices.md](security-notices.md) | Avisos de seguridad a la persona | EN CURSO | DEC-6, REV-1 |
| [smtp-mail-settings.md](smtp-mail-settings.md) | SMTP por organización desde la web | HECHO | COD-1, REV-1, REV-2 |
| [system-settings.md](system-settings.md) | Ajustes del sistema en la base de datos | DIFERIDO | — |
| [team-roles-and-manager.md](team-roles-and-manager.md) | Roles, responsable y estado en Equipo | HECHO | REV-1 |
| [totp-confirm-limit.md](totp-confirm-limit.md) | Límite de intentos al confirmar el 2FA | HECHO | REV-1, DEC-9 |
| [ui-redesign.md](ui-redesign.md) | Rediseño de la interfaz | EN CURSO | COD-3, PRB-1, REV-2 |
| [vault-search.md](vault-search.md) | Búsqueda, antigüedad y vistas guardadas (B6) | HECHO | PRB-2, PRB-5, REV-1, DEC-9 |

Pendientes de `TODO.md` sin documento propio todavía: COD-5 (pantalla y API de auditoría), COD-6 (acceso temporal), COD-12 (lint de accesibilidad y textos literales), COD-14 (acceso de emergencia), COD-15 (restablecer factores por el responsable), COD-16 (verificador del ancla), COD-17 (invalidar una versión de clave de datos) y la mayoría de `OPS-*`. Al empezar uno de ellos se crea aquí su documento.
