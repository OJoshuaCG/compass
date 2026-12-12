# ADR 0053: Aislamiento del generador de TOTP (propuesta para cumplir el requisito del ADR 0034)

- **Estado**: Aceptada (2026-12-01).
- **Actualización 2026-12-10:** producción ya no exige `TOTP_GENERATOR_MODE=remote`. La API vuelve a generar los códigos ella misma y el generador aparte queda como opción apagada ([ADR 0054](0054-totp-codes-in-api-process-again.md)).
- **Actualización 2026-12-01 (implementada):** COD-4 está construido: `GenerateTotpCode` (el único que descifra la semilla para emitir códigos), el proceso `main.totp-generator.ts` con el rol `iam_totp_generator` (migración `0051`: solo lectura, solo la versión vigente de `totp_uri`), el canal por socket Unix y el cliente `RemoteTotpCodeSource`; producción exige `TOTP_GENERATOR_MODE=remote`. Despliegue en el [runbook](../runbooks/totp-generator.md). Un hallazgo para la persona dueña: el generador no audita cada código ni aplica el tope por minuto (eso lo hace la API); quien tenga acceso al socket puede pedirle códigos sin esos controles, aunque nunca obtiene la semilla.
- **Actualización 2026-12-01:** la persona dueña eligió la opción B y la simplificó: el canal es un **socket local protegido por los permisos del sistema**, sin HMAC, marca de tiempo ni nonce (punto 4 de la decisión propuesta); la falla es cerrada; registrar, confirmar y exportar siguen en la API como riesgo residual aceptado; el generador corre en un segundo contenedor. Quitar el HMAC baja la defensa en profundidad: los jueces lo revisan al implementar (COD-4). Texto original de la propuesta:
- **Estado original**: Propuesta (2026-11-30). Escrita por el asistente a partir de lo que el código hace hoy; **la decisión es de la persona dueña** (toca criptografía y despliegue). Sin implementar.
- **Fecha**: 2026-11-30
- **Referencias**: [ADR 0013](0013-server-side-totp-generation.md); [ADR 0034](0034-totp-generator-in-api-process.md) (exige aislar antes de la puerta de producción); [ADR 0005](0005-in-memory-dek-cache.md); [ADR 0039](0039-single-instance-until-redis.md); [ADR 0043](0043-kms-encryption-context-bound-to-organization.md); [ADR 0045](0045-inbound-codes-mail-and-sms.md) (precedente de proceso con rol propio); `TODO.md` COD-4 y DEC-19.

## Contexto

El ADR 0034 deja el generador de TOTP dentro de la API en la fase 1b y exige aislarlo antes de producción, pero no dice **cómo**. Hoy, verificado en el código (2026-11-30):

- Para emitir un código (`ManageTotp`), la API lee el secreto cifrado, lo **descifra ella misma** con el módulo de criptografía y llama al puerto `TotpGenerator.codeAt(secretBase32, parámetros, instante)`, implementado por `OtplibTotpGenerator` en el mismo proceso (`container.ts`).
- El puerto **recibe el secreto en claro**. El ADR 0034 decía que detrás del puerto el generador podía moverse «sin cambiar los casos de uso»; eso es cierto solo si lo que se mueve es la librería, no el descifrado. Aislar de verdad la semilla exige cambiar la firma del puerto para que reciba una **referencia** (`credentialId` e instante) y no el secreto.
- La semilla descifrada también pasa por la API en otros flujos: **registrar y confirmar** un factor (la API lee el URI que entrega la persona y verifica el código que teclea; `ManageTotp` líneas ~165 y ~600) y **exportar** el secreto (acción excepcional con reautenticación, motivo y auditoría crítica).

Por tanto, aislar el generador **reduce** lo que un compromiso de la API puede ver (deja de descifrar semillas en el camino caliente, que es el uso diario de los operadores) pero **no lo elimina**: registrar, confirmar y exportar siguen necesitando la semilla en la API. Hay que decidir si eso es aceptable o si también se mueven.

## Opciones

| | A. Proceso hijo de la API | B. Proceso aparte que descifra él mismo (recomendada) | C. Servicio independiente con su propia clave KMS |
| --- | --- | --- | --- |
| Qué cruza la frontera | La API descifra y le pasa la semilla | Solo `{organización, credencial, instante}` hacia dentro y `{código, segundos}` hacia fuera | Igual que B |
| Quién descifra la semilla | La API | El generador, con credenciales y rol de base de datos propios | El generador, con una clave KMS distinta de la de la API |
| Qué gana | Aísla la librería y su memoria | La API deja de ver semillas al emitir códigos; mínimo privilegio como el sondeo de correo | Lo de B, más: comprometer la API no da acceso a la clave que abre semillas |
| Qué cuesta | Casi nada, pero **no aísla la semilla** | Un segundo proceso (misma imagen), un rol de base de datos, un canal autenticado, un cambio de puerto | Todo lo de B más una clave y una política KMS aparte y su ensayo |
| Veredicto | Descartada: no cumple el requisito | **Recomendada** | Reevaluar si se pasa de unos 20 clientes |

