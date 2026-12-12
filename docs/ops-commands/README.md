# Comandos de operaciones (borrador)

Reúne, en un solo lugar, los comandos que los [runbooks](../runbooks/README.md) dejan como "por definir" (`TODO.md` OPS-5, antes L2). **Ningún comando de esta carpeta se ha ejecutado.** Los runbooks no se modificaron: cuando un comando se ensaye (`TODO.md` OPS-6, antes Q1), se pasa al runbook y aquí se marca como ensayado.

## Cómo leerlo

Cada paso lleva una de tres etiquetas:

| Etiqueta | Significa |
| --- | --- |
| **Existe** | El comando o el mecanismo ya está en el repositorio; se cita dónde. |
| **Propuesto** | Herramienta estándar (PostgreSQL, AWS CLI) con los datos del proyecto. Falta ensayarlo en un entorno aislado. |
| **Por definir** | No se puede escribir sin una decisión o sin código que no existe. Se dice cuál. |

Los valores entre `<...>` son datos que hoy no están fijados.

## Archivos

| Archivo | Runbook que completa | Resumen |
| --- | --- | --- |
| [restore-backup.md](restore-backup.md) | `restore-backup` | Restaurar la base desde los volcados en Wasabi. Hay un desajuste con el runbook: ver abajo. |
| [rotate-dek.md](rotate-dek.md) | `rotate-dek` | Casi todo ya existe. Quedan dos huecos reales, uno de ellos es código que falta. |
| [incident-response.md](incident-response.md) | `data-breach-response` y `compromised-user-or-server-response` | Rotar credenciales y revisar el uso del KMS. |
| [transfer-root.md](transfer-root.md) | `transfer-root` | El flujo está construido (API, pantalla `/root-transfer` y comando periódico `complete-root-transfers`); quedan el cron y el ensayo. |

## Lo que cambia el panorama (léelo antes de ensayar)

1. **El runbook de restauración describe una infraestructura que ya no es la elegida.** Habla de PITR de 35 días y snapshots entre regiones (un servicio administrado). La decisión C1 (2026-10-28) fue PostgreSQL en servidor dedicado, con `pg_dump` programado por cron y copias en Wasabi. Con volcados no existe recuperación a un instante: el punto de recuperación es la hora del volcado.
2. **La frecuencia del volcado define el RPO real.** El plan pedía un RPO de 5 minutos (C2, "a validar"); la decisión vigente es `pg_dump` cada hora a Wasabi, con **RPO de 1 hora y RTO de 4 horas** (`docs/handoff.md` §5). Un RPO más corto exigiría archivado continuo de WAL, que sería otra decisión. El script y el cron de los volcados aún no existen (`TODO.md` OPS-3).
3. **Los volcados contienen datos personales y secretos cifrados**, y el volcado de roles contiene hashes de contraseñas de base de datos. Se deben cifrar antes de salir del servidor. Cómo (herramienta y custodia de la clave) está **por definir** (`TODO.md` OPS-3).
4. **No está fijado cómo se autentica la API contra AWS KMS.** `apps/api/src/app/config.ts` solo pide `AWS_KMS_KEY_ID` y `AWS_REGION`: las credenciales las resuelve el SDK con su cadena por defecto, así que llaves de un usuario de IAM o un rol se eligen al desplegar. Los comandos de revocar el acceso al KMS dependen de esa elección.

## Decisiones que desbloquean lo "por definir"

| Decisión | Desbloquea |
| --- | --- |
| Script, cifrado y cron de los volcados horarios (`TODO.md` OPS-3; RPO 1 h y RTO 4 h ya decididos) | Restaurar respaldo |
| Bucket, prefijo y cifrado de los volcados en Wasabi | Restaurar respaldo |
| Cómo se autentica la API contra AWS | Incidente de servidor comprometido |
| Política de retención (antes C9; revisión legal externa descartada el 2026-12-04) | Destruir DEK retiradas |
| Procedimiento de custodia al entregar los códigos reemitidos | Transferir la Raíz (las 7 preguntas de J3 ya se decidieron el 2026-11-04, [ADR 0048](../adr/0048-root-transfer-and-emergency-code-reissue.md)) |
