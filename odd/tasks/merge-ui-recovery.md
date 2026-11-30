# Recuperar la interfaz perdida en la unión de `dev` con `main`

**Estado (2026-11-30):** HECHO. El `eyebrow` de `/security` (que quedó fuera por ser ruta protegida) se agregó después, con encargo de la persona dueña; las pruebas de navegador se arreglaron en `e2e-after-merge.md`.

ClickUp: [Recuperar las pantallas y detalles que se perdieron al juntar el nuevo diseño con la versión principal](https://app.clickup.com/t/1dfm34y97t1).

## Especificación

Encargo de la persona dueña (2026-11-30, en el chat): «validar lo que había antes de combinar esas ramas para poder recuperar estas vistas que se han perdido e incluirlas incluso si eres capaz que tengan el mismo diseño O al menos inspirarte en el diseño que se tiene propuesto nuevo». La pérdida no fue intencional (responde DEC-4): de `dev` solo se querían traer los diseños nuevos de algunas pantallas concretas.

Encargo de rutas protegidas para este lote (persona dueña, 2026-11-30, en el chat): restaurar a su versión de `main` previa a la unión `totp-export-panel.tsx`, `inbound-reset-reveal-panel.tsx` y las piezas de `features/auth` (`invitation-summary.tsx`, `recovery-codes-panel.tsx`), sin cambiar su lógica. Autorizado también `pnpm install`.

## Diagnóstico (5f4354f, 2026-11-23)

- No se perdió ninguna ruta ni consulta del backend: las 26 rutas de `main` siguen y la web usa los mismos hooks de datos.
- `main` tenía el rediseño por pantalla del ADR 0049. Al traer `main` a `dev`, los conflictos se resolvieron con el diseño anterior de `dev`; luego `dev` recuperó el tema y el marco de `main`, pero no el pulido de cada pantalla, y la unión final lo llevó a `main`.
- Clasificación: un archivo cambiado en la unión es **pérdida** si ningún commit de diseño de `dev` (sin uniones ni reversiones) lo tocó, y **rediseño intencional** si sí.

## Tareas

- [x] T1 Restaurar desde `5f4354f^1` los archivos perdidos que `dev` no rediseñó (pulido visual de alertas, catálogo, compartidos, códigos entrantes, importación, 2FA, jerarquía, persona y 404, con sus pruebas). Excepción: las piezas del Inicio viejo (`home-summary`, `shortcut-link`, `summary-card`), porque `dev` rehízo el Inicio a propósito con esas mismas cifras.
- [x] T2 Devolver la pestaña «Inventario» de Cuentas (todas las cuentas activas de la organización, solo lectura, permiso `vault.inventory.read`) sobre el diseño actual de Cuentas.
- [x] T3 ~~Devolver la IP de cada sesión~~: no se había perdido (ver L4); solo se agregó su etiqueta para lectores de pantalla.
- [x] T4 Devolver el `eyebrow` del encabezado en las pantallas que `dev` rediseñó (Cuentas, detalle de cuenta, Usuarios, Roles, Sesiones). Seguridad queda en COD-3.
- [x] T5 ~~Recuperar la prueba del selector de idioma~~: no se había perdido; `dev` la movió a `app/app.test.tsx` (ver L5).
- [x] T6 Verificación: tipos, lint, pruebas de la web, build, e2e, validación a 375, 768, 1024 y 1440 px; jueces ciegos sobre las rutas protegidas restauradas.

## Bitácora

- **L1** (2026-11-30): línea base antes de cambiar nada. `pnpm install` y build de dependencias en verde; `@iam/web` typecheck en verde; pruebas de la web 1203 de 1204, falla solo `sso-login-return.test.tsx` (COD-2, ajeno a esta tarea).
- **L2** (2026-11-30): T1. Restaurados 38 archivos desde `5f4354f^1`. Al correr tipos y pruebas, 11 resultaron adaptados por las uniones de `dev` a funciones nuevas (responsable y roles en el directorio, firma de `PersonCell`, pruebas del marco nuevo): se devolvieron a su versión actual y en `person-cell.tsx`, `hierarchy-tree.tsx` y `hierarchy-panel.tsx` se combinó a mano el diseño de `main` (`Avatar`, `RankBadge`, `Card`) con lo de `dev` (correo, `managerName`, `roleNames`). Quedan restaurados 30 archivos de interfaz. Ninguna clave de traducción usada en la web falta en los dos idiomas (comprobado con un script).
- **L3** (2026-11-30): T2. La pestaña «Inventario» la quitó `dev` a propósito («decisión del 2026-11-07», d298cbc); la instrucción de la persona dueña de hoy es más reciente y dice que esas eliminaciones fueron un error, así que se recupera y esa decisión queda revertida. Se monta sobre el diseño actual: tabla estándar con variante `inventory` (sin nivel propio, sin enlace al detalle, sin acciones), búsqueda y, como mejora, filtro por etiqueta con `GET /accounts/inventory/tags`, que el backend ya ofrecía; sin filtros rápidos, que el servidor rechaza en el inventario. No hizo falta tocar el backend. Pruebas nuevas en `accounts.test.tsx` (pestaña oculta sin permiso, solo metadatos, nunca envía `filter`, error 403). Mutación: si el nombre enlaza al detalle en el inventario, falla la prueba.
- **L4** (2026-11-30): T3. La IP de cada sesión sí se muestra en la lista de `dev` (el análisis por claves de texto la dio por perdida porque cambió de clave). Mejora: etiqueta «Dirección IP:» solo para lectores de pantalla.
- **L5** (2026-11-30): T4 y T5. `eyebrow` devuelto en Cuentas, detalle de cuenta, Usuarios (clave `users.eyebrow` recuperada en los dos idiomas), Roles y Sesiones. Seguridad (`features/security`) es ruta protegida fuera del encargo: queda en COD-3. La prueba del selector de idioma ya existe en `app.test.tsx`.
- **L6** (2026-11-30): verificación. `@iam/web`: tipos y lint limpios; pruebas 1205 de 1206, falla solo `sso-login-return.test.tsx` (COD-2, previa); `sso-consent.test.tsx` falló una vez bajo carga y pasa sola (15 de 15). `pnpm build` y `prettier --check` en verde. `pnpm e2e`: 8 fallas y 21 sin correr, **idénticas** sobre el código previo a este trabajo (comparado con `git stash`), así que no las causa esta tarea: quedan en COD-18. Validación visual con Chrome real sobre `pnpm stack`, como Raíz: Cuentas, Inventario, Usuarios, Roles, Sesiones, Alertas, Códigos, Fuentes, Importación y 404 a 375, 768, 1024 y 1440 px, sin desplazamiento horizontal y con su `eyebrow`; capturas revisadas de Inventario, Alertas y Usuarios. `/catalog` responde 404 fuera de desarrollo (esperado). El inicio de sesión en dos pasos funciona a mano, lo que apunta a las pruebas en COD-18.
- **L7** (2026-11-30): rutas protegidas restauradas (`totp-export-panel.tsx`, `inbound-reset-reveal-panel.tsx`, `invitation-summary.tsx`, `recovery-codes-panel.tsx`). Jueces ciegos A y B: APROBADO, sin hallazgos; los dos confirmaron que son idénticas byte a byte a `5f4354f^1` y que el cambio es solo visual. Mutación: anular el ocultado a los 30 s o el enmascarado del restablecimiento hace fallar una prueba de `inbound-resets.test.tsx`; quitar la referencia de foco de la sección no la detecta ninguna prueba (hueco menor de cobertura; `invitation-summary.tsx` no tiene prueba unitaria propia). Los dos jueces notaron como duda, sin defecto, que las tarjetas internas generan `section` sin nombre.
