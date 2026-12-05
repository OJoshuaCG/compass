# B6: búsqueda de cuentas, indicador de antigüedad de la contraseña y vistas guardadas

**Estado (2026-11-30):** HECHO (2026-11-13): T1 a T6. Pendiente: PRB-2 (e2e de búsqueda, vistas guardadas y etiquetas), REV-1, DEC-9 (texto de búsqueda de las vistas guardado en claro; filtro «Sin 2FA») (ver TODO.md).

Ruta protegida (bóveda, índice ciego, migración con aislamiento por filas): el dueño asignó el trabajo ("lleva a cabo todo lo necesario y puedes continuar tarea tras tarea pendiente relacionada a ella"). Requiere jueces ciegos y prueba de mutación. Rama: `main` (sin ramas nuevas). Pruebas: solo por `test-runner`.

## Especificación

Pedido original de B6 (`odd/tasks/phase-1b-vault.md`, S8): "Búsqueda por nombre visible, handle, plataforma, etiquetas y grupo, siempre filtrada por acceso efectivo en SQL; búsqueda exacta del usuario de la plataforma por índice ciego; vistas guardadas ("Mis cuentas", "Sin 2FA", "Por rotar")".

Decisión del dueño sobre «Por rotar» (2026-11-02), textual: "No es necesario notificar una rotacion, es invasivo, lo que podriamos tener es una columna de cuando fue su ultimo cambio, e irlo coloreando, o un indicador, solo un circulo de color, indicando si requiere cambio o no, por ejemplo, tipo semaforo, rojo que sigue vigente, amarillo que ya paso mas de 60 dias, y rojo si paso mas de 90 dias. Pero forzarlo o indicarle que la cambie, no lo veo viable".

Reglas:

1. Toda búsqueda y todo filtro se resuelven en SQL sobre `effective_access`; nunca se cargan cuentas ajenas para descartarlas.
2. La lista de cuentas muestra una columna «Último cambio» con la fecha relativa y un círculo de color. Es **solo informativa**: no hay correos, avisos, banners ni bloqueos que obliguen a cambiar la contraseña.
3. Semáforo (supuesto: «rojo que sigue vigente» era **verde**): verde hasta 60 días; amarillo de más de 60 hasta 90 días; rojo de más de 90 días. Los umbrales son constantes de la API, no configuración, y la API entrega el estado ya calculado para que la web no duplique la regla.
4. Una cuenta con varias credenciales toma el estado de la **más antigua** (supuesto). Sin credenciales, el círculo es neutro. La fecha de una credencial es `last_rotated_at` y, si nunca se rotó, la de su creación (supuesto).
5. El color nunca es la única señal: el círculo lleva texto accesible y el texto visible es la fecha relativa; la fecha exacta va en la ayuda contextual.
6. Búsqueda exacta por usuario de la plataforma con el índice ciego (`credential_secrets.blind_index`); el sistema no guarda ni registra el usuario en claro.
7. Vistas guardadas por persona (propias, no compartidas), con la migración 0028 (sin aplicar: las migraciones se aplican en otra fase).
8. El inventario (`vault.inventory.read`) solo admite búsqueda de texto: no lee credenciales, así que su estado de antigüedad es `unknown` y `lastChangedAt` es `null`. Pedir un filtro rápido ahí responde 422 en lugar de ignorarse. Decisión por seguridad tras los dos jueces: el inventario es «solo metadatos» y quien lo lee no accede a las cuentas.

## Decisiones de diseño (UX)

- Búsqueda en un solo campo arriba de la tabla, con espera corta al teclear y el texto en la URL; filtros rápidos como fichas («Todas», «Por revisar» = amarillo y rojo, «Sin 2FA»); «Guardar vista» como acción secundaria.
- El indicador va en la tabla estándar, sin ventanas emergentes ni avisos nuevos.

## Tareas

- [x] T1. Búsqueda de texto en SQL con acceso efectivo (API, contratos, repositorio, pruebas). Evidencia: `vault-account-search.e2e.test.ts` 14/14; mutación del escape de `_` y mutación de la unión de acceso (SQL válido) detectadas.
- [x] T2. Estado de antigüedad por cuenta (API) y filtros «Por revisar» y «Sin 2FA». Evidencia: `password-age.test.ts` y las pruebas de la API; paginación con cursor y filtro (12 cuentas, 2 páginas).
- [x] T3. Web: campo de búsqueda, fichas de filtro y columna «Último cambio» con círculo (es-MX y en-US, accesibilidad). Evidencia: `accounts.test.tsx` y `use-table-query.test.tsx` en verde (iteración 1: 58/58 con directory; iteración 2 pendiente de cierre); typecheck y lint web en verde. Decisión: búsqueda y filtro viven en memoria (la pantalla ya guarda la pestaña en memoria y su ruta no tiene parámetros de búsqueda), no en la URL.
- [x] T4. Búsqueda exacta por usuario con índice ciego (ruta protegida). Hecha 2026-11-13: `vault-account-search.e2e.test.ts` y `vault-accounts.e2e.test.ts` 35 de 35; con mutación (`or true` en la comparación) fallan 4 de 18 y el archivo se restauró. Semántica: coincidencia exacta, distingue mayúsculas, solo sobre cuentas accesibles. El plan de ejecución se midió y se probó el 2026-11-30 (`db/tests/blind-index-plan.test.ts`): el hallazgo exacto usa el índice (0,04 ms con 20 000 credenciales), pero la consulta completa de «Mis cuentas» NO lo usa y recorre `credential_secrets` (unos 28 ms con 20 000; lineal, aceptable al tamaño previsto).
- [x] T5. Vistas guardadas (migración 0036, API y web). Hecha 2026-11-13: `saved-account-views.e2e.test.ts` 10 de 10, web `saved-views.test.tsx`, `accounts.test.tsx` y paridad de i18n 69 de 69, matriz de autorización con las 3 rutas.
- [x] T6. Jueces ciegos, mutación deliberada, documentación. Hecha 2026-11-13 (ver bitácora).

