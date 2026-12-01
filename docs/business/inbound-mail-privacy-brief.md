# Códigos por correo: resumen para la revisión de privacidad

**Estado:** borrador para quien revise la parte legal (DEC-10, punto A10 de la puerta de producción). Lo escribió el asistente a partir de [`vault.md`](vault.md) sección 14; no es asesoría legal. La persona dueña lo envía y registra el visto bueno en `TODO.md`.

## Qué hace la función

Compass entra a un buzón de correo **dedicado** (nunca uno personal) del servidor de correo propio de la organización, para mostrar a las personas autorizadas los códigos de acceso que las plataformas externas (por ejemplo, redes sociales de la marca) envían por correo. Solo lee: no marca mensajes, y un mensaje solo se borra cuando una persona autorizada lo pide.

## Qué se lee y qué se conserva

| Dato | Qué pasa | Cuánto dura |
| --- | --- | --- |
| Mensaje completo | La regla es **no guardarlo**: se lee, se extrae el código y se descarta | No se conserva |
| Código de acceso | Se guarda cifrado | 10 minutos |
| Historial de llegadas (cuándo llegó un mensaje y de quién, sin el código) | Se guarda | 30 días |
| Mensajes que no cumplen ningún filtro o no se pudo comprobar su remitente (cuarentena) | Se separan y no los ve quien solo recibe la compartición | 7 días. **Confirmar con el equipo técnico qué parte del mensaje se conserva aquí antes de enviar este resumen** |
| Enlaces o códigos de restablecimiento de contraseña | Los ve solo la Raíz y los Administradores | Ver «Controles» |

La contraseña del buzón se guarda cifrada.

## Quién ve qué

- Quien solo recibe la compartición ve únicamente los códigos vigentes. **Nunca** ve la cuarentena ni el buzón completo.
- Un nivel mayor ve además el historial de llegadas (sin códigos).
- Ver un restablecimiento de contraseña, que equivale a poder tomar una cuenta, exige un permiso que solo tienen la Raíz y los Administradores.

## Controles

- Cada lectura sensible exige reautenticación y queda en la auditoría.
- Ver el cuerpo de un restablecimiento exige además un **motivo escrito**, es un evento crítico y se avisa a la Raíz.
- El remitente se comprueba antes de aplicar un filtro, porque se puede falsificar.
- Lo que no coincide con una plantilla explícita de código nunca se muestra a quien solo recibe la compartición.
- Hasta la prueba de penetración, la recomendación es usar solo buzones de prueba.

## Lo que se pide a quien revise

1. ¿Son aceptables los plazos: 10 minutos para el código, 30 días para el historial de llegadas y 7 días para la cuarentena?
2. ¿El remitente y la hora de llegada, sin el contenido, cuentan como datos personales que requieran aviso o base legal propia?
3. Las copias técnicas de la base de datos podrían retener un mensaje más tiempo del indicado. ¿Es aceptable, o debe acortarse el plazo de las copias?
4. ¿Hace falta avisar a las personas cuyos correos puedan llegar al buzón dedicado?
5. ¿Hay alguna condición para mostrar enlaces de restablecimiento de contraseña a la Raíz y a los Administradores?
