import { defineConfig } from 'vitest/config';

/**
 * Con `--changed` Vitest solo corre las pruebas que importan lo modificado. No ve el SQL de las
 * migraciones ni el código de `db` y `contracts`, que otros paquetes importan ya compilado desde
 * `dist` (`i18n` y `ui` se importan desde su código fuente y sí los sigue), así que si cambia uno
 * de estos se corre todo. Se repiten los disparadores por defecto de Vitest (`package.json` y la
 * configuración) porque definir esta lista los reemplaza.
 */
const RUN_EVERYTHING_WHEN_CHANGED = [
  '**/package.json/**',
  '**/{vitest,vite}.config.*/**',
  'db/migrations/**',
  'db/src/**',
  'packages/contracts/src/**',
];

// Contenedor de proyectos: permite ejecutar pruebas desde la raíz indicando archivos
// (`pnpm exec vitest run <ruta>`), cada uno con la configuración de su paquete.
// No define pruebas propias; la lista es explícita para no recoger carpetas sin pruebas.
export default defineConfig({
  test: {
    forceRerunTriggers: RUN_EVERYTHING_WHEN_CHANGED,
    projects: [
      'apps/api/vitest.config.ts',
      'apps/web/vite.config.ts',
      'packages/ui/vitest.config.ts',
      'packages/contracts/vitest.config.ts',
      'packages/i18n',
      'db/vitest.config.ts',
    ],
  },
});
