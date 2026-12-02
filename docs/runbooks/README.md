# Runbooks de operación

> **Borradores, pendientes de ensayo antes de producción.** El plan exige runbooks "escritos y ensayados antes de producción" (`plan.md`, "Respuesta a incidentes" y criterios del gate de producción). Ninguno de estos documentos se ha ensayado. Describen los pasos en términos de las operaciones del plan; los comandos concretos de infraestructura aún no existen y se marcan **por definir**. No inventes comandos al ensayarlos: defínelos y regístralos aquí.

Tipo de documento: how-to (guías de tarea para operadores con experiencia).

## Índice

| Runbook | Cuándo | Estado |
| --- | --- | --- |
| [Rotar DEK](rotate-dek.md) | Rotación trimestral o inmediata ante un incidente | Borrador |
| [Restaurar respaldo](restore-backup.md) | Simulacro trimestral o recuperación real | Borrador |
| [Responder a fuga de base de datos](data-breach-response.md) | Sospecha o confirmación de fuga de la base de datos | Borrador |
| [Responder a usuario o servidor comprometido](compromised-user-or-server-response.md) | Sospecha de usuario comprometido o de servidor comprometido | Borrador |
| [Transferir la Raíz](transfer-root.md) | Cambio planeado de dueño de la organización | Borrador |
| [Dar de alta una organización](provision-organization.md) | Organización nueva: comando de alta, contraseña inicial y custodia de los códigos de emergencia | Borrador |
| [Usar un código de emergencia](use-emergency-code.md) | La Raíz perdió su segundo factor y conserva su contraseña | Borrador |
| [Recuperar a la Raíz sin contraseña ni factores](recover-root.md) | La Raíz perdió contraseña y factores: control dual de los dos custodios y códigos de emergencia nuevos | Borrador |
| [Configurar y comprobar el correo](configure-mail.md) | Primer despliegue, cambio de servidor SMTP o invitaciones que no llegan | Borrador |
| [Operar con una sola instancia](single-instance-operation.md) | Todo despliegue (permanente: Redis descartado el 2026-11-17) | Borrador |
| [Caída total con sobres sellados](total-outage.md) | Pérdida de toda la plataforma: restaurar, recuperar a la Raíz y abrir los sobres de las cuentas críticas | Borrador |
| [Pérdida o borrado de la KEK](kek-loss.md) | La clave del KMS se perdió, se deshabilitó o tiene el borrado programado | Borrador |
| [Restaurar con el KMS](restore-with-kms.md) | Tras restaurar la base, comprobar que la clave correcta abre las DEK | Borrador |
| [Regenerar la contraseña inicial de la Raíz](regenerate-root-initial-password.md) | La Raíz recién dada de alta perdió o nunca recibió su contraseña inicial | Borrador |
| [Programar la purga de filas vencidas](purge-expired.md) | Primer despliegue: programar `purge-expired` cada hora y vigilar su salida | Borrador |
| [Programar el ancla externa de la auditoría](anchor-audit.md) | Primer despliegue: crear y verificar el bucket inmutable, programar `anchor-audit` una vez al día y vigilar su salida | Borrador |
| [Verificar cada día el ancla externa de la auditoría](verify-audit-anchors.md) | Primer despliegue: crear la credencial de solo lectura, programar `verify-audit-anchors` después de `anchor-audit` y qué hacer ante un hallazgo | Borrador |
| [Programar el sondeo de correo entrante](inbound-poll.md) | Activar `inbound-poll` cada minuto y vigilar su salida | Borrador |
| [Vinculación de Telegram de los destinatarios](telegram-recipient-linking.md) | Programar `link-telegram-recipients` cada minuto y qué hacer si una persona no logra vincular su chat | Borrador |
| [Señales de operación y alertas a la Raíz](operational-signals.md) | Programar `check-operational-signals` cada 5 minutos y qué hacer con cada alerta (picos, reloj, rotaciones vencidas, cadena rota) | Borrador |
| [Proceso generador de códigos TOTP](totp-generator.md) | Primer despliegue o actualización: desplegar el generador aparte, vigilarlo y qué pasa si cae (la API falla cerrada) | Borrador |
| [Rotar las claves de firma OIDC](rotate-oidc-signing-keys.md) | Rotación planeada o ante sospecha de compromiso de la clave de firma de SSO (dos pasos: publicar y retirar) | Borrador |
| [Particiones de auditoría](audit-partitions.md) | Crear meses nuevos de `audit_events`, alerta de margen y verificación diaria de la cadena | Borrador |

## Convenciones

- **Por definir**: un paso o comando que depende de infraestructura que aún no existe. Cada ensayo debe reemplazarlo por el valor real.
- **Responsables**: los roles propuestos aquí son una sugerencia; el plan fija la Raíz y los Administradores, pero no el equipo de guardia. Confirmar con el equipo.
- Nunca pegues secretos, DEK, tokens ni volcados de memoria en tickets, chats o este repositorio.
- Registra cada ejecución real o ensayo (fecha, quién, resultado, ajustes al runbook).
- Un incidente real activa el registro de [`threat-model.md`](../threat-model.md) ("Revisión").

## Plantilla

Un runbook nuevo se titula "Runbook: nombre de la operación", lleva debajo la advertencia de borrador pendiente de ensayo y contiene estas secciones, en este orden:

| Sección | Qué debe contener |
| --- | --- |
| Objetivo | Qué se logra y qué estado final se espera |
| Cuándo usarlo | Disparadores y señales (alertas, eventos). Cuándo no usarlo |
| Precondiciones | Accesos, autorizaciones, herramientas y estado previo del sistema |
| Pasos | Lista numerada; cada paso es una operación del plan y, si falta el comando concreto, se marca "por definir" |
| Verificación | Cómo se confirma que funcionó (pruebas, métricas, auditoría) |
| Rollback | Cómo se deshace, o qué hacer si falla a la mitad |
| Responsables | Quién ejecuta, quién aprueba y a quién se avisa |
| Historial de ensayos | Tabla con fecha, quién, resultado y cambios al runbook |

Los runbooks existentes de esta carpeta sirven de modelo.
