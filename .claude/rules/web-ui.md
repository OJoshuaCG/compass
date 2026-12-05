---
paths:
  - "apps/web/**"
  - "packages/ui/**"
  - "packages/i18n/**"
---

# Interfaz: sistema visual de Compass (ADR 0049)

Antes de crear o cambiar una pantalla o un componente, lee `docs/frontend.md` §4.1 (tokens), §4.4 (layout y móvil) y §17 (reglas de agente). Ese sistema manda sobre cualquier guía genérica de diseño, skill o preferencia personal; esas solo pueden aportar criterios de UX y accesibilidad, nunca paletas, tipografías ni estilos. En seguridad manda `CLAUDE.md`.

- Un solo acento latón («la aguja»): menú activo, botón principal, foco, valor revelado, progreso y el chip de la Raíz. No decora ni significa estado; la advertencia es naranja y distinta.
- Dos temas completos (oscuro y claro) con los mismos nombres de token. Solo utilidades semánticas (`bg-surface`, `text-text-secondary`, `border-border-strong`…): nunca un color literal, la paleta por defecto de Tailwind ni un color por tema escrito a mano.
- Cristal (`glass`, `glass-bar`) solo en capas flotantes: modales, barra superior y menús. Nunca en tarjetas ni tablas.
- El estado nunca va solo en color: texto más ícono o punto. Lo que debe leerse exacto (códigos, hashes, identificadores, marcas de tiempo, IP) va en `font-mono`.
- Pantallas nuevas: `PageHeader` con `eyebrow`, contenido en `Card`, rango con `RankBadge`, persona con `PersonCell` y la tabla estándar. Reutiliza `@iam/ui` antes de crear un componente.
- Ningún texto literal: claves i18n en es-MX y en-US.
- Un color nuevo se agrega en los dos temas, se mide su contraste en `apps/web/src/shared/styles/tokens.test.ts` y se documenta en §4.1 y §4.2 en el mismo cambio.
- Mobile-first obligatorio: se valida a 375, 768, 1024 y 1440 px, sin scroll horizontal de página, con campos de 16 px, controles táctiles de 40 px en móvil y pies de acciones con `flex-wrap`. Sin esa validación no está terminado.
- Valores arbitrarios de Tailwind (`w-[37px]`, `opacity-85`…) solo con un comentario que explique por qué.
- Secretos revelados: fondo opaco (`bg-raised`), `font-mono text-accent` y solo en el estado local del componente que los muestra; nunca en Query, contexto ni almacenamiento.
- Regla de dependencia: `shared` no importa `features`; entre features, solo por la fachada.
- Prohibido insertar HTML a mano, evaluar código dinámico y escribir datos sensibles en la consola.
- Sin dependencias nuevas, sin leer archivos de entorno ni datos de producción, y sin tocar rutas protegidas (CSP, autenticación, revelador de secretos) salvo encargo de la persona dueña; un agente delegado se limita a las rutas de su encargo y nunca toca las protegidas.
