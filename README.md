<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="site/assets/logos/compass-horizontal-bold-dark.svg" />
    <img src="site/assets/logos/compass-horizontal-bold-light.svg" alt="Compass" width="320" />
  </picture>
</p>

# Compass: plataforma interna de identidad, accesos y bóveda

**Presentación del proyecto:** [ojoshuacg.github.io/compass](https://ojoshuacg.github.io/compass/)

Una herramienta interna para que un equipo pequeño gestione **quién puede entrar a qué**, y para guardar y compartir de forma segura las **cuentas de plataformas externas** (por ejemplo, redes sociales) con sus segundos factores de verificación. Cada acceso importante queda registrado en una bitácora que nadie puede reescribir.

Está pensada para una sola organización de unas tres personas operando, aunque el diseño ya permite crecer a varias. Guarda secretos reales de la empresa, así que en cada decisión **la seguridad pesa más que la velocidad**.

## Nombre

El producto se llama **Compass**. Los nombres técnicos conservan `iam` (paquetes `@iam/*`, roles de base de datos `iam_app`, `iam_migrator`, `iam_auth_reader` e `iam_inbound_worker`) porque cambiarlos exigiría migraciones y tocar bases ya creadas, sin ningún beneficio para quien usa la herramienta.

## Qué resuelve

- **Personas y jerarquía.** Cuatro niveles (Raíz, Administrador, Líder y Operador). Cada persona solo gestiona a quien está por debajo de ella en su propia línea de responsabilidad.
- **Entrada segura.** Nadie se registra por su cuenta: se entra por invitación, con contraseña y un segundo factor obligatorio.
- **Bóveda compartida.** Las credenciales se comparten con niveles de acceso claros (usar, ver, editar, gestionar) y los secretos viven cifrados.
- **Segundo factor centralizado.** Un operador puede usar el código de una cuenta sin llegar a conocer el secreto que lo genera.
- **Registro a prueba de manipulación.** Quién hizo qué, cuándo y con qué resultado, incluidas las acciones que se negaron.
- **Salida ordenada.** Cuando alguien deja el equipo, se cierra su acceso y se señalan los secretos que conoció para cambiarlos.

## En qué punto está

El estado de cada fase está en el [traspaso](docs/handoff.md) §1 y lo que falta, con su identificador, en [`TODO.md`](TODO.md).

**Todavía no debe cargarse ninguna credencial real.** Antes hace falta terminar la fase 1 y pasar una prueba de penetración externa.

## Requisitos

| Necesitas | Versión | Para qué |
| --- | --- | --- |
| Node.js | 24 o superior | Ejecutar y construir el proyecto |
| pnpm | 10 | Instalar dependencias y lanzar las tareas |
| Podman o Docker | Cualquiera reciente | Levantar una base de datos de pruebas y el entorno local |
| Google Chrome | Reciente, instalado en el sistema | Pruebas en navegador real (no se descarga ningún navegador) |
| Aplicación autenticadora | Cualquiera compatible | Para registrar tu segundo factor al probar a mano |
| Nombre de dominio y servidor de correo del dominio | Solo fuera de tu equipo | Las llaves de acceso (passkeys) no funcionan con una dirección IP, y las invitaciones reales salen por el correo del dominio de la organización |

Sistema probado: Linux. Cuenta con unos 4 GB de memoria libres y conexión a internet la primera vez (se descargan dependencias e imágenes).

## Primeros pasos

1. **Obtén el código** y entra en la carpeta del proyecto.
2. **Instala las dependencias** con `pnpm install`.
3. **Si usas Podman** (con Docker no hace falta nada), activa su servicio de usuario con `systemctl --user enable --now podman.socket` y define dos variables de entorno antes de lanzar las pruebas: `DOCKER_HOST` con la dirección del servicio de Podman de tu usuario (`unix:///run/user/<tu id>/podman/podman.sock`) y `TESTCONTAINERS_RYUK_DISABLED` con el valor `true` (desactiva un contenedor de limpieza que Podman sin privilegios no admite).
4. **Comprueba que todo funciona** con `pnpm build` y luego `pnpm test`. Si ambos terminan sin errores, el entorno está listo.
5. **Pruébalo a mano** con `pnpm stack`. Compila la plataforma, levanta una base de datos temporal, crea una organización de ejemplo y te muestra la dirección de la aplicación (en `localhost`, no en una IP, porque las llaves de acceso lo exigen), el correo y la contraseña de la persona Raíz y la dirección del buzón de pruebas. No genera códigos de emergencia. Los datos se borran al detenerlo con Ctrl+C.
6. **Si necesitas datos que no se borren**, corre la plataforma en tu equipo conectada a una base de datos de pruebas en otro servidor. Las credenciales van en `.env.local` y `.env.setup.local`, copiados de las plantillas `.env.example` y `.env.setup.example`. Los pasos están en [Correr la API local contra una base de pruebas externa](docs/deployment.md#11-correr-la-api-local-contra-una-base-de-pruebas-externa). Nunca uses ahí una base ni credenciales de producción.

### Pruebas más ligeras (opcional)

**Salida mínima.** `pnpm test` corre todo y `pnpm test:quick` solo lo que depende de lo que cambiaste sin commitear (con `pnpm test:quick HEAD~1`, lo del último commit). Ninguno imprime nada por las pruebas que pasan: muestran cada falla en pocas líneas (archivo, prueba, qué se esperaba) y una última línea con el conteo, por ejemplo `✓ 5379 pruebas en 400 archivos`. Cualquier opción de Vitest, como `--project @iam/web` o `--project integration`, va después y limita a un paquete. Es un solo Vitest desde la raíz, no `turbo run test`: tarda lo mismo y pasó de unas 2000 líneas a una. Con `test:quick`, si cambia código que otros paquetes importan ya compilado (`db/src`, `db/migrations`, `packages/contracts/src`) o `package.json` y la configuración de Vitest, corre todo, porque ahí no se puede saber qué depende de qué. `pnpm test` sigue siendo la verificación completa al cerrar cada unidad; los scripts de cada paquete (`pnpm --filter <paquete> test`) conservan la salida normal de Vitest.

**Un solo PostgreSQL para las pruebas.** Por defecto cada `pnpm test` levanta y destruye un PostgreSQL en contenedor por paquete (`db` y `api`), en memoria y sin escritura segura a disco (las pruebas no necesitan sobrevivir a una caída). Si corres las pruebas seguido, deja **uno** encendido:

1. `pnpm test:db:start` lo levanta (o lo reutiliza si ya existe) en `127.0.0.1:55432`, con límite de 4 GB y datos en disco sin `fsync`. El usuario `test` y su contraseña son de pruebas, no secretos. Con Docker: `CONTAINER_ENGINE=docker pnpm test:db:start`.
2. No hay que configurar nada más: si responde en esa dirección, `pnpm test`, `pnpm test:quick` y `test:integration` lo usan solos y, al terminar, borran solo las bases de su corrida (las de una corrida cancelada se borran en la siguiente, pasada una hora). Con otro servidor, define `TEST_DATABASE_ADMIN_URL` con su URL de administración (debe ser superusuario).
3. `pnpm test:db:stop` lo apaga. Si lo detienes o se cae, las pruebas vuelven a levantar su contenedor desechable sin avisar.

Las pruebas de latencia de la auditoría (`pnpm test:latency`) ignoran este servidor: usan siempre su propio contenedor con escritura segura a disco, porque miden tiempos de bloqueo que una base sin esa escritura escondería. El e2e (`pnpm e2e`) tampoco lo usa.

### Probarlo como usuario

1. Abre la dirección que imprimió `pnpm stack` y entra con el correo y la contraseña de la Raíz.
2. El sistema te pide cambiar la contraseña inicial: escribe la actual y elige una nueva.
3. Registra el segundo factor: escanea el código QR con tu aplicación autenticadora y escribe el código de seis dígitos. Guarda los diez códigos de recuperación que se muestran **una sola vez**.
4. Entra a **Seguridad** y agrega una llave de acceso (passkey) con la huella, el rostro o la llave de seguridad de tu dispositivo. Es opcional; si la agregas, al volver a entrar puedes usarla en lugar del código de la aplicación.
5. Entra a **Usuarios** e invita a alguien. El correo no se envía de verdad: el entorno local publica el último mensaje en un buzón de pruebas cuya dirección también imprime `pnpm stack`. Puedes reenviar la invitación desde la pestaña de invitaciones.
6. Abre el enlace de la invitación en otra ventana privada, elige una contraseña y registra su segundo factor.
7. De vuelta como Raíz, abre la pestaña de gestión de equipo en **Usuarios** para suspender, reactivar, cambiar el rango, transferir, cerrar las sesiones o desactivar a la persona invitada.
8. Revisa **Mis sesiones** para ver tus sesiones abiertas y cerrar las demás, y **Roles** para crear un rol con tus propios permisos.

### Otras tareas habituales

| Quiero | Comando |
| --- | --- |
| Verificar formato, tipos y reglas de estilo | `pnpm format:check`, `pnpm typecheck`, `pnpm lint` |
| Ejecutar las pruebas del sistema | `pnpm test` |
| Ejecutar las pruebas en navegador real (accesibilidad, pantallas y llaves de acceso) | `pnpm build` y luego `pnpm e2e` |
| Ejecutar además los flujos completos de identidad y bóveda | `pnpm build` y luego `pnpm e2e:full` |
| Trabajar solo en la interfaz web con recarga en vivo | `pnpm --filter @iam/web dev` |
| Correr la plataforma contra una base de pruebas externa (preparación una vez, después solo `local:api`). Pasos en la [guía de despliegue](docs/deployment.md#11-correr-la-api-local-contra-una-base-de-pruebas-externa) | `pnpm local:bootstrap`, `pnpm local:migrate`, `pnpm local:provision`, `pnpm local:api` |
| Dar de alta una organización con su Raíz (operaciones, con una conexión de administración a la base de datos); imprime una sola vez la contraseña inicial y los ocho códigos de emergencia, que hay que entregar a dos custodios. Pasos en el [runbook de alta](docs/runbooks/provision-organization.md) | `pnpm --filter @iam/api provision` |
| Regenerar la contraseña inicial de una Raíz que nunca completó su alta (operaciones, con una conexión de administración). Imprime la contraseña una sola vez. Pasos en el [runbook](docs/runbooks/regenerate-root-initial-password.md) | `pnpm --filter @iam/api regenerate-root-password` |
| Recuperar a la Raíz que perdió contraseña y factores (exige a los dos custodios). Pasos en el [runbook de recuperación](docs/runbooks/recover-root.md) | `pnpm --filter @iam/api recover-root` |
| Purgar los datos temporales vencidos (operaciones, con una conexión de administración). Diseño en el [ADR 0038](docs/adr/0038-purge-expired-ephemeral-rows.md) | `pnpm --filter @iam/api purge-expired` |
| Anclar cada día la cabeza de la cadena de auditoría de cada organización en un bucket inmutable de Wasabi (operaciones; una vez al día, con variables `AUDIT_ANCHOR_S3_*`). Si falla, alerta a la Raíz. Pasos en el [runbook del ancla](docs/runbooks/anchor-audit.md) y diseño en el [ADR 0042](docs/adr/0042-audit-chain-external-anchoring.md) | `pnpm --filter @iam/api anchor-audit` |
| Verificar cada día que la copia inmutable de la auditoría (el ancla) coincide con la base: que el evento anclado sigue existiendo, que la cadena no retrocede y que los manifiestos se encadenan (operaciones; una vez al día después del ancla, con variables `AUDIT_ANCHOR_S3_*` y una credencial de solo lectura `AUDIT_ANCHOR_VERIFY_S3_*`). Solo lee. Pasos en el [runbook de la verificación](docs/runbooks/verify-audit-anchors.md) | `pnpm --filter @iam/api verify-audit-anchors` |
| Sondear los buzones de correo entrantes para los códigos de segundo factor (operaciones, con rol y entorno propios; solo si se usan los códigos entrantes). Pasos en el [runbook del sondeo](docs/runbooks/inbound-poll.md) | `pnpm --filter @iam/api inbound-poll` |
| Correr el proceso generador de códigos TOTP (opcional: servicio en escucha con su propio rol de base de datos; por defecto la API genera los códigos ella misma, ADR 0054). Pasos en el [runbook](docs/runbooks/totp-generator.md) | `pnpm --filter @iam/api totp-generator` |
| Vigilar las señales de operación y avisar a la Raíz (picos de ingresos fallidos y de negaciones, desfase del reloj, rotaciones vencidas y eventos críticos de la auditoría; operaciones, cada 5 minutos). Pasos en el [runbook](docs/runbooks/operational-signals.md) | `pnpm --filter @iam/api check-operational-signals` |
| Vincular los chats de Telegram de quienes reciben los avisos de seguridad y desvincular a quien perdió el permiso (operaciones, cada minuto). Pasos en el [runbook](docs/runbooks/telegram-recipient-linking.md) | `pnpm --filter @iam/api link-telegram-recipients` |
| Alinear a mano los permisos de los roles de sistema con las plantillas de la versión desplegada. La imagen de producción ya lo hace sola en cada arranque. Pasos en el [runbook de alta](docs/runbooks/provision-organization.md) | `pnpm --filter @iam/api sync-system-roles` |
| Recifrar los secretos tras rotar la clave de datos de una organización. Pasos en el [runbook de rotación](docs/runbooks/rotate-dek.md) | `pnpm --filter @iam/api reencrypt` |

## Cómo está organizado

| Carpeta | Qué contiene |
| --- | --- |
| `apps/api` | El servicio principal (reglas de negocio, seguridad y acceso a datos) |
| `apps/web` | La aplicación web |
| `packages` | Piezas compartidas: componentes visuales, textos en español e inglés, contratos entre servicio y web, configuración común |
| `db` | Las migraciones de la base de datos y sus pruebas |
| `e2e` | Pruebas en navegador real y el entorno local completo |
| `site` | La página de presentación del proyecto (estática, para GitHub Pages) y una copia de los logos |
| `docs` | Toda la documentación |
| `odd` | Trabajos con encargo de la persona dueña: qué se pidió y qué se decidió |

## Página de presentación

La carpeta [`site/`](site/index.html) contiene una página estática que explica qué es Compass, con los mismos colores y los dos temas (oscuro y claro) de la aplicación. No necesita instalar nada ni compilar: se puede abrir `site/index.html` directamente en el navegador. Funciona en pantallas de escritorio y en dispositivos móviles.

- **Publicación.** Un flujo de GitHub Actions (`.github/workflows/pages.yml`) la publica en GitHub Pages cada vez que cambia algo dentro de `site/` en la rama principal. La primera vez hay que activar Pages en el repositorio: **Settings → Pages → Source: GitHub Actions**. Su dirección es [https://ojoshuacg.github.io/compass/](https://ojoshuacg.github.io/compass/). En repositorios privados, Pages depende del plan de GitHub.
- **Logos.** La carpeta `site/assets/logos/` guarda una copia de los logos que viven en `apps/web/public/`, porque la página se publica sola y no puede leer fuera de `site/`. Si cambia un logo, hay que actualizar las dos copias.
- **Colores.** Salen de los tokens de la aplicación (`packages/ui/src/styles/tokens.css`). Si cambia el sistema visual, se actualizan también en `site/styles.css`.
- **Idioma.** El texto base está en español y un botón de la barra superior cambia entre español e inglés (recuerda la elección y, la primera vez, usa el idioma del navegador). Las traducciones al inglés viven en `site/i18n.js`, indexadas por el texto en español: si se cambia un texto de `site/index.html`, hay que actualizar también esa entrada.
- **Contenido.** Resume lo que dice esta documentación y no la reemplaza. Mientras la fase 1 no termine, la página avisa que no se cargan credenciales reales: si cambia el estado del proyecto, hay que actualizar también la sección «Estado» de la página.

## Dónde leer más

| Si quieres... | Lee |
| --- | --- |
| Retomar el proyecto en otro equipo | [`docs/handoff.md`](docs/handoff.md) |
| Entender qué hace el producto y qué reglas aplica | [`docs/business/`](docs/business/README.md) |
| Ver el diseño completo y las decisiones | [`plan.md`](plan.md) y [`docs/adr/`](docs/adr/README.md) |
| Entender cómo encajan las piezas | [`docs/architecture.md`](docs/architecture.md) |
| Conocer las amenazas contempladas | [`docs/threat-model.md`](docs/threat-model.md) |
| Correrlo en tu equipo o desplegarlo con Dokploy | [`docs/deployment.md`](docs/deployment.md) |
| Operar el sistema (alta de una organización, correo, una sola instancia) o saber qué hacer ante un incidente | [`docs/runbooks/`](docs/runbooks/README.md) |
| Saber qué falta | [`TODO.md`](TODO.md) |
| Ver el detalle de cada trabajo grande | [`odd/tasks/`](odd/tasks/README.md) |
| Ver todo el índice | [`docs/README.md`](docs/README.md) |
| Ver la presentación pública del proyecto | [Página de Compass](https://ojoshuacg.github.io/compass/) (carpeta [`site/`](site/index.html)) |

## Cómo se colabora

- Los cambios se hacen en pasos pequeños, con mensajes de commit en el formato convencional y revisión de una persona. Lo que toca identidad, permisos, cifrado, auditoría o el aislamiento de datos requiere dos revisores.
- No se agregan dependencias sin aprobación humana.
- El repositorio tiene remoto en GitHub; los cambios se suben solo cuando una persona lo pide. La verificación automática (CI) está definida y todavía no se ha ejecutado allí.
- El código y los nombres técnicos están en inglés; los comentarios y la documentación, en español.
- Las reglas para trabajar con asistentes de inteligencia artificial están en [`CLAUDE.md`](CLAUDE.md).

## Seguridad

Nunca se guardan secretos en el repositorio ni en los registros. Los hallazgos de seguridad se comunican por un canal privado a las personas responsables del proyecto (canal por definir antes de producción).
