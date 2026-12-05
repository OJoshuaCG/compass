# Adoptar en dev la interfaz de main (ADR 0049) sin perder lo propio de dev

**Estado (2026-11-30):** HECHO. T1 a T3 hechas; `dev` se unió a `main` el 2026-11-23 (5f4354f). T4 se completó el 2026-11-30 en `merge-ui-recovery.md`. Nada pendiente.

Objetivo: llevar a `dev` el sistema visual de `main` (latón, temas oscuro y claro, barra superior de cristal) por capas, conservando las funciones que solo tiene `dev`: editor de roles a pantalla completa, etiquetas de cuentas, logotipos de plataformas, vista previa de auditoría, pantalla de credenciales y menú ocultable. Rama: `dev`. Un commit por paso.

## Specs

- S1. «quiero adoptar la interfaz de main, pero sin romper dev, que puedo ir integrando?» (2026-11-07).
- S2. «procede con 1 y 2» (2026-11-07): paso 1, colores y temas; paso 2, marco de la aplicación (barra superior con marca, idioma, tema y menú de usuario; menú lateral por grupos), conservando las pestañas por sección y el menú ocultable de `dev`.
- S4. «procede paso 3, para el inicio opcion c» (2026-11-07): componentes compartidos de main; el Inicio del paso 4 mostrará el resumen de main arriba y los pendientes de atención de dev abajo.
- S3. Fuera de este lote: paso 3 (componentes compartidos) y paso 4 (pantallas una por una). Las pantallas de revelación y segundo factor son rutas protegidas y necesitan encargo aparte.

## Tasks

| ID | Specs | Ruta | Estado | Commit |
| --- | --- | --- | --- | --- |
| T1 Colores y temas: `tokens.css` y `tokens.test.ts` de main, módulo de tema y selector, fuente Space Grotesk, pantallas de acceso con el tema activo | S2 | inline | hecho: 953 pruebas web y 78 de ui verdes, tipos y lint limpios; capturas de la pantalla de acceso en los dos temas revisadas | ver `git log` |
| T2 Marco: barra superior de cristal con marca, idioma, tema y menú de usuario; menú lateral por grupos; pestañas por sección sobre el contenido | S2 | inline | hecho: 957 pruebas web y 90 de ui verdes (barra superior, menú de usuario, grupos, AppShell), tipos y lint limpios; captura de acceso revisada; la pantalla autenticada no se pudo capturar (la Raíz local tiene TOTP propio) | ver `git log` |
| T3 Componentes compartidos de main: insignia (punto, tono info), insignia de estado, botón, campo, selector, aviso, diálogo y confirmación con cristal, estado vacío, aviso emergente, tabla, paginación, encabezado ordenable, medidor, `PageHeader` con `eyebrow`, `Card` | S4 | inline | hecho: 94 pruebas de ui y 960 web verdes, tipos y lint limpios; captura de acceso revisada | ver `git log` |
| T4 Pantallas una por una; Inicio con resumen de main arriba y pendientes de dev abajo | S3, S4 | inline | hecho el 2026-11-30 (ver `merge-ui-recovery.md`) | — |

Fuera de la tabla: el commit a4bd724 de `origin/dev` (arreglo de `sso-login-return.test.tsx`) no llegó a `main` con la unión 5f4354f; su cambio se trajo el 2026-11-30 (ver `e2e-after-merge.md`).

## Log

