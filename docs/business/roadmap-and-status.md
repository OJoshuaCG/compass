# Hoja de ruta y estado

**Fuente en el plan:** "Alcance y hoja de ruta por fases", "Criterios de salida por fase", "Hoja de ruta SSO y preparación del broker tipo Cerby", "Preparación para lectura de correos y SMS" y "Estrategia de pruebas" (apartado "Antes de producción").

Este documento es la lectura de negocio del estado del producto: qué entrega cada fase, en qué punto está, qué falta para usarlo con datos reales y qué decisiones esperan al dueño. **No es la fuente del estado:** si algo aquí contradice a estos dos documentos, mandan ellos y este se corrige.

| Pregunta | Dónde está la verdad |
| --- | --- |
| ¿En qué punto está cada fase? | [`docs/handoff.md`](../handoff.md) §1 |
| ¿Qué falta, con su identificador? | [`TODO.md`](../../TODO.md) (único lugar con pendientes) |
| ¿Qué ya se decidió? | [`docs/handoff.md`](../handoff.md) §5 y los ADR |

Los identificadores entre paréntesis (por ejemplo, DEC-1 u OPS-3) son filas de `TODO.md`. Última revisión contra el código: 2026-11-30.

## Contenido

1. [Cómo se avanza](#1-cómo-se-avanza)
2. [Estado en una mirada](#2-estado-en-una-mirada)
3. [Qué falta en cada fase construida](#3-qué-falta-en-cada-fase-construida)
4. [Puerta de producción](#4-puerta-de-producción)
5. [Diferido o descartado](#5-diferido-o-descartado)
6. [Fases futuras](#6-fases-futuras)
7. [Decisiones abiertas del dueño](#7-decisiones-abiertas-del-dueño)
8. [Decisiones ya tomadas](#8-decisiones-ya-tomadas)

## 1. Cómo se avanza

- Cada fase **entrega algo usable** y no se abre la siguiente hasta cumplir sus criterios de salida.
- Las fases se abren **de una en una**. El broker de sesiones queda al final por ser lo más frágil.
- La fase 3 tiene su propia puerta: confirmar antes que la organización es elegible para las cuentas administradas de Meta.
- **No se carga ninguna credencial real** hasta pasar la puerta de producción, que incluye una prueba de intrusión externa.
- **No se estiman fechas.** Dependen del equipo y de los hallazgos de la prueba de intrusión. Cada fase se estima al cerrar la anterior.

**Por qué este orden.** El mayor riesgo del proyecto no es técnico sino de alcance: tres personas construyendo a la medida lo que en el mercado son tres productos. Entregar por fases usables evita terminar con un producto a medias que ya guarda secretos reales.

## 2. Estado en una mirada

| Fase | Qué entrega al negocio | Estado |
| --- | --- | --- |
| 0 · Fundaciones | Base técnica segura: cifrado, auditoría a prueba de manipulación, aislamiento entre organizaciones, interfaz en dos idiomas | **Hecha.** La verificación automática en GitHub nunca se ha ejecutado |
| 1a · Identidad | Invitar personas, jerarquía, roles y permisos, segundo factor obligatorio, passkeys, recuperación de la Raíz | **Hecha en lo funcional** |
| 1b · Bóveda y 2FA | Cuentas, credenciales con versiones, compartición con personas y grupos, revelado auditado, códigos de segundo factor, importación, búsqueda | **Hecha en lo funcional.** La entrega del 2FA por celular pasó a la versión 1.1 |
| 1c · Gobernanza | Auditoría con pantalla, bajas con rotación, salud de credenciales, acceso temporal, alertas | **En curso.** Ya funcionan las bajas, la transferencia de la Raíz, la salud de credenciales, la copia diaria de la auditoría y el panel de alertas |
| 2 · Inicio de sesión único (OIDC) | Que las herramientas internas usen Compass para iniciar sesión | **Construida y apagada.** No se activa hasta registrar una aplicación interna real |
| 4 · Códigos por correo | Leer los códigos que las plataformas envían por correo y mostrarlos a quien tiene acceso | **Construida, salvo la operación real** con el servidor de correo |
| Puerta de producción | Prueba de intrusión, respaldos y procedimientos ensayados | **No iniciada** |
| 3, 5, 6 y 7 | SAML y SCIM, SMS, extensión de navegador, broker de sesiones | No iniciadas |

**Calidad.** El 2026-11-30 se corrieron todas las pruebas: las que recorren la aplicación en el navegador pasan completas; fallan solo una revisión de permisos de rutas que falta completar (COD-1) y, a veces, una medición de rendimiento de la bitácora que está justo en su límite (DEC-18). Ninguna prueba sensible tiene todavía revisión humana registrada (REV-1). Por eso «hecha en lo funcional» no significa «lista para producción».

## 3. Qué falta en cada fase construida

El detalle técnico de cada fila está en [`TODO.md`](../../TODO.md).

| Fase | Qué falta, en lenguaje de negocio | IDs |
| --- | --- | --- |
| 0 · Fundaciones | Ejecutar por primera vez la verificación automática en GitHub, si el dueño la mantiene como condición | OPS-11, DEC-3 |
| 1a · Identidad | Cerrar las sesiones de una persona cuando le cambian los roles (la acción de cambiar roles ya existe); pruebas en navegador de varios flujos; revisión humana | COD-10, PRB-2, PRB-3, REV-1 |
| 1b · Bóveda y 2FA | Sacar el generador de códigos de segundo factor a un proceso propio, separado del servidor principal (exigido antes de producción); pruebas en navegador y pruebas puntuales; revisión humana | COD-4, PRB-2, PRB-5, REV-1 |
| 1c · Gobernanza | Pantalla para consultar la auditoría; acceso temporal con aprobación; alertas críticas que faltan (incluido el canal de seguridad por Telegram); completar las bajas (informe para quien recibe la cuenta y atención de las tareas de rotación); archivo de la auditoría antigua | COD-5 a COD-9 |
| 2 · Inicio de sesión único | Registrar una aplicación interna real, escribir su análisis de amenazas y activarlo; corregir un caso raro al retirar claves de firma; validar las pantallas en móvil | COD-11, PRB-4, REV-2, OPS-10 |
| 4 · Códigos por correo | Declarar sus acciones en la matriz de permisos, probarlo de punta a punta, ensayarlo con el servidor de correo real y pasar la revisión legal de privacidad | COD-1, PRB-3, OPS-8, DEC-10 |
| Interfaz en general | Recuperado el 2026-11-30 el diseño que se perdió al unir ramas; falta solo la pantalla de Seguridad | COD-3 |

## 4. Puerta de producción

Antes de cargar credenciales reales se debe cumplir **todo** lo siguiente. La lista exacta, con IDs, está en `TODO.md`, «Puerta de producción».

| Condición | Qué significa para el negocio |
| --- | --- |
| Código pendiente terminado | Las filas de la sección 3 marcadas como puerta en `TODO.md` |
| Pruebas en verde, con fecha | La suite completa y las pruebas en navegador corridas y anotadas |
| Revisión humana de las pruebas sensibles | Una persona revisa las pruebas de autorización, criptografía, aislamiento y auditoría |
| Operación lista y ensayada | Tareas periódicas programadas, respaldos cada hora cifrados (pérdida máxima de 1 hora, recuperación en 4 horas), servicio de claves probado contra el proveedor real, correo del dominio autenticado y los 19 procedimientos de incidentes ensayados, incluido el de caída total y un simulacro completo de restauración |
| Prueba de intrusión externa | Sin hallazgos altos ni críticos abiertos. Su alcance incluye los códigos por correo. Falta elegir proveedor y presupuesto (DEC-1) |
| Revisión legal del correo entrante | Los mensajes pueden traer datos personales (DEC-10) |
| Verificación automática en GitHub | Solo si el dueño confirma que es condición (DEC-3) |

**Regla:** la prueba de intrusión se repite antes de cada fase de inicio de sesión único.

## 5. Diferido o descartado

| Trabajo | Situación |
| --- | --- |
| Entrega del 2FA por celular | Diferida a la versión 1.1 |
| Lectura de códigos por SMS | Diferida a la versión 1.1, a la espera de un proveedor |
| Exigir passkeys a la Raíz y a los Administradores | Pospuesto para después de producción, salvo que la prueba de intrusión lo pida |
| Señal de «correo de recuperación externo» en la salud de credenciales | Pospuesta para después de producción |
| Tabla de ajustes del sistema | Diferida hasta que haya un caso que la necesite |
| Reautenticación con código de recuperación | Descartada: se reautentica con la aplicación autenticadora o con passkey |
| Almacén compartido de contadores de intentos | Descartado: el sistema opera con una sola instancia del servidor. Se reabre solo si hay que escalar |

## 6. Fases futuras

Cada fase reutiliza la identidad, los permisos y la auditoría de la anterior. Su conveniencia se reevalúa después de la prueba de intrusión (DEC-15).

| Fase | Qué entrega al negocio | Criterio de salida |
| --- | --- | --- |
| 3 · SAML y aprovisionamiento automático (SCIM) | Entrada a Meta Business con cuentas administradas de Meta, de modo que desactivar a alguien aquí le quita el acceso a páginas, anuncios e Instagram. Altas y bajas automáticas en otras plataformas | Entrada a Meta Business con cuentas administradas y baja automática verificada |
| 5 · SMS | Números de teléfono para plataformas que no ofrecen otro segundo factor | Números operativos para plataformas sin código de aplicación autenticadora |
| 6 · Extensión de navegador | Autocompletado de usuario y segundo factor, con sesión ligada al dispositivo | Autocompletado desde la extensión con sesión de dispositivo |
| 7 · Broker de sesiones | Que una persona con nivel USE inicie sesión en una plataforma sin ver la contraseña | Inicio de sesión con USE sin revelar la contraseña en al menos una plataforma, con monitoreo de fallas |

### 6.1 Reglas de negocio de las fases que llegan

| Fase | Regla |
| --- | --- |
| 2 | Solo flujos seguros; las aplicaciones las registra a mano quien tiene el permiso; las claves de firma se rotan cada 90 días; la sesión de Compass sigue siendo la única que manda |
| 3 | Antes de empezar se confirma la elegibilidad para cuentas administradas de Meta; hay revisión de seguridad dedicada del protocolo SAML |
| 4 | El remitente debe estar verificado; lo que no coincide con las reglas va a cuarentena; el código se guarda cifrado 10 minutos; ver un restablecimiento de contraseña exige MANAGE, un permiso solo de la Raíz y los Administradores, reautenticación y motivo escrito, y es un evento crítico |
| 5 | El SMS es el factor más débil: se usa solo cuando la plataforma no ofrece otra opción |
| 6 | La extensión protege contra la exposición casual, no contra una persona decidida con herramientas de desarrollador |
| 7 | Es lo más frágil: puede chocar con las protecciones de las plataformas contra automatización y con sus términos de uso. Queda al final y como opcional |

### 6.2 Qué deja preparada la fase 1

Para que las fases futuras no obliguen a rehacer lo anterior, la fase 1 deja listo, sin construirlo:

1. Que el nivel USE ya excluya revelar la contraseña.
2. Que toda lectura de un secreto declare su propósito (revelar, código de segundo factor, exportar o inyectar), con el último deshabilitado.
3. Puntos de conexión definidos para iniciar sesión en una plataforma, entregar una sesión y cambiar una contraseña, sin implementación.
4. Un catálogo de plataformas que ya reserva cómo iniciar sesión y cómo reconocer correos.
5. Un tipo de sesión de dispositivo para la extensión, aunque no se emita todavía.
6. Acciones de auditoría reservadas para la inyección de credenciales, el inicio de sesiones delegadas y la rotación automática.

## 7. Decisiones abiertas del dueño

Copia en lenguaje sencillo de la tabla «Decisiones del dueño» de `TODO.md`; al decidirse una, se borra de allá y de aquí.

| ID | Pregunta | Qué destraba |
| --- | --- | --- |
| DEC-1 | Proveedor y presupuesto de la prueba de intrusión externa | La puerta de producción |
| DEC-2 | Guardia: en qué orden se avisa y quién recibe cada alerta | Las alertas críticas que faltan |
| DEC-3 | ¿La verificación automática en GitHub es condición de la puerta o sigue despriorizada? | Su primera ejecución |
| DEC-5 | ¿Se cierran las sesiones de una persona al cambiarle los roles? | Ese cierre automático |
| DEC-6 | Avisos de seguridad: qué es un «dispositivo nuevo», si se pueden regenerar los códigos de recuperación, aviso al responsable y aviso a la Raíz cuando se le quita el segundo factor en una recuperación | Esos avisos |
| DEC-7 | Cambio de rango: qué falta para los grupos ahora que ya se comparte con grupos | — |
| DEC-8 | Techo de rango: qué pasa con quien ya tiene un rol cuando se edita, y con las bajas de rango | — |
| DEC-9 | Bóveda: detalles de la alerta de revelaciones y del aviso de 24 horas, secreto retirado sin sucesor, umbral de intentos del 2FA, tarea de rotación al exportar, filtros y recifrado | — |
| DEC-10 | Revisión legal de privacidad del correo entrante y supuestos de la vista previa del correo | La puerta de producción |
| DEC-11 | Inicio de sesión único: autorización para corregir el retiro de claves de firma y un detalle de un diálogo | Esa corrección |
| DEC-12 | Aprobar la herramienta para revisar accesibilidad y textos fijos en la interfaz | Esa revisión automática |
| DEC-13 | ¿Se da por cerrado el diseño actual de las tareas en segundo plano? | — |
| DEC-14 | Bajas: confirmar que la Raíz no sirve de respaldo fuera de la rama | — |
| DEC-15 | Reevaluar las fases 3 y 7 después de la prueba de intrusión | Las fases futuras |

Además, la fase 3 necesita confirmar la elegibilidad de la organización para las cuentas administradas de Meta antes de empezar.

### 7.1 Valores que la implementación asumió

El plan no los fijaba; siguen vigentes mientras el negocio no diga otra cosa:

| Valor asumido | Dónde se explica |
| --- | --- |
| Tras 10 intentos fallidos de ingreso hay un bloqueo temporal de 15 minutos, con retraso progresivo desde el tercer fallo | [`authentication.md`](authentication.md) |
| La Raíz nace en estado «invitada», con una contraseña inicial aleatoria que cambia en su primer ingreso | [`actors-and-hierarchy.md`](actors-and-hierarchy.md), [`authentication.md`](authentication.md) |

## 8. Decisiones ya tomadas

El detalle y la fuente de cada una están en [`docs/handoff.md`](../handoff.md) §5. Las que más afectan al negocio:

| Tema | Decisión |
| --- | --- |
| Nube y escala | Servidores en Linode, servicio de claves de AWS; menos de 20 clientes el primer año |
| Respaldos | Cada hora; pérdida máxima de 1 hora y recuperación en 4 horas |
| Instancias | Una sola instancia del servidor; los contadores de intentos viven en memoria |
| Retención | Auditoría: al menos 2 años en archivo. Versiones anteriores de contraseña: 30 días. El correo entrante no se guarda |
| Custodios de la Raíz | Dos personas del equipo, registradas con los alias Compa1 y Compa2. Ningún Administrador puede restablecer la Raíz |
| Passkeys | Opcionales para todos |
| Reautenticación | Con la aplicación autenticadora o con passkey; nunca con un código de recuperación |
| Revelar una contraseña | Sin motivo escrito: basta la reautenticación y la auditoría; hasta 30 por hora por persona, con aviso a la Raíz |
| Permisos por defecto | El Operador no puede revelar contraseñas por defecto |
| Códigos por correo | Se leen del buzón del servidor de correo propio; no hace falta un subdominio. Un correo del buzón solo se borra a petición |
| Inicio de sesión único | La sesión de Compass es la única que manda; apagado por defecto |
