import { defineConfig } from '@playwright/test';

const ORIGIN = 'http://localhost:3100';

/**
 * Pruebas de flujos completos (identidad y bóveda). Repiten lo que ya cubren las pruebas de
 * integración y la matriz de autorización, y recorren pantallas enteras: por costo corren solo
 * con `pnpm e2e:full` (cierre de lote y antes de la prueba de penetración). La corrida normal
 * deja las de accesibilidad, responsive y passkey, que solo se pueden medir en navegador real.
 */
const FULL_FLOW_SPECS = [
  '**/identity.spec.ts',
  '**/vault.spec.ts',
  '**/vault-import.spec.ts',
  '**/vault-second-factor.spec.ts',
  '**/vault-accounts-search.spec.ts',
];
const IS_FULL_RUN = process.env.E2E_FULL === '1';

export default defineConfig({
  testDir: 'tests',
  testIgnore: IS_FULL_RUN ? [] : FULL_FLOW_SPECS,
  globalSetup: './tests/support/global-setup.ts',
  // Una sola organización compartida: las pruebas de un archivo se ejecutan en orden.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    // Se usa el Chrome instalado en el equipo o en el runner (sin descargar navegadores).
    channel: 'chrome',
    headless: true,
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm exec tsx scripts/stack.ts',
    url: `${ORIGIN}/api/v1/health/live`,
    timeout: 240_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
