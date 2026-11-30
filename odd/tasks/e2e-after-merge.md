# Pruebas de navegador rotas tras la unión de `dev` con `main`

**Estado (2026-11-30):** HECHO. Pendiente: PRB-7, DEC-18 y COD-1, fuera de este encargo (ver TODO.md).

ClickUp: [Las pruebas automáticas que simulan a una persona en el navegador vuelven a funcionar](https://app.clickup.com/t/1dfm34y987z).

## Especificación

Encargo de la persona dueña (2026-11-30, en el chat): «revisar los e2e, y corregir el código de acuerdo a las fallas o evaluar si el test es incorrecto, pero no complacer u ocultar los detalles». Cubre COD-18 y, por ser el mismo problema, COD-2.

## Diagnóstico

Antes: `pnpm e2e` con 8 fallas y 21 pruebas sin correr, igual sobre el código previo a la recuperación de la interfaz. Las pruebas de navegador también se mezclaron en la unión 5f4354f: `main` las había adaptado a su marco (salida dentro del menú de usuario) y `dev` a sus pantallas (enlaces «People», «Vault» y «Settings», llaves y credenciales en lista, entrada en dos pasos). La unión se quedó con la versión de `dev` también donde la interfaz real es la de `main`, y `dev` no actualizó la versión en español de algunas pruebas.

Además, la mayoría de las fallas eran **en cascada**: las pruebas guardan en memoria del proceso la clave TOTP de la Raíz; cuando una prueba agota su tiempo, Playwright reinicia el proceso, la clave se pierde y las siguientes intentan el primer ingreso de una Raíz que ya está registrada.

## Fallas y decisión

| Falla | Causa | ¿Dónde estaba el error? | Corrección |
| --- | --- | --- | --- |
| `identity`: «Sign out» no visible | La salida vive en el menú de usuario (así desde `main`); la prueba buscaba un botón suelto | Prueba | Se recupera el ayudante `signOut` de `main`, que abre el menú; usado en `identity` y `reauth-passkey` |
| `wcag`: `label-content-name-mismatch` (grave) en el selector de idioma, en «Iniciar sesión» y «Usuarios» | El botón muestra «EN» y su nombre accesible era «English (US)»: WCAG 2.5.3 exige el texto visible como palabra dentro del nombre. El comentario del código decía que cumplía; axe en Chrome real dice que no | **Aplicación** | Nombre accesible «EN English (US)» / «ES Español (México)»; pruebas unitarias actualizadas y con la regla comprobada |
| `responsive`: controles de 28 px en el Inicio (375 px) y en SSO (768 y 812 px) | Los botones ES y EN medían 28 px. La regla escrita pide 40 px solo bajo `md`, pero la prueba de SSO (de `main`) también lo exige en tableta y teléfono horizontal, que siguen siendo táctiles; en `main` pasaba porque la barra tenía controles de 40 px | **Aplicación** | Los botones miden 40 px a cualquier ancho, como el selector de tema vecino. No se relajó la prueba |
| `responsive` (anónimo): «Switch to Español (México)» no existe | Selector del selector de idioma anterior | Prueba | Nombre actual |
| `wcag` (es-MX): enlaces «Cuentas» y «Seguridad» no existen | Hoy se llaman «Bóveda» y «Configuración»; `dev` solo actualizó la versión en inglés | Prueba | Nombres actuales |
| `responsive`: el cajón buscaba el enlace «Accounts» | Hoy se llama «Vault» | Prueba | Nombre actual |
| `vault`, `vault-import`, `reauth-passkey` y parte de `wcag` y `responsive` | En cascada (ver Diagnóstico); pasan solas y en la corrida completa | — | Ninguna; la fragilidad queda en PRB-7 |
| Unitaria `sso-login-return` (COD-2) | No pasaba por el paso «Continuar» del inicio de sesión en dos pasos | Prueba | Se trae el arreglo de a4bd724 (rama `dev`), que solo agrega ese clic |

## Bitácora

- **L1** (2026-11-30): cada archivo de prueba corrido por separado para separar fallas de origen y fallas en cascada. `identity` 10 de 10 tras recuperar `signOut`; `reauth-passkey` 1 de 1, `vault` 4 de 4 y `vault-import` 6 de 6 sin cambios (eran cascada). `responsive` y `wcag` mostraron las dos fallas reales de la aplicación.
- **L2** (2026-11-30): resultado. `pnpm e2e` completo: **32 de 32**. Web: tipos y lint de `@iam/web` y `@iam/e2e` limpios; pruebas unitarias **1206 de 1206** (incluida `sso-login-return`). Validación visual de la barra superior en los dos temas a 375 y 1440 px: el selector de 40 px queda alineado con el botón de tema.
- **L3** (2026-11-30): sin corregir, a propósito: la clave TOTP de la Raíz en memoria del proceso hace que un solo tiempo agotado tumbe a las siguientes pruebas con mensajes engañosos («Change your password» no encontrado). Se registra como PRB-7 en vez de parcharlo, porque guardar la clave en disco entre corridas arriesgaría usar la de una pila anterior.
- **L4** (2026-11-30): corrida completa `pnpm test` para dejar el estado real. Web, UI, contratos e i18n en verde. Fallas y decisión:
  - `@iam/api` `identity.e2e`: esperaba que el Administrador tuviera «todos los permisos menos uno». Desde el ADR 0047 (2026-11-03) hay dos exclusivos de la Raíz (`org.settings` y `alerts.infra.manage`). **Prueba** desactualizada: ahora calcula lo esperado desde `PERMISSION_CEILING` y fija aparte que el Administrador no tiene `alerts.infra.manage`.
  - `@iam/api` `vault-account-search`: pedía que un Operador archivara una cuenta. `account.archive` tiene techo de Líder desde el 2026-10-27 (`docs/business/permissions-and-sharing.md`); el 403 es correcto. **Prueba** mal escrita en `dev` (70df8c5), que no corría las pruebas de la API: ahora archiva el Administrador.
  - `@iam/api` matriz de autorización: 14 rutas sin declarar (no 12, como decía COD-1: faltaban las 3 de salud de credenciales). Ruta protegida fuera de este encargo: queda en COD-1.
  - `@iam/db` latencia de auditoría: (a) «too many clients already»: los dos archivos de latencia abren 50 conexiones cada uno contra un solo contenedor con el límite por defecto de 100. **Entorno de prueba**: `max_connections` del contenedor de pruebas a 300. (b) Con eso, la prueba mixta agotaba el `lock_timeout` solo dentro de la suite completa, al medir con la máquina saturada. **Entorno de prueba**: las pruebas de latencia van en un proyecto aparte de Vitest, con su contenedor, de una en una y después de las demás (`sequence.groupOrder`). (c) Aun aislada, 2 de 6 corridas tienen p95 de 1015 y 1018 ms contra el umbral de 1000 ms. No se cambió el umbral ni la carga, que salen del ADR 0023: queda como DEC-18.
  - Error propio corregido en el camino: supuse que cada baja bloquea la fila de la persona afectada y cambié la prueba mixta para que cada escritor largo bloqueara una fila distinta; falló 5 de 5 con p95 más alto. Al revisar la API, `DeactivateUser` toma el bloqueo consultivo de jerarquía de toda la organización, así que las bajas sí se encolan como modelaba la prueba original. Se revirtió ese cambio por completo.
