# Trabajos con encargo (`odd/tasks/`)

Aquí solo viven los trabajos que necesitan dejar rastro de **lo que la persona dueña pidió o decidió**: un encargo sobre rutas protegidas, una decisión con jueces o un plan de varias partes. Lo que se hizo paso a paso está en el cuerpo de los commits; el estado de las fases, en [`docs/handoff.md`](../../docs/handoff.md) §1; lo que falta, en [`TODO.md`](../../TODO.md).

**Mantenimiento.**

- Un documento nuevo solo si el trabajo toca rutas protegidas o trae decisiones. Estructura en `.claude/rules/tracking-docs.md`.
- Al cerrar el último pendiente de un documento y quedar sin enlaces entrantes (de otros documentos, ADR o comentarios de código), se **borra el documento en el mismo commit**. Git conserva la historia.
- Si algo lo sigue enlazando (por ejemplo un ADR aceptado o una migración ya aplicada, que no se reescriben), se queda hasta que eso cambie.
- No hay índice con estados: `ls odd/tasks/` y la línea de estado de cada documento bastan.
