# Acceso temporal con aprobación (COD-6)

**Estado (2026-12-04):** HECHO. Sin pendientes en TODO.md; se conserva porque `docs/handoff.md` §5 lo enlaza.

## Especificación

Pedido por la persona dueña en el chat del 2026-12-04 (encargo de la fase 1c, ruta protegida: autorización, auditoría, bóveda): «adelante con COD-6», según `docs/business/governance.md` §4 y GO-11 y con las recomendaciones del asistente.

- v1: solicitud con motivo y duración (máximo 8 h por defecto), aprobar o rechazar, compartición con vencimiento al aprobar, vencimiento del registro, auditoría de solicitud, decisión, uso y vencimiento, y pantalla.
- Aprueba quien tiene el permiso `access_request.approve` y MANAGE sobre la cuenta.

## Decisiones

- 2026-12-04, persona dueña (pregunta 6 de governance §9): nadie aprueba su propia solicitud, aunque tenga MANAGE y el permiso.
- 2026-12-04, persona dueña (pregunta 7): al crear una solicitud se avisa a quienes tienen MANAGE sobre la cuenta, por el canal de avisos que ya existe, sin el nombre de la cuenta ni el motivo.
- 2026-12-04, supuesto del asistente (reversible): se pide acceso a una cuenta por su identificador desde la pantalla de solicitudes; ver cómo se encuentra la cuenta en el cuerpo de los commits.
