# Runbook: Regenerar la contraseña inicial extraviada de la Raíz

> **Borrador, pendiente de ensayo antes de producción.** Hay un comando propio para el caso más común (la Raíz nunca entró): `regenerate-root-password`, la **Salida 0**. Las otras dos salidas cubren a una Raíz que ya entró y marcan **por definir** lo que falta.

Referencias: [Dar de alta una organización](provision-organization.md); [Recuperar a la Raíz](recover-root.md); [ADR 0037](../adr/0037-root-recovery-dual-custody.md); [ADR 0027](../adr/0027-emergency-codes-root-reset-model.md).

## Objetivo

Que la Raíz recién dada de alta, que perdió o nunca recibió su contraseña inicial, pueda entrar y cambiarla. Estado final: la Raíz tiene una contraseña de un solo uso conocida solo por ella y la cambia al entrar.

## Qué hay que saber

- El comando de alta imprime **una sola vez** la contraseña inicial (24 caracteres en grupos de 6, de un solo uso, con cambio obligatorio) y los ocho códigos de emergencia. **No se pueden volver a mostrar.**
- La Raíz recién dada de alta queda en estado `invited` hasta que entra y cambia la contraseña.
- Una Raíz que **ya** cambió su contraseña no entra aquí: use [Usar un código de emergencia](use-emergency-code.md) (conserva contraseña) o [Recuperar a la Raíz](recover-root.md) (perdió todo).

## Cuándo usarlo

- La contraseña inicial no se anotó, se perdió la salida del comando o se entregó a quien no debía.
- La Raíz nunca llegó a entrar.
- **No sirve** si la Raíz ya completó su primer acceso.

## Precondiciones

- Acceso de operaciones a la conexión de administración (`PROVISION_DATABASE_URL`). La API nunca ejecuta estos comandos.
- Saber **si se conservan los códigos de emergencia** de los dos custodios (grupos A y B).
- Identidad de la Raíz y motivo verificados por un canal independiente.
- Canal de entrega: uno distinto al del correo de invitación, por ejemplo una llamada o un mensaje que se borra. La contraseña es de un solo uso y se cambia al primer ingreso. Un enlace de un solo uso en lugar de la contraseña impresa quedó diferido (ver «Diferido» en `TODO.md`).

## Pasos

Elige la salida según el caso.

### Salida 0: la Raíz nunca completó su alta (lo más común)

Sirve mientras la Raíz está `invited` y todavía no registró ningún factor (ni app de autenticación ni passkey). No necesita a los custodios ni sus códigos.

1. Define `PROVISION_DATABASE_URL` y `ORG_SLUG` y ejecuta `pnpm --filter @iam/api regenerate-root-password` (en el despliegue, `node dist/main.regenerate-root-password.js`).
2. Copia la contraseña inicial que imprime: se muestra una sola vez y la anterior deja de servir.
3. Entrégala por el canal de las precondiciones. La Raíz entra, la cambia y registra su segundo factor.

El comando también cierra las sesiones que la Raíz tuviera abiertas con la contraseña vieja. Si no hay organización ni Raíz, si la Raíz ya entró, si está suspendida o si `recover-root` la dejó pendiente, el comando se rechaza (`ROOT_PASSWORD_REGENERATION_REJECTED`, con un mensaje único que no dice cuál fue la causa) y, si la Raíz existe, deja una negación en la auditoría. Una Raíz que ya entró exige a los dos custodios: sigue con la Salida 1.

### Salida 1: se conservan los códigos de los dos custodios

1. Comprueba que la organización se dio de alta **después** de la migración 0013 (sus códigos tienen custodio asignado). Las anteriores las rechaza el comando.
2. Convoca a los dos custodios y sigue [Recuperar a la Raíz](recover-root.md): el comando `recover-root` genera una **contraseña inicial nueva**, deja a la Raíz en `invited` y reemite los ocho códigos.
3. Confirma con el equipo (**por confirmar** y ensayar) que el comando acepta a una Raíz que nunca había entrado: su estado `invited` lo permite, pero no está probado como caso propio.
4. Entrega la contraseña a la Raíz por el canal seguro y destruye los papeles de los códigos viejos.

### Salida 2: no se conservan los códigos, o los custodios no están

1. **Si la organización no tiene uso** (sin personas invitadas, sin cuentas, sin secretos): descártala y repite el alta con otro identificador (`ORG_SLUG` distinto) siguiendo [Dar de alta una organización](provision-organization.md). Descartar la organización exige **intervención directa en la base de datos** (procedimiento **por definir**: hoy no está documentado ni ensayado). Obtén la autorización de la dirección y registra qué se borró.
2. **Si la organización ya tiene datos**: no la descartes. No hay recuperación dentro del sistema sin los códigos; es el caso de la **caída total** ([Caída total con sobres sellados](total-outage.md), paso 7) y requiere administración directa de la base de datos (**por definir**).
3. En ambos casos, ninguna persona con rol de Administrador puede restablecer a la Raíz.

## Verificación

- La Raíz entra con la contraseña de un solo uso y se le obliga a cambiarla.
- La auditoría tiene el evento correspondiente (`auth.root_recovered` en la salida 1; el alta nueva en la salida 2).
- La contraseña vieja y los códigos viejos ya no sirven.
- La salida del comando se limpió de la pantalla y del historial del shell.

## Rollback

- El comando de recuperación es atómico: si falla, vuelve a ejecutarlo.
- Si se perdió la nueva contraseña antes de entregarla, repite la salida elegida (la contraseña no se puede recuperar); en la salida 1 consume códigos de los custodios, así que confirma que les quedan vigentes.
- Una organización descartada no se recupera: solo con el respaldo de la base ([Restaurar respaldo](restore-backup.md)).

## Responsables

| Rol (propuesto) | Responsabilidad |
| --- | --- |
| Operaciones | Ejecuta los comandos con la conexión de administración y entrega la contraseña |
| Custodios A y B | Aportan sus códigos en la salida 1 |
| Dirección o dueño de la organización | Autoriza descartar una organización sin uso |
| Raíz | Entra, cambia la contraseña y registra sus factores |

## Historial de ensayos

| Fecha | Quién | Resultado | Cambios al runbook |
| --- | --- | --- | --- |
| (sin ensayar) | | | |
