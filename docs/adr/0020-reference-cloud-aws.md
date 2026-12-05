# ADR 0020: Nube de referencia AWS, adaptadores intercambiables

- **Estado**: Aceptada (2026-10-28, antes `TODO.md` C1)
- **Fecha**: 2026-10-26
- **Referencias**: [`plan.md`](../../plan.md) secciones "Infraestructura, despliegue y operación" y "Decisiones pendientes del equipo" (proveedor de nube); [`docs/backend.md`](../backend.md) §6.3.

> **Confirmada (2026-10-28)**: el dueño confirmó el despliegue en Dokploy con Docker, PostgreSQL en un servidor dedicado y los servidores en Linode, con AWS solo para el KMS. La decisión sigue fijando una arquitectura que **no depende** del proveedor: los servicios externos van detrás de puertos.

> **Alcance real del despliegue (2026-10-28)**: la lista de servicios de la sección "Decisión" es la referencia original. Lo acordado para desplegar es Dokploy con Docker, PostgreSQL en un servidor dedicado y, de AWS, solo el KMS; ver la [adenda](#adenda-2026-10-28-adaptador-de-aws-kms-l1) y [`docs/deployment.md`](../deployment.md).

## Contexto

Tres personas no deben operar bases de datos ni KMS propios, por lo que conviene usar servicios gestionados. Aun así, el dominio no debe quedar atado a un proveedor.

## Decisión

AWS es la referencia de despliegue con servicios gestionados: ECS Fargate (API y worker, misma imagen con otro comando), RDS PostgreSQL Multi-AZ, ElastiCache, KMS (una KEK por organización), Secrets Manager, ALB + WAF, S3 con Object Lock (archivo de auditoría) y SES. Cada servicio externo está detrás de un puerto (`KeyManagementPort`, correo, SMS, etc.), con adaptador AWS y adaptadores locales o falsos para desarrollo y pruebas; GCP o Azure tienen equivalentes directos.

## Alternativas consideradas

- **GCP o Azure como referencia**: el plan las lista como equivalentes directos y deja la confirmación pendiente; definen KMS, base de datos gestionada y correo.
- **Autoalojar PostgreSQL y KMS** _(inferida del plan)_: descartado por el tamaño del equipo.

## Consecuencias

- **Positivas**: operación reducida; el dominio no depende del proveedor.
- **Negativas o costos**: hasta confirmar, el runbook y las tarifas del KMS son de referencia AWS; cambiar de proveedor implica nuevos adaptadores y revisar los runbooks.
- **Verificación**: ningún módulo de dominio importa SDK de proveedor (lint de límites); el adaptador local se niega a arrancar con `NODE_ENV=production`.

## Adenda (2026-10-28): adaptador de AWS KMS (L1)

El dueño aprobó solo el paquete `@aws-sdk/client-kms` (versión exacta, con la espera de 7 días) y confirmó que el despliegue usa Dokploy con Docker y PostgreSQL en un servidor dedicado, no los servicios gestionados de AWS salvo el KMS. Implementado en `apps/api/src/modules/crypto/infrastructure/aws-key-management.ts`:

- **Una sola clave de plataforma** (`AWS_KMS_KEY_ID`) envuelve las DEK de todas las organizaciones; el aislamiento entre organizaciones lo da el contexto de cifrado `organization_id`, que KMS autentica. La KEK por organización que menciona la decisión queda como refinamiento posterior.
- `keyRef` guarda el ARN que devuelve KMS al generar la DEK, de modo que abrirla apunta a esa clave aunque el alias configurado cambie de destino.
- Las credenciales las resuelve el SDK (variables de entorno o rol IAM); la configuración solo lleva el id de la clave y la región (`AWS_KMS_KEY_ID`, `AWS_REGION`, obligatorias con `KMS_ADAPTER=aws`). Producción solo acepta `KMS_ADAPTER=aws`.
- Cada llamada a KMS vence a los 5 s y los errores salen genéricos, sin el detalle de AWS.
- **Límites conocidos**: no se probó contra AWS real (las pruebas usan un cliente simulado); la API de HTTP ejecuta al arrancar una sonda (genera y abre una DEK desechable con contexto `startup-probe`) y se niega a arrancar si falla, así un permiso `kms:GenerateDataKey`/`kms:Decrypt` faltante o una clave deshabilitada se ve en el despliegue y no con el primer secreto (el recifrado no la ejecuta; si la política de la clave restringe `kms:EncryptionContext:organization_id` a organizaciones conocidas, hay que permitir también `startup-probe`); el error original de KMS no se registra, solo se oculta.
