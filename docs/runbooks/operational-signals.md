# Runbook: Señales de operación y alertas a la Raíz

> **Borrador, pendiente de ensayo antes de producción.** El vigilante, su aviso por cadena rota y el aviso de eventos críticos están construidos y probados contra PostgreSQL real (COD-7, [`governance.md`](../business/governance.md) §5); **no se han programado en el servidor ni se ha ensayado la entrega** por correo o Telegram.

Referencias: [`governance.md`](../business/governance.md) §5, [`audit-partitions.md`](audit-partitions.md), [`deployment.md`](../deployment.md) §2.1.

## Objetivo

Que la Raíz de cada organización se entere por su canal de alertas (correo, Telegram o ambos, el que eligió en `/alerts`) cuando una señal de operación se sale de lo normal. Solo se cuentan filas: el aviso lleva un texto fijo y la hora, nunca datos de la auditoría.

## Qué vigila

| Señal | Cuándo alerta | Código | Repite el aviso cada |
| --- | --- | --- | --- |
| Pico de ingresos fallidos | **Más de 20** `auth.login_failed` en 5 minutos, por organización | `login_failures_spike` | 1 hora |
| Pico de negaciones | **Más de 30** negaciones de autorización en 5 minutos, por organización (se cuentan las agrupadas por la auditoría) | `denials_spike` | 1 hora |
| Desfase del reloj | **Más de 2 segundos** entre el reloj del servidor y el de la base de datos, en cualquier sentido | `clock_skew` | 6 horas |
| Rotaciones vencidas | **Cualquier** tarea de rotación `pending` o `in_progress` con el plazo ya vencido | `rotations_overdue` | 24 horas |
| Cadena de auditoría rota | Una organización con la cadena rota en `verify-audit-chain` | `audit_chain_broken` | 20 horas (menos que el cron diario, para no saltarse un día) |

### Eventos críticos (aviso por evento)

En la misma corrida, el comando lee la auditoría de la última hora y avisa **una vez por evento** de estas acciones exitosas ([`governance.md`](../business/governance.md) §1.5). Una negación no avisa. Si el aviso ya existe en el outbox, no se repite.

| Acción de auditoría | Código del aviso |
| --- | --- |
| `share.emergency_granted` | `emergency_access_granted` |
| `credential.totp_exported` | `totp_exported` |
| `root_transfer.requested`, `root_transfer.completed` | `root_transfer` |
| `auth.emergency_code_used` | `emergency_code_used` |
| `credential.reveal_limit_exceeded` | `reveal_limit_exceeded` |

`root_transfer` avisa de la solicitud y de la ejecución; la aceptación, la cancelación y el vencimiento quedan solo en la auditoría. `credential.reveal_limit_exceeded` se registra como negación y por eso es la única que se lee con resultado `denied`. Dos corridas solapadas no duplican el aviso (candado por organización).

El mismo evento avisa también, por Telegram, a quienes vincularon su propio chat y eligieron ese evento (COD-25, [`telegram-recipient-linking.md`](telegram-recipient-linking.md)): solo personas activas de rango Administrador o superior, con el mismo texto fijo y un acuse por persona. Si el bot de seguridad no está configurado o nadie se vinculó, no hay a quién avisar y el evento se da por atendido; si Telegram rechaza el token, el evento va a cuarentena y la Raíz lo ve en `events_quarantined`.

El aviso llega con el retraso del cron (hasta 5 minutos), no dentro de la transacción del evento. Lleva solo el texto fijo del código, la hora y el id opaco del evento de auditoría (nunca el actor, la cuenta ni el motivo); para saber quién fue, la Raíz abre la auditoría. La ventana de lectura (`CRITICAL_EVENT_LOOKBACK_MS`, 1 hora) cubre que el cron falle algunas corridas, pero si el vigilante está parado más de una hora, los eventos de ese hueco no se avisan (quedan en la auditoría). Algunos de estos eventos ya avisan además a los gestores o a los Administradores por correo desde su propio caso de uso; el de la Raíz y el de Telegram son adicionales.

Los umbrales son constantes con nombre en `apps/api/src/modules/maintenance/application/check-operational-signals.ts` (decididos el 2026-12-01). Cambiarlos es cambiar el código, no una variable de entorno.

## Programación

| Comando | Cuándo | Rol de base de datos |
| --- | --- | --- |
| `node apps/api/dist/main.check-operational-signals.js` | **Cada 5 minutos** | `iam_app` (`DATABASE_URL`), el mismo archivo de entorno que la purga |
| `node apps/api/dist/main.verify-audit-chain.js` | Una vez al día (ya está en [`audit-partitions.md`](audit-partitions.md)); ahora además encola la alerta | `iam_app` |

Cada 5 minutos coincide con la ventana de los picos, así que un pico no se escapa entre dos corridas; la deduplicación evita repetir el aviso.

**La entrega depende de que la API corra con `OUTBOX_WORKER_ENABLED=true`**: las alertas se escriben en el outbox y las envía el publicador de la API. Con el publicador apagado se acumulan sin salir.

## Salida del comando

`check-operational-signals` imprime una línea con solo conteos: organizaciones, señales activas (`codigo=numero de organizaciones`), desfase del reloj en milisegundos, alertas encoladas y organizaciones con fallo. Sale con código 1 si alguna organización falló o la base de datos no responde: haz que el cron muestre ese código.

## Cómo responder a cada alerta

- **`login_failures_spike`:** posible ataque de adivinanza de contraseñas o un cliente mal configurado. Mira la auditoría (`auth.login_failed`) por IP y por correo; el bloqueo por fallos ya protege a cada cuenta.
- **`denials_spike`:** alguien o algo está intentando acciones que no puede. Mira la auditoría (`authz.denied`); puede ser una persona probando permisos.
- **`clock_skew`:** corrige la sincronización de hora del servidor (NTP). Con el reloj desfasado fallan los códigos de segundo factor y se desordenan los eventos.
- **`rotations_overdue`:** hay contraseñas que se debían cambiar tras una baja o una revocación y siguen sin cambiarse. Revisa «Tareas de rotación».
- **Eventos críticos** (`emergency_access_granted`, `totp_exported`, `root_transfer`, `emergency_code_used`, `reveal_limit_exceeded`): abre la auditoría, confirma que la persona y el motivo son los esperados y, si no lo son, sigue el runbook de sospecha de persona comprometida.
- **`audit_chain_broken`:** **crítica.** La bitácora pudo alterarse. Sigue [`audit-partitions.md`](audit-partitions.md) y el [runbook de fuga de la base de datos](data-breach-response.md); no la ignores aunque el aviso no se repita hasta mañana.

## Qué NO cubre todavía

No avisan a nadie, por decisión de la persona dueña (2026-12-04): los errores del servicio de claves (quedan en el registro de la API) y el fallo de `audit-partitions` (el comando sale con código 1, imprime el motivo en stderr y alerta si el margen previo era menor de 6 meses; lo ve quien programa el cron, y corre con otro rol, sin alcance por organización). El canal de seguridad por Telegram y los destinatarios configurables por tipo ya existen (COD-25).

## Historial de ensayos

| Fecha | Quién | Resultado | Cambios al runbook |
| --- | --- | --- | --- |
| (sin ensayar) | | | |
