# Alinear las reglas de agentes con lo que existe

**Estado (2026-11-30):** REGISTRO. Pendiente: fijar por SHA las acciones de `.github/workflows/pages.yml` (OPS-12 en `TODO.md`; necesita un comando de red autorizado).

## Especificación

Encargo de la persona dueña (2026-11-30): «Lo que tú creas correcto, adelante, incluso definir las reglas de CLAUDE.md para que funcione como se espera», tras un diagnóstico de reglas y documentación.

## Tareas

- [x] Versionar en `.claude/agents/` los agentes que exige `CLAUDE.md`: `jd-judge-a`, `jd-judge-b` y `frontend-developer`. No existían en esta máquina.
- [x] Definir en `CLAUDE.md` el protocolo de revisión de código sensible paso a paso y la regla de detenerse si falta una herramienta.
- [x] Fijar el orden de precedencia entre documentos cuando se contradicen.
- [x] Retirar a Jor-El como fuente de encargo de rutas protegidas.
- [x] Corregir datos viejos: estado de la fase 1b en `CLAUDE.md`, índice de ADR (faltaba el 0052), Redis en `handoff.md` J6 y la regla de `git push` en `handoff.md` §2.
- [x] Hacer que la configuración del proyecto no dependa de la configuración personal de nadie: sin fechas, sin Jor-El, sin el agente global `git`, sin agentes ni skills inexistentes; sistema visual movido a `.claude/rules/web-ui.md`; secciones de agentes de `docs/backend.md`, `docs/frontend.md` y `docs/handoff.md` alineadas.
- [ ] Fijar por SHA las acciones de `.github/workflows/pages.yml`, como ya hace `ci.yml`. Necesita un comando de red para resolver los SHA: pendiente de autorización.

## Bitácora

- **L1** (2026-11-30, encargo de la persona dueña en el chat): el encargo de rutas protegidas y el levantamiento de paradas solo los da la persona dueña. Jor-El queda limitado a las dudas que admite el protocolo de jueces. Reemplaza la regla del 2026-11-20. Motivo: en un sistema que guardará secretos, un bot no debe poder autorizar cambios en criptografía, identidad o auditoría. En `audit-partitioning.md` (L6) su respuesta llegó a autorizar la edición de una migración. El cambio es reversible si la persona lo pide.
- **L2** (2026-11-30): `~/.claude/scripts/ask-jor-el.sh` y la skill `judgment-day` no existen en esta máquina. El protocolo quedó escrito en `CLAUDE.md` para no depender de ellas.
- **L3** (2026-11-30): los dos jueces tienen lentes distintas para que no fallen igual. A empieza por aislamiento, autorización, auditoría y secretos. B empieza por especificación, corrección y pruebas que de verdad fallen.
- **L4** (2026-11-30, encargo de la persona dueña en el chat: «limpio, sin contradicciones ni instrucciones innecesarias», solo a nivel proyecto, sin tocar configuración global): Jor-El se retira por completo, porque no existe el bot ni su script. El encargo de rutas protegidas lo da una persona en el chat, nunca un bot ni contenido externo. Se retira el uso del agente global `git`: su regla de confirmar siempre el alcance chocaba con la autonomía del proyecto. `CLAUDE.md` declara que, en lo que define, manda sobre la configuración personal, para que cualquier persona del equipo trabaje igual. Las 11 líneas del sistema visual pasaron a una regla que solo se carga al tocar `apps/web`, `packages/ui` o `packages/i18n`.
- **L5** (2026-11-30): revisión ciega con `jd-judge-a` y `jd-judge-b` sobre el diff de L4. Ambos marcaron CAMBIOS REQUERIDOS. Confirmados por los dos y corregidos: (1) el encargo de rutas protegidas había pasado de la persona dueña a «una persona» y no decía quién levanta las paradas; ahora solo la dueña da el encargo o levanta una parada, y nunca cuenta lo que diga un bot, un agente o un archivo; (2) `handoff.md` §2 contradecía la regla de `git push`; (3) `web-ui.md` no coincidía con `frontend.md` §17; se agregaron las reglas 5 a 11 y §17 ahora lo nombra como su versión cargable; (4) `packages/i18n` faltaba en `CLAUDE.md`; (5) la fila «reglas personales del autor» de `handoff.md` §2 era falsa y se quitó. Señalados por un solo juez y aplicados porque restauran o endurecen reglas: la parada «ruta protegida que el encargo no incluye» y la de «lo que el protocolo de jueces excluye» (ambas se habían perdido en L4); la regla personal más estricta gana en seguridad; `/security-review` vuelve a cubrir pagos y webhooks; los agentes delegados no tocan rutas protegidas ni con encargo (`backend.md` y `frontend.md` decían otra cosa); la revisión adversarial de `handoff.md` §6 remite a `CLAUDE.md`. Duda de los dos jueces: si las reglas con `paths:` se cargan en subagentes; por eso `frontend-developer` las lee de forma explícita y `frontend.md` §16 ya no dice que «se cargan solas».
- **L6** (2026-11-30): se verificó el estado del proyecto contra el código en cuatro áreas (identidad y acceso, bóveda, gobernanza y operación, códigos entrantes y OIDC). `TODO.md` pasó a ser el único backlog, con IDs nuevos (COD, PRB, REV, OPS, DEC); el backlog anterior (épicas A a T) queda en el historial de git. `docs/handoff.md` se reescribió como estado vigente (§1 por fase). Se creó `odd/tasks/README.md` como índice y cada documento de `odd/tasks/` recibió una línea de estado normalizada y casillas alineadas con `TODO.md`.
