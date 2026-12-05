---
paths:
  - "TODO.md"
  - "README.md"
  - "docs/**"
  - "odd/**"
  - "site/**"
---

# Documentos de seguimiento y documentación

Quién guarda qué está en `CLAUDE.md` («Dónde está la verdad»). Aquí está cómo se escribe cada uno.

## Reglas comunes

- Español para lectores humanos: lo importante primero, frases cortas, tablas para comparar. `README.md` y `docs/business/` sin código fuente; el `README.md` sí lista comandos de uso y de operación.
- Fechas absolutas `AAAA-MM-DD`; nunca «hoy», «ayer» ni «la semana pasada».
- Tablas compactas (`| a | b |`, separador `| --- |`), editadas a mano: Prettier no formatea Markdown.
- Una afirmación de estado se comprueba en el código antes de escribirla. Si no se pudo comprobar, se dice («según la bitácora», «sin ejecutar»).
- Al cambiar un estado, se busca con `grep` en `docs/`, `odd/`, `README.md` y `site/` la frase vieja y se corrige en el mismo cambio.

## `TODO.md`

- Solo pendientes. Además de «Reglas», «Diferido o descartado» y «Puerta de producción», las secciones de pendientes y sus columnas son fijas: Código (`ID | Qué falta | Área | Puerta | Protegida | Antes | Detalle`), Pruebas (`ID | Qué falta | Área | Puerta | Detalle`), Revisión humana y Operación (`ID | Qué falta | Puerta | Detalle`) y Decisiones del dueño (`ID | Pregunta | Bloquea | Detalle`).
- ID nuevo = prefijo de la sección (`COD`, `PRB`, `REV`, `OPS`, `DEC`) + el número más alto existente + 1. Un ID nunca se reutiliza ni se renumera.
- Al terminar: se borra la fila y, si aparece en «Puerta de producción», también ahí. Al decidirse un `DEC-*`: se borra la fila, la decisión se anota en el ADR o documento ODD que corresponda (o en el cuerpo del commit) y en `docs/handoff.md` §5, y las filas que bloqueaba dejan de citarla.

## `odd/tasks/`

Solo para trabajos que tocan rutas protegidas o traen decisiones de la persona dueña, con nombre `slug-en-ingles.md`. No hay índice. Estructura:

```markdown
# Título del trabajo

**Estado (AAAA-MM-DD):** EN CURSO. Pendiente: COD-n, PRB-n (ver TODO.md).

## Especificación

Cita textual de lo que se pidió, quién lo pidió y cuándo. Si toca rutas protegidas, el encargo y quién lo dio.

## Decisiones

- AAAA-MM-DD: pregunta, opciones, veredicto de cada juez y opción ejecutada (si hubo protocolo de jueces).
```

- Máximo 10 a 15 líneas de especificación. Sin lista de tareas (están en `TODO.md`) ni bitácora paso a paso (está en el cuerpo de los commits).
- Estados de la línea de estado: EN CURSO, PENDIENTE, DIFERIDO o REGISTRO.
- **Se borra** en el mismo commit que cierra su último pendiente, si nada más lo enlaza (documentos, ADR aceptados o comentarios de código y migraciones, que no se reescriben). Si algo lo sigue enlazando, se queda.

## `docs/handoff.md`

§1 solo cambia cuando cambia el estado de una fase, y su columna «Qué falta» cita IDs de `TODO.md` en vez de describir el trabajo. §5 guarda la decisión vigente en una línea y enlaza al ADR o documento con el detalle. Nada de narraciones de avance: eso va en el cuerpo de los commits.

## ADR (`docs/adr/`)

- Se parte de `docs/adr/template.md`; el nombre es `NNNN-slug.md` con el número siguiente, y se agrega su fila al índice `docs/adr/README.md` en el mismo cambio.
- Un ADR aceptado no se reescribe. Un cambio de estado o un dato nuevo se agrega como «**Actualización AAAA-MM-DD:** …» en el encabezado; una decisión distinta es un ADR nuevo que lo reemplaza.

## Estado público

Si cambia el estado de una fase, se actualizan `docs/handoff.md` §1 y la sección «Estado» de `site/index.html`, **una vez al cerrar el lote**. El `README.md` ya no repite el estado: apunta a `handoff.md` §1. Todo texto nuevo o cambiado de `site/index.html` necesita su entrada en el diccionario de `site/i18n.js` (JSON válido, indexado por el texto en español).
