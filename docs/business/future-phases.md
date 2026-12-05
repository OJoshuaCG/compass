# Fases futuras

**Fuente en el plan:** "Alcance y hoja de ruta por fases", "Hoja de ruta SSO y preparación del broker tipo Cerby" y "Preparación para lectura de correos y SMS".

Este documento solo describe lo que **todavía no se construye**. El estado de cada fase está en [`docs/handoff.md`](../handoff.md) §1, lo que falta (con su ID) en [`TODO.md`](../../TODO.md) y las decisiones vigentes en `docs/handoff.md` §5 y los ADR.

- Cada fase entrega algo usable y no se abre la siguiente hasta cumplir sus criterios de salida; se abren de una en una y el broker de sesiones queda al final por ser lo más frágil.
- La fase 3 tiene su propia puerta: confirmar antes que la organización es elegible para las cuentas administradas de Meta.
- No se estiman fechas: dependen del equipo y de los hallazgos de la prueba de intrusión.

## Fases futuras

Cada fase reutiliza la identidad, los permisos y la auditoría de la anterior. Su conveniencia se reevalúa después de la prueba de intrusión (DEC-15).

| Fase | Qué entrega al negocio | Criterio de salida |
| --- | --- | --- |
| 3 · SAML y aprovisionamiento automático (SCIM) | Entrada a Meta Business con cuentas administradas de Meta, de modo que desactivar a alguien aquí le quita el acceso a páginas, anuncios e Instagram. Altas y bajas automáticas en otras plataformas | Entrada a Meta Business con cuentas administradas y baja automática verificada |
| 5 · SMS | Números de teléfono para plataformas que no ofrecen otro segundo factor | Números operativos para plataformas sin código de aplicación autenticadora |
| 6 · Extensión de navegador | Autocompletado de usuario y segundo factor, con sesión ligada al dispositivo | Autocompletado desde la extensión con sesión de dispositivo |
| 7 · Broker de sesiones | Que una persona con nivel USE inicie sesión en una plataforma sin ver la contraseña | Inicio de sesión con USE sin revelar la contraseña en al menos una plataforma, con monitoreo de fallas |

### Reglas de negocio de las fases que llegan

| Fase | Regla |
| --- | --- |
| 2 | Solo flujos seguros; las aplicaciones las registra a mano quien tiene el permiso; las claves de firma se rotan cada 90 días; la sesión de Compass sigue siendo la única que manda |
| 3 | Antes de empezar se confirma la elegibilidad para cuentas administradas de Meta; hay revisión de seguridad dedicada del protocolo SAML |
| 4 | El remitente debe estar verificado; lo que no coincide con las reglas va a cuarentena; el código se guarda cifrado 10 minutos; ver un restablecimiento de contraseña exige MANAGE, un permiso solo de la Raíz y los Administradores, reautenticación y motivo escrito, y es un evento crítico |
| 5 | El SMS es el factor más débil: se usa solo cuando la plataforma no ofrece otra opción |
| 6 | La extensión protege contra la exposición casual, no contra una persona decidida con herramientas de desarrollador |
| 7 | Es lo más frágil: puede chocar con las protecciones de las plataformas contra automatización y con sus términos de uso. Queda al final y como opcional |

### Qué deja preparada la fase 1

Para que las fases futuras no obliguen a rehacer lo anterior, la fase 1 deja listo, sin construirlo:

1. Que el nivel USE ya excluya revelar la contraseña.
2. Que toda lectura de un secreto declare su propósito (revelar, código de segundo factor, exportar o inyectar), con el último deshabilitado.
3. Puntos de conexión definidos para iniciar sesión en una plataforma, entregar una sesión y cambiar una contraseña, sin implementación.
4. Un catálogo de plataformas que ya reserva cómo iniciar sesión y cómo reconocer correos.
5. Un tipo de sesión de dispositivo para la extensión, aunque no se emita todavía.
6. Acciones de auditoría reservadas para la inyección de credenciales, el inicio de sesiones delegadas y la rotación automática.
