# Comandos: transferir la Raíz (borrador)

Completa el runbook [transfer-root](../runbooks/transfer-root.md). Leyenda y advertencias en el [README](README.md).

**Actualización 2026-11-30:** la transferencia de la Raíz está construida ([ADR 0048](../adr/0048-root-transfer-and-emergency-code-reissue.md)); las siete decisiones de negocio de J3 se tomaron el 2026-11-04. La versión anterior de este archivo decía que no estaba implementada; sigue en el historial de git.

| Línea del runbook | Estado | Comando o razón |
| --- | --- | --- |
| Paso 1 · Iniciar la transferencia | **Existe** | Pantalla `/root-transfer` o `POST /root-transfer` con `{ "targetUserId": "<id>" }`; consulta con `GET /root-transfer`. |
| Paso 2 · Aceptación del destino | **Existe** | Pantalla `/root-transfer` o `POST /root-transfer/accept`. |
| Paso 4 · Cancelar durante la espera | **Existe** | `DELETE /root-transfer`. |
| Paso 5 · Completar al cumplirse las 72 horas | **Existe**, sin programar | `node dist/main.complete-root-transfers.js` (`pnpm --filter @iam/api complete-root-transfers`), cada hora desde el cron del anfitrión; el cron es `TODO.md` OPS-1. |
| Paso 7 · Emitir los códigos de emergencia nuevos | **Existe** | `ORG_SLUG=<slug> PROVISION_DATABASE_URL=<conexión de administración> pnpm --filter @iam/api reissue-emergency-codes`. Los custodios están decididos (Compa1, grupo A; Compa2, grupo B); el procedimiento de entrega sigue **por definir**. |
| Si la nueva Raíz pierde acceso antes de tener códigos nuevos | **Existe**, con una salvedad | `recover-root` ([recover-root.md](../runbooks/recover-root.md)). Al completarse la transferencia los códigos anteriores quedan anulados: mientras no se reemitan no hay recuperación de emergencia (runbook, paso 7). |

Nada de esto se ha ensayado (`TODO.md` OPS-6).
