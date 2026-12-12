# Gobernanza: auditoría, bajas, salud y acceso temporal

**Fuente en el plan:** "Gobernanza: auditoría, bajas, salud y acceso temporal" (incluye "Auditoría", "Bajas con rotación", "Salud de credenciales" y "Acceso temporal (JIT)"), "Observabilidad y seguridad operativa" (alertas, respuesta a incidentes y cumplimiento), "Modelo de autorización" (niveles y permisos) y "Decisiones cerradas (ADR)" (decisión 016).

Estas cuatro capacidades convierten al sistema en algo mejor que una hoja de cálculo con contraseñas: permiten saber quién accedió a qué, cerrar el acceso de quien se va, ver el riesgo acumulado y reducir el acceso permanente. Los personajes de los ejemplos están en el [glosario](README.md#personajes-de-los-ejemplos).

## Contenido

1. [Auditoría](#1-auditoría)
2. [Bajas con rotación](#2-bajas-con-rotación)
3. [Salud de credenciales](#3-salud-de-credenciales)
4. [Acceso temporal con aprobación](#4-acceso-temporal-con-aprobación)
5. [Alertas críticas y señales de operación](#5-alertas-críticas-y-señales-de-operación)
6. [Respuesta a incidentes](#6-respuesta-a-incidentes)
7. [Datos personales](#7-datos-personales)
8. [Reglas numeradas](#8-reglas-numeradas)
9. [Preguntas abiertas](#9-preguntas-abiertas)

## 1. Auditoría

La auditoría es el registro de **quién hizo qué y cuándo**. Es la evidencia que permite investigar un incidente y rendir cuentas.

### 1.1 Qué garantiza

| Garantía | Qué significa |
| --- | --- |
| No se puede alterar | Los eventos solo se agregan; ninguna persona ni la propia aplicación puede modificarlos o borrarlos |
| Cadena verificable | Cada evento incluye una huella del anterior, de modo que cualquier alteración rompe la cadena. Una verificación diaria comprueba la cadena de cada organización y alerta si se rompe |
| Misma operación que la acción | El evento se escribe junto con la acción. **Si la auditoría falla, la acción sensible falla**: no se permite actuar sin dejar constancia |
| Copia externa inmutable | Una vez al día se guarda, en un almacenamiento aparte que nadie puede borrar ni reescribir durante dos años (ni siquiera un administrador de la base de datos ni la cuenta dueña del almacenamiento), la huella del último evento de cada organización. Así se detecta que alguien borre los eventos más recientes o restaure una base vieja. Si un día no se puede guardar, la Raíz recibe un aviso |

### 1.2 Qué se registra y qué nunca

| Se registra | No se registra nunca |
| --- | --- |
| Acciones sensibles: revelar contraseñas, emitir códigos de segundo factor, exportar secretos, compartir y revocar, cambios de rango y de roles, bajas, transferencias, acceso de emergencia y acceso temporal | Secretos, **ni siquiera parciales** (contraseñas, claves de segundo factor, códigos de recuperación) |
| Copiar el usuario de una cuenta (como evento ligero) | Datos que no estén en la lista de campos permitida para los metadatos de cada evento |
| **Negaciones**, con su motivo: un intento rechazado también deja huella | |
| Quién actuó, sobre qué, resultado, dirección de red e identificador de la petición | |

**Por qué se registran las negaciones.** Un patrón de intentos negados repetidos es una señal de abuso (alguien probando qué puede hacer).

### 1.3 Quién puede leer la auditoría

| Permiso | Qué puede leer | Techo |
| --- | --- | --- |
| Leer toda la auditoría | Todos los eventos de la organización | Administradores |
| Leer la auditoría de su ámbito | Eventos de su subárbol y de sus propios recursos | Líderes |

La interfaz ofrece una línea de tiempo por persona, por cuenta y por credencial, con filtros y exportación a CSV.

> **Estado hoy:** la pantalla de auditoría lee la bitácora real (más reciente primero, con filtros por tipo y periodo y búsqueda por persona o acción), con el alcance de la tabla de arriba. «Sus propios recursos» son las cuentas, credenciales, fuentes y vistas de correo que la persona gestiona (nivel de gestor). Faltan la exportación a CSV y la línea de tiempo por persona, cuenta y credencial (COD-19 y COD-20 en [`TODO.md`](../../TODO.md)).

### 1.4 Retención

**6 meses en línea** (decidido el 2026-10-28), más al menos 2 años en el archivo externo. El dueño fijó el plazo del archivo el 2026-11-10 y ya no se espera validación del área legal.

### 1.5 Eventos críticos

Algunos eventos avisan **en tiempo real** a la Raíz y a los gestores del recurso:

1. Acceso de emergencia.
2. Exportación de un secreto de segundo factor.
3. Transferencia de la Raíz.
4. Uso de los códigos de emergencia de la Raíz.
5. Ruptura de la cadena de auditoría.
6. Superar el límite de revelaciones por hora.

## 2. Bajas con rotación

Cuando alguien deja la organización, no basta con cerrarle el acceso: conoce contraseñas que debe dejar de conocer. Por eso desactivar a una persona dispara un proceso completo **en una sola operación**: o ocurre todo o no ocurre nada.

### 2.1 Qué ocurre al desactivar a una persona

> **Estado hoy:** el sistema cierra las sesiones, reasigna a los subordinados y registra el evento (pasos 1, 2 y 6, este sin el resumen de cuentas). Los pasos 3, 4 y 5 ya están construidos; el paso 5 sigue la regla de la sección 2.4, que reemplaza «los últimos 180 días» y «asignada al gestor de la cuenta». El registro de la baja incluye cuánto tardó.

| Paso | Qué hace el sistema |
| --- | --- |
| 1 | Cierra todas sus sesiones |
| 2 | Reasigna a sus subordinados directos a su responsable (si era Administrador, a la Raíz) |
| 3 | Retira sus comparticiones directas y la saca de todos los grupos |
| 4 | Calcula su **exposición**: las credenciales cuya contraseña reveló y los segundos factores que exportó en los **últimos 180 días**, según la auditoría |
| 5 | Crea una **tarea de rotación** por cada credencial expuesta, asignada al gestor de la cuenta, con prioridad según el tipo de exposición |
| 6 | Registra un evento crítico con el resumen |

### 2.2 Tareas de rotación

> **Estado hoy:** existe la pantalla «Tareas de rotación» (pendientes, vencidas y completadas) y las tareas se cierran solas al registrar una contraseña nueva o al confirmar un segundo factor nuevo. Quien recibe la cuenta tras una baja ve ahí de quién viene cada tarea (el informe de baja). Raíz y Administradores ven las de toda la organización; el resto, las asignadas a su persona.

- Un panel muestra las tareas pendientes, vencidas y completadas.
- Una tarea se cierra cuando se registra una **nueva versión del secreto** que de verdad cambia lo que la persona conocía: una contraseña que la credencial nunca tuvo cierra las de contraseña y un segundo factor nuevo confirmado cierra las de segundo factor expuesto. Guardar la misma contraseña (o una anterior), restaurar una versión anterior o volver a registrar el mismo segundo factor exportado **no** las cierra. Retirar el segundo factor tampoco: se atiende registrando uno nuevo.
- Los mismos disparadores aplican al **revocar una compartición tras una revelación** (ver [`permissions-and-sharing.md`](permissions-and-sharing.md)).

### 2.3 Ejemplo resuelto

Ana desactiva a Luis, que dejó la empresa. En los últimos 180 días, Luis reveló la contraseña de la cuenta de Facebook de una marca y exportó el segundo factor de la cuenta de Instagram.

1. Las sesiones de Luis se cierran. Sofía, su subordinada, pasa a depender de Ana.
2. Luis sale de todos los grupos y pierde sus comparticiones directas.
3. El sistema calcula la exposición de Luis: dos credenciales.
4. Se crean dos tareas de rotación, una por credencial, asignadas a los gestores de cada cuenta.
5. Se registra un evento de auditoría crítico con el resumen.
6. Cuando el gestor de la cuenta de Facebook registra una nueva contraseña, esa tarea se cierra. La de Instagram sigue pendiente hasta que se registre un nuevo segundo factor.

### 2.4 Qué pasa con las cuentas cuando su responsable se va

> **Estado: decidido el 2026-11-04 y construido.** La baja ya reasigna las cuentas que se quedan sin responsable, retira los accesos de la persona, crea las tareas de rotación y avisa por correo (ver la pregunta 2 de la sección 9). Quedan pendientes de revisión humana las pruebas de autorización y aislamiento de esta parte.

**En una frase.** Si la persona que se va era la única responsable de una cuenta, la cuenta pasa a su superior; si ese superior no puede recibirla, sube al siguiente; si nadie de la rama puede, pasa al Administrador más cercano hacia arriba y se le avisa; y si tampoco hay ninguno, queda **sin responsable y se alerta** a Administradores y Raíz. Además, quien recibe la cuenta obtiene un informe de lo que la persona conocía y se rotan sus credenciales.

**La regla, paso a paso**

| Paso | Qué ocurre |
| --- | --- |
| 1 | Antes de cambiar nada, el sistema identifica las cuentas cuyo único responsable activo era la persona que se va. Una cuenta que ya tiene otro responsable activo no necesita reasignación |
| 2 | Para cada cuenta busca, de abajo hacia arriba por la cadena de superiores, a la primera persona que **califique** |
| 3 | Califica quien ya puede, por sí misma, compartir secretos, editar credenciales y gestionar su rotación, y además pertenece a la rama de quien da la baja |
| 4 | A quien califica se le da la responsabilidad de la cuenta, y la auditoría registra cuenta por cuenta que fue por baja y quién la recibió |
| 5 | Si nadie califica dentro de la rama, el sistema sigue subiendo hasta el **Administrador más cercano** que ya tenga esos permisos, aunque esté fuera de la rama de quien da la baja. Se le da la responsabilidad y se le **notifica** |
| 6 | Si tampoco hay un Administrador con esos permisos, no se concede nada: la cuenta queda sin responsable y se **alerta** a Administradores y Raíz |
| 7 | Se entrega a quien reciba la cuenta un **informe de baja** de solo lectura (qué cuentas y credenciales conocía la persona), y se crean tareas de rotación |

**Ejemplo.** Luis era el único responsable de la cuenta de Facebook de una marca. Su superior directo, Ana, ya puede compartir, editar y gestionar rotación: recibe la cuenta. Si Ana no tuviera esos permisos, se probaría con el superior de Ana. Si nadie de la rama calificara, la cuenta pasaría al Administrador más cercano hacia arriba, aunque no sea de esa rama, y recibiría un aviso. Solo si no existiera ningún Administrador con esos permisos, la cuenta quedaría sin responsable y Administradores y Raíz recibirían una alerta para decidir. Con los roles que trae el sistema, el Administrador tiene esos permisos, así que este último caso será raro.

**Por qué las condiciones son estrictas.** En la bóveda nadie comparte más que su propio nivel. Si el sistema concediera la responsabilidad automáticamente a alguien sin esos permisos, se saltaría ese doble control. Por eso solo recibe la cuenta quien ya los tiene.

**Lo que se descartó, y por qué**

| Idea | Por qué no |
| --- | --- |
| Entregar la cuenta a una persona **del mismo nivel** como último recurso | La elegiría el sistema, sin autoridad jerárquica sobre la cuenta y sin un criterio repetible: daría control de secretos a una persona al azar. La cadena de superiores siempre termina en la Raíz activa, así que no hace falta |
| **Mantener vivo el perfil** de la persona para consultar sus credenciales | Contradice la seguridad. Una baja existe para cortar sesiones y accesos de inmediato; un perfil vivo deja a alguien que ya no pertenece a la organización con acceso a secretos reales. En su lugar: el informe de baja de solo lectura para quien reciba la cuenta y las tareas de rotación |

**Cómo se rotan las credenciales.** La rotación debe completarse en un plazo de **72 horas**, con **prioridad alta** para las credenciales que la persona reveló. A diferencia de la regla de los 180 días de la sección 2.1, en la baja se rotan **todas** las credenciales vivas de las cuentas donde la persona tuvo acceso de ver o más, aunque no las haya revelado hace poco. Quien se va pudo haber copiado un secreto en cualquier momento. Cada tarea tiene siempre una persona asignada; si no hay otra, la Raíz.

**Qué se deja igual.** Suspender a una persona **no reasigna** nada: la persona suspendida conserva su responsabilidad y sus comparticiones hasta que se reactive o se dé de baja.

**Cómo se ejecuta.** La baja se hace **de una sola vez**, en el momento, y el sistema mide cuánto tarda. Una baja de una persona con muchísimas cuentas podría tardar y bloquear cambios de jerarquía en la organización mientras se procesa; si la medición lo muestra, se pasará parte del trabajo a un proceso posterior, siempre cerrando de inmediato las sesiones y el estado de la persona.

## 3. Salud de credenciales

Cada credencial tiene un puntaje y señales de riesgo. **Nunca se guarda el secreto**; solo el resultado de la evaluación.

| Señal | Qué detecta |
| --- | --- |
| Contraseña débil | La contraseña es fácil de adivinar |
| Contraseña reutilizada | La misma contraseña se usa en otra credencial (se compara una huella, nunca el texto) |
| Antigüedad | La contraseña es más antigua de lo que permite la política de la organización |
| Sin segundo factor | La cuenta no lo tiene, o el registro sigue pendiente de verificar |
| Secreto expuesto | El segundo factor se exportó alguna vez |
| Correo de recuperación externo | El correo de recuperación está fuera de los dominios propios |
| Rotación pendiente | Existe una tarea de rotación sin cerrar |

Un panel de salud por organización, por grupo y por cuenta ayuda a priorizar qué atender primero.

**Ejemplo.** Ana abre el panel del grupo "Redes Marca MX" y ve que tres cuentas comparten la misma contraseña, una lleva meses sin cambiarla y otra no tiene segundo factor. Empieza por la que tiene la contraseña repetida y sin segundo factor, que es la más riesgosa.

## 4. Acceso temporal con aprobación

Reduce el acceso permanente: en lugar de dar acceso "por si acaso", la persona lo pide cuando lo necesita y vence solo.

| Paso | Qué ocurre |
| --- | --- |
| 1 | La persona solicita un nivel de acceso a una cuenta, con un **motivo** y una **duración** (máximo configurable; por defecto **8 horas**) |
| 2 | Aprueban quienes tengan MANAGE sobre la cuenta y el permiso de aprobar solicitudes |
| 3 | Al aprobar, se crea una compartición con vencimiento. El sistema la retira al vencer y, además, la ignora al decidir |
| 4 | Solicitud, decisión, uso y vencimiento quedan en la auditoría |

**Vencimiento.** La compartición se ignora sola al vencer; la solicitud aprobada se muestra como «vencida» a partir de esa fecha, que ya quedó en la auditoría al aprobar (`access_request.approved`, campo `expiresAt`).

**Estado hoy (2026-12-04).** Construido: solicitud, aprobación, rechazo y cancelación (API y pantalla «Solicitudes de acceso»), compartición con vencimiento, aviso a quienes gestionan la cuenta y auditoría. El máximo de 8 horas no es configurable todavía (no hay tabla de ajustes).

**Quién aprueba (decisión del dueño, 2026-12-04).** Nadie aprueba su propia solicitud, aunque tenga MANAGE y el permiso: la decide otra persona. Al crear la solicitud se avisa a quienes tienen MANAGE sobre la cuenta, por el canal de avisos que ya existe, con un texto sin el nombre de la cuenta ni el motivo.

**Recomendación operativa del plan.** Que los Operadores tengan acceso permanente solo a lo que usan a diario y pidan el resto por tiempo limitado.

**Ejemplo.** Sofía necesita revisar un lunes una cuenta de Pinterest que normalmente no usa. Solicita nivel VIEW por 4 horas con el motivo "Auditoría trimestral de contenido". Luis, que tiene MANAGE sobre la cuenta, aprueba. Sofía tiene acceso hasta que pasan las 4 horas, y la compartición desaparece sin que nadie tenga que acordarse de retirarla.

## 5. Alertas críticas y señales de operación

Los eventos críticos (sección 1.5) avisan a las personas responsables. Los avisos de infraestructura (por ejemplo, que no se pudo guardar la copia externa de la auditoría) llegan a la Raíz, que decide si los recibe por correo, por Telegram o por ambos; siempre queda al menos un canal activo. Además, el sistema vigila señales de operación y las clasifica por severidad:

| Señal | Severidad |
| --- | --- |
| Ruptura de la cadena de auditoría o falla al escribirla | Crítica |
| Solicitud de borrado o deshabilitación de la clave maestra de cifrado | Crítica |
| Uso de códigos de emergencia de la Raíz o acceso de emergencia | Crítica |
| Una persona supera el límite de revelaciones | Alta |
| Pico de ingresos fallidos o de negaciones de autorización | Alta |
| Errores del servicio de claves o caché de claves sin aciertos | Alta |
| Desfase del reloj mayor a 2 segundos | Media |
| Tareas de rotación vencidas | Media |

**Estado hoy (2026-12-01).** El sistema ya vigila y avisa a la Raíz por el canal que eligió de: pico de ingresos fallidos (más de 20 en 5 minutos), pico de negaciones de autorización (más de 30 en 5 minutos), desfase del reloj (más de 2 segundos), tareas de rotación vencidas y ruptura de la cadena de auditoría (la verificación diaria avisa). Cada aviso se repite a lo sumo una vez por hora (los picos), 6 horas (reloj) un día (rotaciones) o 20 horas (cadena rota). También avisa a la Raíz, en cuanto corre el vigilante (hasta 5 minutos), de cada evento crítico de la sección 1.5 que la auditoría registró (acceso de emergencia, exportación de un segundo factor, movimientos de la transferencia de la Raíz, uso de códigos de emergencia y exceso de revelaciones), uno por evento. Esos mismos eventos avisan también por Telegram a cada Administrador (o a la Raíz) que vinculó su propio chat y eligió recibirlos. Los errores del servicio de claves quedan en el registro de la API y el fallo de la creación de particiones lo ve quien programa el comando (sale con código 1): ninguno de los dos avisa a nadie (decisión de la persona dueña, 2026-12-04). Cada persona vincula su chat y elige sus eventos en la pantalla «Avisos de seguridad». Ver el [runbook](../runbooks/operational-signals.md).

Se miden también indicadores de negocio y seguridad: ingresos exitosos y fallidos, revelaciones y códigos emitidos por hora, negaciones por motivo, tareas de rotación abiertas y vencidas, y segundos factores sin verificar.

## 6. Respuesta a incidentes

Se tienen procedimientos escritos (runbooks) que deben ensayarse antes de operar con datos reales. Los procedimientos están en [`../runbooks/`](../runbooks/README.md) y siguen como borradores pendientes de ensayo.

| Escenario | Respuesta de negocio |
| --- | --- |
| Sospecha de persona comprometida | Suspenderla, cerrar sus sesiones, revisar la auditoría y rotar todo lo que reveló |
| Sospecha de servidor comprometido | Rotar las claves de cifrado y las credenciales de infraestructura, revisar el uso del servicio de claves y evaluar una rotación masiva de credenciales de plataformas |
| Fuga de la base de datos, sin acceso al servicio de claves | Los secretos siguen protegidos; por precaución se rotan las claves y se revisan los accesos |
| Caída total | Procedimiento de contingencia con sobres sellados que contienen los códigos de recuperación de las cuentas críticas, guardados fuera del sistema |

## 7. Datos personales

Los correos de recuperación, los nombres y los registros de actividad de las personas son datos personales. En México aplica la ley de protección de datos personales en posesión de particulares. El plan pide un aviso de privacidad interno para las personas empleadas, finalidades del registro de auditoría y periodos de retención documentados, todo validado con el área legal antes de producción.

## 8. Reglas numeradas

| N.º | Regla |
| --- | --- |
| GO-1 | La auditoría solo agrega eventos; nadie los modifica ni los borra |
| GO-2 | Cada evento incluye una huella del anterior; una verificación diaria alerta si la cadena se rompe |
| GO-3 | Si la auditoría falla, la acción sensible falla |
| GO-4 | La auditoría nunca contiene secretos, ni siquiera parciales |
| GO-5 | Las negaciones también se auditan, con su motivo |
| GO-6 | Los eventos críticos avisan en tiempo real a la Raíz y a los gestores del recurso |
| GO-7 | Desactivar a una persona cierra sesiones, reasigna a su equipo, retira sus accesos y crea tareas de rotación, todo en una sola operación |
| GO-8 | La exposición de una persona se calcula con la auditoría de los últimos 180 días |
| GO-9 | Una tarea de rotación se cierra al registrar una nueva versión del secreto |
| GO-10 | La salud de una credencial guarda un puntaje, nunca el secreto |
| GO-11 | El acceso temporal tiene motivo y duración máxima (8 horas por defecto), la aprueba otra persona que tiene MANAGE y el permiso (nunca quien la pidió), y vence solo |

## 9. Preguntas abiertas

| N.º | Pregunta | Por qué importa |
| --- | --- | --- |
| 1 | Cuántos días de plazo tiene una tarea de rotación y cómo se asigna la prioridad según el tipo de exposición | El plan dice "con prioridad según el tipo de exposición" sin definir las categorías |
| 2 | Quién se hace cargo de una cuenta si la persona dada de baja era su único gestor | **Resuelta el 2026-11-04 (decisión del dueño, ya construida):** ver la sección 2.4. Antes, la baja asignaba tareas "al gestor de la cuenta", que podría no existir |
| 3 | Cómo se mantienen al día señales como la antigüedad de una contraseña, si la salud se calcula al escribir | El plan indica que se calcula al guardar; una contraseña envejece sin que nadie la guarde de nuevo |
| 4 | Cómo se garantiza que no se pierdan las negaciones cuando la acción se revierte | **Resuelta en la fase 1a:** cada negación se registra de forma independiente y queda en la auditoría aunque la acción se revierta (ver [`docs/adr/`](../adr/README.md), ADR 0022). Queda abierto cuántas negaciones repetidas conviene agrupar |
| 5 | Plazo de retención definitivo de la auditoría y de las versiones de secretos | Debe validarse con el área legal antes de producción |
| 6 | Si quien solicita un acceso temporal puede aprobarse a sí mismo cuando también tiene MANAGE | **Resuelta el 2026-12-04 (decisión del dueño):** no. La decide otra persona con MANAGE sobre la cuenta y el permiso de aprobar; ver la sección 4 |
| 7 | A quién se notifica cuando se crea una solicitud de acceso temporal | **Resuelta el 2026-12-04 (decisión del dueño):** a quienes tienen MANAGE sobre la cuenta, por el canal de avisos que ya existe, sin el nombre de la cuenta ni el motivo; ver la sección 4 |
| 8 | Si la baja de una persona, que el plan califica como evento crítico de auditoría, también debe avisar en tiempo real | La lista de eventos que avisan en tiempo real (sección 1.5) no la incluye |
| 9 | Umbrales exactos de los picos de ingresos fallidos y de negaciones que activan alerta alta | El plan nombra la señal, no el umbral |