## Bitácora

- L1 (2026-11-02): "ADelante, lleva a cabo todo lo necesario y puedes continuar tarea tras tarea pendiente relacionada a ella".
- L2 (2026-11-02): decisión del dueño sobre el semáforo (texto en la especificación). Pidió pensar mucho la UI/UX y lo más común entre las personas.
- L3 (2026-11-02): jueces ciegos A y B sobre T1+T2. Ambos confirmaron: el inventario exponía antigüedad y 2FA de cuentas sin acceso (corregido, regla 8); y pruebas de autorización débiles (se añadieron cuenta compartida frente a privada, compartición revocada, cursor con filtros, 403 sin permiso de inventario). Corregido también el doble `clock.now()` (un solo instante). Pendiente de decisión de negocio: el filtro «Sin 2FA» no distingue el tipo de credencial (`password`, `password_totp`, `totp_only`) y el mínimo de antigüedad incluye `totp_only`. Las pruebas de autorización de este bloque necesitan revisión humana.
- L4 (2026-11-02): mutaciones deliberadas. A (sin escapar `_`): falla «treats % and _ literally». B (quitar parámetro del usuario): rompió el SQL con 500, no sirve como evidencia. B2 (`ea.user_id = $1 or true`): fallan 4 pruebas de aislamiento con fuga real de cuentas ajenas. Original restaurado y verificado idéntico.
- 2026-11-13 (revisión ciega de T4): sin fugas de acceso, de aislamiento ni inyección. Confirmado por ambos jueces y corregido: un fallo de clave al calcular el índice se tragaba y la lista salía incompleta; ahora falla cerrada. Pruebas añadidas: cuenta de control en el inventario; usuario reemplazado, credencial archivada y cuenta archivada. `vault-account-search` y `vault-accounts` 36 de 36.
  - Límites documentados, sin corregir: el texto de búsqueda se recorta en el contrato (`safeText`), así que un usuario guardado con espacios al borde no se encuentra; la consulta de versiones de clave se paga en cada búsqueda y el `exists` no usa el índice ciego (medido el 2026-11-30: unos 28 ms con 20 000 credenciales).
  - Sin prueba: versiones de clave coexistentes (la llave foránea a `data_keys` impide simularlas por SQL), caso entre organizaciones y fallo de `blindIndex`.
- 2026-11-13 (mapa de T5, sin código todavía): modelo de migración `0034_alert_settings.sql` (cabecera con decisiones, `comment on`, RLS por organización, `grant` por columnas); modelo de módulo por persona: `passkeys` (caso de uso, puerto, almacén, controlador, cableado en `container.ts` y `app.module.ts`). Las políticas de aislamiento solo filtran por organización; el aislamiento por persona va en el SQL (`where user_id = $actor`).
  - Contrato reutilizable: `accountListQuerySchema` (`q`, `filter`) en `packages/contracts/src/accounts.ts`; una vista guardada es `{name, q?, filter?}`. Pantalla: `my-accounts-panel.tsx`, `use-account-list-table.ts`, `accounts-toolbar.tsx`; textos en `packages/i18n/src/locales/{es-MX,en-US}/accounts.json` con paridad comprobada.
  - Supuestos míos, conservadores, por confirmar (los documentos no los fijan): máximo 10 vistas por persona (patrón de `MAX_PASSKEYS`); nombre único por persona, sin distinguir mayúsculas; las vistas de una persona dada de baja se borran con ella (pregunta abierta n.º 6 de `docs/business/vault.md`); sin permiso nuevo (son preferencias propias); borrar la fila es aceptable porque una vista no es dato de auditoría, pero se audita la creación y el borrado.
- 2026-11-13 (revisión ciega de T5): sin fuga entre personas ni entre organizaciones, sin filtración en errores. Confirmado por ambos jueces y corregido: el máximo de 10 se podía rebasar con altas simultáneas (contar e insertar sin candado); ahora `lockUser` toma `pg_advisory_xact_lock` por persona. Pruebas añadidas: altas concurrentes, 401 sin sesión en las tres rutas, y la constante del máximo se importa del contrato.
  - Mutación deliberada: quitar `and user_id = $2` en `deleteOwned` hace fallar «never lists or deletes the views of another person» (esperaba 404, recibió 204); 9 de 10 pasan. Archivo restaurado, hash idéntico.
  - Sin corregir: no hay prueba con una segunda organización; la prueba «keeps the account list behind effective access» no aplica una vista guardada; las vistas de una persona dada de baja se conservan y la llave foránea a `users` bloquearía borrar al usuario (sin comprobar si la baja borra usuarios); el orden por `lower(name)` depende de la collation.
  - Decisión mía, por confirmar con el dueño: el texto de búsqueda de una vista se guarda en claro (puede ser un usuario de la plataforma). Supuesto corregido: las vistas de una baja NO se borran con ella; se conservan y nadie más las ve.
  - Las pruebas de aislamiento de `saved-account-views.e2e.test.ts` necesitan revisión humana (`SENSIBLE`).
