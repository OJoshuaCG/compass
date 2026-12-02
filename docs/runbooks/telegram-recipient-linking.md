# Runbook: Vinculación de Telegram de los destinatarios de avisos de seguridad

> **Borrador, pendiente de ensayo antes de producción.** El comando y sus pruebas están construidos (COD-25, [ADR 0047](../adr/0047-user-configured-integrations.md)); **no se ha programado en el servidor ni se ha ensayado con un bot real**.

Referencias: [`governance.md`](../business/governance.md) §5, [`operational-signals.md`](operational-signals.md), [`deployment.md`](../deployment.md) §2.1.

## Objetivo

Que cada persona con permiso de administrar el canal de seguridad (`alerts.security.manage`: la Raíz y los Administradores) vincule **su propio** chat de Telegram para recibir los avisos de seguridad. Nadie puede apuntar los avisos a un chat que su dueña no confirmó: el vínculo solo se completa cuando esa persona le manda al bot un código de un solo uso.

## Cómo funciona

1. La Raíz o un Administrador configura el bot de seguridad (`telegram_security`: nombre y token; el chat no se pide, es de cada persona).
2. Cada persona pide su código en la pantalla (o en `POST /integrations/security-recipients/link`). El código vale **15 minutos**, es de un solo uso y la plataforma solo guarda su huella.
3. La persona abre el bot en Telegram y manda `/start <código>`.
4. `link-telegram-recipients` consulta al bot (consulta periódica, **sin webhook**: no se abre ninguna ruta pública nueva), vincula el chat y le confirma con un mensaje fijo. La persona espera hasta un minuto.

El comando solo consulta a Telegram en las organizaciones donde alguien espera un código vigente y hay un bot de seguridad activo. Solo lee chats **privados**; todo lo que no sea un código válido se ignora sin responder.

## Programación

| Comando | Cuándo | Rol de base de datos |
| --- | --- | --- |
| `node apps/api/dist/main.link-telegram-recipients.js` | **Cada minuto** | `iam_app` (`DATABASE_URL`), el mismo archivo de entorno que `reencrypt` (necesita el KMS para abrir el token del bot) |

Sale a Telegram (`api.telegram.org`, HTTPS) por el mismo cliente protegido que las alertas: sin redirecciones, con tope de tiempo y de tamaño. **No uses el mismo bot con un webhook activo:** Telegram no entrega mensajes por consulta mientras hay un webhook (el comando lo verá como `UNAVAILABLE`).

## Salida del comando

Una línea con solo conteos: organizaciones, consultadas, chats vinculados y organizaciones con fallo. Los fallos salen por el error estándar con el código estable (`TelegramPollError:CREDENTIALS_REJECTED`, `…:UNAVAILABLE`, `…:RATE_LIMITED` o un error del servicio de claves) y el comando sale con código 1. Nunca imprime tokens, chats ni textos.

## Qué hacer ante un fallo

- **`CREDENTIALS_REJECTED`:** el token del bot de seguridad ya no sirve. Quien administra el canal lo reintroduce (`PUT /integrations/telegram/:id/bot-token`).
- **`UNAVAILABLE`:** Telegram no respondió o el bot tiene un webhook activo. Si persiste, revisa que ningún otro proceso lea ese bot.
- **Error del servicio de claves:** el token no se pudo abrir; sigue el runbook de claves.
- **La persona no se vincula:** el código caducó o ya se usó (genera otro), mandó el código a otro bot, o el chat ya está vinculado a otra persona de la organización.

## Qué hace y qué no hace el envío

Este comando solo vincula; el envío lo hace la API desde el outbox (`NotifySecurityAlert`, con `OUTBOX_WORKER_ENABLED=true`) cuando el vigilante detecta un evento crítico ([`operational-signals.md`](operational-signals.md)). La pantalla es «Avisos de seguridad» (`/security-alerts`). Al desactivar a una persona o bajarla de Administrador, la base borra su chat (migración 0053); si pierde el permiso por un cambio de roles el chat sigue guardado pero el envío la ignora, y ella puede darse de baja.

## Historial de ensayos

| Fecha | Quién | Resultado | Cambios al runbook |
| --- | --- | --- | --- |
| (sin ensayar) | | | |
