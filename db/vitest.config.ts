import { defineConfig } from 'vitest/config';

/**
 * Las pruebas de latencia de la auditoría (ADR 0023) miden tiempos de bloqueo con decenas de
 * escritores. Si corren junto con los demás archivos, miden la saturación de la máquina y no la
 * auditoría: agotaban el `lock_timeout` solo dentro de la suite completa. Por eso van en un proyecto
 * aparte, con su propio contenedor, un archivo a la vez y después de todo lo demás.
 */
const LATENCY_TESTS = ['tests/audit-latency*.test.ts'];

const shared = {
  // Real PostgreSQL in a container: the first pull/start can take a while.
  testTimeout: 60_000,
  hookTimeout: 180_000,
  globalSetup: ['./tests/global-setup.ts'],
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...shared,
          name: 'schema',
          include: ['tests/**/*.test.ts'],
          exclude: LATENCY_TESTS,
          sequence: { groupOrder: 0 },
        },
      },
      {
        test: {
          ...shared,
          name: 'latency',
          include: LATENCY_TESTS,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