## Decisión propuesta (opción B)

1. Un proceso nuevo, `main.totp-generator.ts`, en la misma imagen (como `main.inbound-poll.ts`), con su rol de base de datos `iam_totp_generator`: `select` solo de las columnas de secretos de factor TOTP y de `data_keys`, bajo aislamiento por organización, y nada más. Las pruebas de mínimo privilegio se escriben como las del rol del sondeo y afirman lo que **no** puede hacer.
2. El generador descifra con el módulo de criptografía y devuelve solo el código vigente (y, si se pide, el siguiente) con los segundos que le quedan. **Nunca devuelve ni registra la semilla.**
3. La **autorización y la auditoría siguen en la API**, dentro de su transacción: el motor decide el permiso y el nivel, la API audita la emisión y recién entonces pide el código. El generador no decide permisos.
4. Canal: solo local (socket Unix en un volumen compartido, o `127.0.0.1` dentro de la red del contenedor), nunca expuesto; autenticación con un secreto compartido de despliegue y un HMAC con marca de tiempo y nonce por petición. Sin dependencias nuevas (módulos de Node).
5. **Falla cerrada:** si el generador no responde, la API responde un error propio y no genera el código por su cuenta. Es disponibilidad perdida a propósito.
6. El puerto cambia a `codeFor(credentialId, instante)`. `OtplibTotpGenerator` se queda dentro del generador, y la API usa un adaptador remoto. Una instancia, como en el ADR 0039.
7. Registrar, confirmar y exportar **siguen en la API** en esta primera entrega; se anota como riesgo residual aceptado y se reevalúa después de la prueba de penetración.

## Qué necesito que decidas (DEC-19)

1. ¿Opción B o C? (Mi recomendación: B ahora.)
2. ¿Es aceptable que registrar, confirmar y exportar sigan viendo la semilla en la API, o se mueven en esta misma tarea? (Recomendación: aceptable por ahora; se mueve la verificación del registro si el pentest lo pide.)
3. ¿Falla cerrada si el generador cae, sabiendo que los operadores se quedan sin códigos hasta que vuelva?
4. ¿El generador corre como un segundo contenedor de Dokploy o como un segundo proceso en el mismo contenedor? (Recomendación: segundo contenedor, para que reiniciar uno no tumbe al otro.)

## Plan si se aprueba (tamaño M a L)

1. Cambiar el puerto y su adaptador en proceso a `codeFor`, sin mover nada todavía (los casos de uso y sus pruebas pasan igual). Ruta protegida: encargo de la persona dueña.
2. Migración nueva: rol `iam_totp_generator` con sus `grant` y pruebas de mínimo privilegio y aislamiento entre organizaciones.
3. `main.totp-generator.ts`, el canal con HMAC, el adaptador remoto y la configuración validada al arrancar (`config.ts`).
4. Despliegue y runbook: servicio nuevo en `docs/deployment.md`, simulacro de caída del generador.
5. Pruebas: ninguna respuesta ni registro contiene la semilla; el generador se niega a responder sin HMAC válido, con marca de tiempo vencida o con un nonce repetido; con el generador caído la API falla cerrada y audita; mutación manual de cada regla; los dos jueces ciegos en cada tramo y revisión humana de las pruebas.

## Alternativas consideradas

- **Dejarlo en la API con más mitigaciones**: descartada, el ADR 0034 lo define como requisito de cierre.
- **Mover también el registro, la confirmación y la exportación al generador**: más aislamiento, pero la exportación existe justamente para entregar la semilla a una persona autorizada, y mover la confirmación obliga a que el generador reciba el URI en claro. _(inferida)_

## Consecuencias

- **Positivas**: un compromiso de la API deja de dar semillas por el camino de uso diario; el modelo de privilegios queda igual al del sondeo de correo, ya probado.
- **Negativas o costos**: un proceso, un rol y un secreto más que operar; los códigos dependen de que el generador esté vivo; el riesgo residual de registrar, confirmar y exportar sigue en la API.
- **Verificación**: las pruebas del plan, el simulacro de caída y la prueba de penetración externa, que debe incluir el canal entre procesos.
