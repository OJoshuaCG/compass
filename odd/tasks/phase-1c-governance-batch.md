# Cierre de la fase 1c: auditoría, bajas, particiones y ancla

**Estado (2026-12-01):** EN CURSO. Pendiente: COD-8, COD-9 y los pendientes nuevos de COD-5 y COD-16 (COD-19, COD-20, COD-21, PRB-7, DEC-20; ver TODO.md).

ClickUp: [Consulta real de la bitácora de auditoría](https://app.clickup.com/t/1dfm34y9hpk) y [Verificación diaria de la copia inmutable](https://app.clickup.com/t/1dfm34y9mj7).

## Especificación

Encargo de la persona dueña (2026-11-30, en el chat, tras ver la lista de pendientes con COD-5, COD-8, COD-9, COD-16 y COD-18 en rutas protegidas): «Te doy autorización de llevar a cabo las tareas que será tu alcance y a tomar las decisiones adecuadas e idóneas al proyecto para llevar a cabo el código necesario».

- Alcance: COD-5 (lectura de auditoría y pantalla real), COD-8 (huecos de las bajas), COD-9 (retiro de particiones), COD-16 (verificador del ancla) y COD-18 (comentario de `system-roles.ts`). Rutas protegidas autorizadas para este lote: `modules/audit/`, `modules/directory/` en lo de bajas, `modules/maintenance/`, `db/migrations/` (solo migraciones nuevas), `authorization-matrix.e2e.test.ts` y `system-roles.ts`.
- La autorización no levanta ninguna parada de `CLAUDE.md` («Autonomía»): dependencias nuevas, red, producción, migraciones ya aplicadas y decisiones `DEC-*` abiertas siguen yendo a la persona dueña.

## Decisiones

- 2026-11-30, COD-5: qué es «su ámbito» para `audit.read_scope`. La primera versión (solo personas) la rechazaron los dos jueces ciegos por quedarse corta frente a governance §1.3 («subárbol y sus propios recursos»). Se ejecutó la lectura que ya está en los documentos: «gestor de la cuenta» es quien tiene nivel MANAGE (governance §2). El ámbito es: lo que hizo la persona o su subárbol, lo hecho sobre ellos y lo hecho sobre las cuentas (y sus credenciales) y fuentes o vistas de correo que la persona gestiona, solo las suyas y no las de su subárbol. Más amplio sería dar a un Líder los eventos de recursos de otros; más estrecho incumple el documento. Reversible sin migración.
- 2026-11-30, COD-5: el nombre de cuentas y credenciales solo se resuelve para quien tiene `audit.read_all`; quien lee su ámbito puede no tener acceso a esa cuenta. El resumen de la cadena (último hash) también es solo de `audit.read_all`.
- 2026-11-30, COD-5: leer la auditoría no escribe un evento por consulta (ruido que desplaza lo importante); las negaciones sí se auditan. La exportación a CSV y la línea de tiempo por persona, cuenta y credencial (governance §1.3) quedan como pendientes nuevos, porque la exportación sí saca datos y necesita su propia decisión sobre reautenticación y motivo.
- 2026-12-01, COD-16: el verificador revisa **todos** los manifiestos y no una ventana reciente (los dos jueces de la ronda 2 mostraron que quien publica manifiestos nuevos y coherentes decide qué queda fuera de una ventana). Recalcula el hash del manifiesto con la fórmula de la base (el bucket está versionado: sin recalcularlo, volver a publicar la misma clave pasa inadvertido). Un manifiesto publicado sin confirmar (caso previsto por el ADR 0042) se tolera si su estructura lo demuestra y se cuenta aparte; si no, el cron fallaría dos años por un objeto que no se puede borrar. Todo lo que no se pudo cerrar (marcadores de borrado) queda como COD-21.
