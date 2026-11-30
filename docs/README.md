# Documentación

Índice de la documentación del proyecto. La fuente de verdad es [`../plan.md`](../plan.md); estos documentos la desarrollan por área. Si una guía contradice al plan en seguridad, manda el plan.

## Por dónde empezar

| Si quieres... | Lee |
| --- | --- |
| **Saber dónde está el proyecto y retomarlo en otro equipo** (estado por fase, orden de trabajo, decisiones vigentes, trampas) | [`handoff.md`](handoff.md) |
| Ver **qué falta**: único backlog de pendientes, con IDs estables y decisiones abiertas del dueño | [`../TODO.md`](../TODO.md) |
| Entender qué hace el sistema y por qué, sin tecnicismos | [`business/`](business/README.md) |
| Entender el plan técnico completo | [`../plan.md`](../plan.md) |
| Ver cómo encajan las piezas | [`architecture.md`](architecture.md) |
| Saber por qué se decidió algo | [`adr/`](adr/README.md) |
| Escribir o revisar código del backend | [`backend.md`](backend.md) |
| Escribir o revisar código de la web | [`frontend.md`](frontend.md) |
| Entender las tablas, RLS y migraciones | [`database.md`](database.md) |
| Evaluar riesgos de seguridad | [`threat-model.md`](threat-model.md) |
| Correrlo en local o desplegarlo con Dokploy | [`deployment.md`](deployment.md) |
| Correrlo en local contra una base de datos de pruebas en otro servidor (datos que no se borran) | [`deployment.md` §1.1](deployment.md#11-correr-la-api-local-contra-una-base-de-pruebas-externa) |
| Operar el sistema (alta de organizaciones, correo, una sola instancia) o responder a un incidente | [`runbooks/`](runbooks/README.md) |
| Ver el detalle de un trabajo (especificaciones, tareas y bitácora) | [`../odd/tasks/`](../odd/tasks/README.md) |
| Instalar y ejecutar el proyecto | [`../README.md`](../README.md) |

## Catálogo

| Documento | Tipo | Contenido |
| --- | --- | --- |
| [`business/`](business/README.md) | Explicación y referencia | Lógica de negocio sin código: actores, permisos, bóveda, 2FA, autenticación, gobernanza y hoja de ruta, con glosario |
| [`../plan.md`](../plan.md) | Explicación y referencia | Plan técnico: ADR, arquitectura, jerarquía, autorización, cifrado, 2FA, gobernanza, infraestructura, riesgos, decisiones pendientes |
| [`backend.md`](backend.md) | Referencia y guía | Reglas de arquitectura, código, seguridad y pruebas de `apps/api` |
| [`frontend.md`](frontend.md) | Referencia y guía | Sistema de diseño, componentes, `DataTable`, i18n, seguridad en el navegador |
| [`database.md`](database.md) | Referencia | Diseño de la base de datos y RLS ("cómo quedará al final") |
| [`architecture.md`](architecture.md) | Explicación | Monolito modular, procesos, módulos, capas, multitenancy, estructura del repositorio y flujo de un caso de uso sensible |
| [`adr/`](adr/README.md) | Explicación | ADR 0001 a 0052; el estado de cada uno está en su índice |
| [`threat-model.md`](threat-model.md) | Referencia | STRIDE por módulo; borrador de la fase 0, actualizado con la fase 1a en `identity`, `access` y `notification` |
| [`runbooks/`](runbooks/README.md) | How-to | Rotar DEK, restaurar respaldo, fuga de base de datos, usuario o servidor comprometido, transferir Raíz, dar de alta una organización, usar un código de emergencia, configurar el correo y operar con una sola instancia; borradores pendientes de ensayo |
| [`handoff.md`](handoff.md) | Estado | Fuente del estado por fase (§1), orden de trabajo, decisiones vigentes y cómo retomar el proyecto |
| [`../TODO.md`](../TODO.md) | Seguimiento | Único backlog: lo que falta, con IDs estables (`COD-*`, `PRB-*`, `REV-*`, `OPS-*`, `DEC-*`) y la lista de la puerta de producción |
| [`../odd/tasks/`](../odd/tasks/README.md) | Seguimiento | Detalle de cada trabajo grande: especificaciones numeradas (`S#`), tareas y bitácora. Índice en [`odd/tasks/README.md`](../odd/tasks/README.md); no se usa como fuente del estado |
| [`../CLAUDE.md`](../CLAUDE.md) | Referencia | Reglas no negociables para el desarrollo con agentes |

## Mantenimiento

- Cada decisión de arquitectura nueva se registra como ADR (ver [`adr/README.md`](adr/README.md)).
- Los documentos se versionan en el mismo commit que el código que describen.
- Los documentos de `business/` describen reglas de negocio en lenguaje natural: no incluyen código, nombres de funciones, tablas ni rutas de API. Si una regla de negocio cambia en el plan, se actualiza ahí primero.
- Terminología fija: Raíz, Administrador, Líder, Operador (actores); KEK y DEK (claves); USE, VIEW, EDIT y MANAGE (niveles de compartición).
- Sugerido para CI: `markdownlint` y un verificador de enlaces sobre `docs/` y los `README.md` (aún no configurados).