- L1 (2026-11-07): la persona no contestó si el azul se conserva como opción. Opción conservadora: se reemplaza por los dos temas de main; los nombres de token son los mismos, así que un selector con el azul sigue siendo barato (tema pendiente del selector de diseño).
- L2 (2026-11-07): para no romper nada en T1, los tokens del menú marino (`nav-*`) y `shadow-card` quedan como alias de los tokens del tema activo en `tokens.css`. Se retiran en T2 y en el paso 3.
- L3 (2026-11-07): la clase `theme-auth` desaparece: las pantallas de acceso usan el tema activo y ofrecen el selector de tema, como en main. El selector de idioma de dev (píldora ES | EN) se conserva sin su variante `inverse`.
- L4 (2026-11-07): menú lateral con los grupos de main («Espacio de trabajo», «Bóveda», «Acceso») y las entradas de dev (Inicio y Personas; Bóveda y Códigos; Configuración y Catálogo). Las pestañas de sección pasan de la barra superior (ahora global) a la parte alta del contenido. «Cerrar sesión» vive en el menú de usuario, así que ya no desaparece al ocultar el menú lateral. Se retira el componente `Brand`; la marca es `BrandMark`. Los alias `nav-*` siguen porque la vista previa de auditoría los usa (paso 4).
- L5 (2026-11-07): en T3 se mezclaron tres componentes para no perder lo de dev: el diálogo conserva `placement="side"` (vista previa de auditoría) ya con cristal; el menú de fila conserva íconos y el separador de destructivas con el cristal de main; la tabla conserva `relative` en su región (evita que el caption invisible ensanche la página en móvil). Se conservan `PlatformTile`, `Panel`, `StatCard` e `IconBubble` hasta migrar sus pantallas.
- L6 (2026-11-07, usuario): «primero agrega lo que no tenga dev de main en la seccion iniio». Se agregaron al Inicio de dev, sin quitar nada: «Personas a tu cargo» (`GET /users/managed`) y «Cuentas en el inventario» (solo con `vault.inventory.read`, sin pedirla si falta), con la regla de main de no aproximar (si hay más de una página, «total no disponible»), el acceso directo a Cuentas, el rótulo del grupo sobre el saludo y la brújula decorativa. Siguen como estaban las cifras de dev (directorio con «100+», invitaciones, sesiones, llaves de acceso), los pendientes de atención y los accesos rápidos. Las tarjetas aún usan `StatCard` y `Panel`; pasan a `Card` al dar estilo al Inicio en el paso 4.
- L7 (2026-11-07, usuario): «quita el boton de ver usuarios para que el icono se vea un poco mas grande, permite que el icono de compass sea un reloj analogo». Se quitó «Ver usuarios» (el acceso directo a Usuarios sigue en «Accesos rápidos») y la brújula pasó a reloj analógico de 136 px con la hora de la zona del perfil, actualizado cada 30 s; sigue siendo decorativo (oculto a lectores de pantalla) porque la fecha va escrita junto al saludo.
- L8 (2026-11-07, usuario): «que tenga la hora del equipo». El reloj usa la hora del navegador, no la zona del perfil.
- L9 (2026-11-07, usuario): «cancela el modo reloj de la pagina inicio, es icono regresalo al original y solo dale un efecto de brujula». Se retiró el reloj (y su hook y cálculo); vuelve la brújula de main a 136 px con la aguja animada (`animate-compass-needle` en tokens.css): oscila amortiguada al aparecer hasta 38° y luego deriva unos grados; con «reducir movimiento» queda fija en 38° (medido en el navegador). «Ver usuarios» sigue fuera.
- L10 (2026-11-14, usuario): «revisa main, y carga los cambios en dev». Se unieron 24 commits de main: gestión de grupos (API y pantalla), búsqueda exacta por usuario de la plataforma con índice ciego, pantalla de transferencia de la Raíz y documentación. Conflictos resueltos: la API de la bóveda conserva a la vez el filtro de etiqueta de dev y la búsqueda por usuario de main (que sigue sin ejecutarse en el inventario); «Grupos» entra como pestaña de Personas (Usuarios | Grupos | Roles) y «Transferencia de la Raíz» como entrada del grupo «Acceso» (solo rangos 0 y 1, como en main); de los textos solo se añadió `nav.rootTransfer` porque el resto del bloque de main ya existía en dev con otros valores. Se adaptó cómo seis pruebas de main encuentran los elementos (el grupo de la propuesta de transferencia ahora se pide por nombre porque el selector de idioma de dev también es un grupo; Grupos se alcanza desde Personas); lo que comprueban no cambió. Sin correr: pruebas de la API (SWC no arranca en este equipo, ni siquiera las unitarias), integración y e2e.

### L11 · 2026-11-16 · Unión de main (33 commits)

- Entra: vistas guardadas de Mis cuentas, salud de credenciales (cuenta, grupo y organización, permiso `credential.view_health`), borrado y vista previa de correo del buzón, códigos con guion, ajustes responsive.
- Conflictos: etiquetas y vistas guardadas conviven en la barra de Cuentas; la salud se muestra en las tarjetas de credenciales de dev (la tabla de main no existe aquí); el menú lateral conserva las pestañas de dev y suma el enlace de salud en Bóveda y el pliegue del menú al navegar en móvil; el selector de idioma y los diálogos de rol siguen siendo los de dev.
- Pendiente: `zxcvbn` y `@types/zxcvbn` (dependencias que main ya aprobó) no están instaladas en este equipo; sin ellas no compilan ni se prueban la API ni sus pruebas.

### L12 · 2026-11-17 · Unión de main (responsive y SMTP por organización)

- Entra: tabla en tarjetas en pantallas estrechas, panel lateral móvil animado, diálogos con margen en móvil, SMTP por organización (migración 0044), canal de Telegram de alertas, aviso de eventos en cuarentena, ADR 0050 y 0051.
- Conflictos: solo `dialog.tsx` (se conserva la colocación lateral de dev con el margen y `overscroll-contain` de main) y `data-table.tsx` (se toma la versión de main).
- Sin ejecutar aquí: pruebas de la API (SWC) y de navegador (sin Docker).

### L13 · 2026-11-23 · Unión de main (SSO OIDC y auditoría particionada)

- Entra: proveedor OIDC completo (pantallas SSO de reautenticación y consentimiento, administración de clientes, rotación de claves de firma, cierre de sesión por canal trasero), auditoría particionada por mes y comandos de auditoría, y ajustes de documentación.
- Unión sin conflictos. El enlace «Aplicaciones SSO» quedó en el grupo Acceso del menú de dev (con permiso `sso.clients.manage`).
- Una prueba de main (`sso-login-return`) escribía correo y contraseña seguidos; el inicio de sesión de dev tiene el paso «Continuar», así que se agregó ese clic sin cambiar lo que se comprueba.
- Intermitentes bajo carga, sin tocar: `smtp-settings` (crear el servidor) y `sso-consent` (descripción); pasan solos.
