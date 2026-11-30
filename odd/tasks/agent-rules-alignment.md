# Alinear las reglas de agentes con lo que existe

## Especificación

Encargo de la persona dueña (2026-11-30): «Lo que tú creas correcto, adelante, incluso definir las reglas de CLAUDE.md para que funcione como se espera», tras un diagnóstico de reglas y documentación.

## Tareas

- [x] Versionar en `.claude/agents/` los agentes que exige `CLAUDE.md`: `jd-judge-a`, `jd-judge-b` y `frontend-developer`. No existían en esta máquina.
- [x] Definir en `CLAUDE.md` el protocolo de revisión de código sensible paso a paso y la regla de detenerse si falta una herramienta.
- [x] Fijar el orden de precedencia entre documentos cuando se contradicen.
- [x] Retirar a Jor-El como fuente de encargo de rutas protegidas.
- [x] Corregir datos viejos: estado de la fase 1b en `CLAUDE.md`, índice de ADR (faltaba el 0052), Redis en `handoff.md` J6 y la regla de `git push` en `handoff.md` §2.
- [ ] Fijar por SHA las acciones de `.github/workflows/pages.yml`, como ya hace `ci.yml`. Necesita un comando de red para resolver los SHA: pendiente de autorización.

## Bitácora

- **L1** (2026-11-30, encargo de la persona dueña en el chat): el encargo de rutas protegidas y el levantamiento de paradas solo los da la persona dueña. Jor-El queda limitado a las dudas que admite el protocolo de jueces. Reemplaza la regla del 2026-11-20. Motivo: en un sistema que guardará secretos, un bot no debe poder autorizar cambios en criptografía, identidad o auditoría. En `audit-partitioning.md` (L6) su respuesta llegó a autorizar la edición de una migración. El cambio es reversible si la persona lo pide.
- **L2** (2026-11-30): `~/.claude/scripts/ask-jor-el.sh` y la skill `judgment-day` no existen en esta máquina. El protocolo quedó escrito en `CLAUDE.md` para no depender de ellas.
- **L3** (2026-11-30): los dos jueces tienen lentes distintas para que no fallen igual. A empieza por aislamiento, autorización, auditoría y secretos. B empieza por especificación, corrección y pruebas que de verdad fallen.
