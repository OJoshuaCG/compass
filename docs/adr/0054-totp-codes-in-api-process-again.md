# ADR 0054: Los códigos TOTP vuelven a generarse dentro de la API

- **Estado**: Aceptada (2026-12-10). Reemplaza la exigencia de producción del [ADR 0053](0053-totp-generator-isolation.md) y el requisito de aislamiento del [ADR 0034](0034-totp-generator-in-api-process.md).
- **Fecha**: 2026-12-10
- **Referencias**: [ADR 0013](0013-server-side-totp-generation.md); [ADR 0034](0034-totp-generator-in-api-process.md); [ADR 0053](0053-totp-generator-isolation.md); `CLAUDE.md` «Alcance: sistema interno»; [runbook del generador](../runbooks/totp-generator.md).

## Contexto

Desde COD-4 (ADR 0053) producción exigía `TOTP_GENERATOR_MODE=remote`: un segundo contenedor de Dokploy con la misma imagen, un volumen compartido para el socket, el rol `iam_totp_generator` con login y contraseña propios y una credencial de KMS aparte. El primer despliegue en Dokploy (2026-12-10) falló porque la migración `0051` no encontró ese rol, y quedaban pendientes el contenedor, el volumen y la credencial.

Ese proceso aparte protege las semillas del 2FA si **alguien de fuera toma el control del proceso de la API**. El 2026-12-04 la persona dueña fijó que Compass es un sistema interno cuya amenaza es el error propio y el acceso interno indebido, no un atacante externo dirigido, y que todo control extra debe nombrar el incidente real que evita.

## Decisión

Decisión de la persona dueña en el chat del 2026-12-10 («1 sí»): los códigos TOTP se generan **dentro de la API**, también en producción.

1. `TOTP_GENERATOR_MODE=in-process` es el valor por defecto y producción ya no exige `remote` (`apps/api/src/app/config.ts`).
2. El modo `remote`, el proceso `main.totp-generator.ts` y su runbook se conservan como opción: no hay que desplegarlos. Si se reevalúa la amenaza externa (por ejemplo, tras una prueba de penetración, DEC-1), se activa con variables, sin cambiar código.
3. El rol `iam_totp_generator` sigue existiendo, sin login, porque la migración `0051`, ya aplicada, comprueba que exista. Lo crea el `bootstrap` y no necesita contraseña.
4. El piso no cambia: solo el módulo de criptografía descifra, la API autoriza con el motor de acceso y audita cada código emitido en la misma transacción, y el tope por minuto sigue igual.

## Alternativas consideradas

- **Mantener el generador aparte (ADR 0053)**: protege de un compromiso externo de la API, amenaza fuera del alcance de un sistema interno, a cambio de un contenedor, un volumen, un rol con contraseña y una credencial de KMS más que operar.
- **Quitar también el código del modo `remote`**: más limpio, pero borra código probado en una ruta protegida sin ganar nada en la operación; se conserva apagado. _(inferida)_

## Consecuencias

- **Positivas**: un despliegue con un solo contenedor de la API; dos contraseñas de base de datos en vez de tres (más la del correo entrante, si se usa).
- **Negativas o costos**: si alguien de fuera tomara el control del proceso de la API, podría descifrar las semillas del 2FA de las organizaciones a las que llegue. Es el mismo riesgo que ya aceptaba el ADR 0053 para registrar, confirmar y exportar.
- **Verificación**: `apps/api/src/app/config.test.ts` (producción arranca con `in-process` y `remote` sigue exigiendo la ruta del socket) y las pruebas e2e del generador, que siguen cubriendo el modo `remote`.
