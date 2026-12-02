import { relative } from 'node:path';

import type { Reporter, SerializedError, TestModule, TestRunEndReason } from 'vitest/node';

/** Líneas de cada error que se imprimen: lo justo para saber qué se esperaba y qué llegó. */
const MAX_ERROR_LINES = 4;

function firstLines(message: string): string {
  return message
    .split('\n')
    .slice(0, MAX_ERROR_LINES)
    .map((line) => `    ${line}`)
    .join('\n');
}

function fileOf(module: TestModule): string {
  return relative(process.cwd(), module.moduleId);
}

/**
 * Reporter de salida mínima: nada por prueba que pasa; por cada falla, dónde y por qué; y una sola
 * línea final con el conteo. La línea final dice siempre cuántas pruebas corrieron, para que un
 * `--changed` que no seleccionó nada no parezca un «todo verde» sin haber probado nada.
 */
export default class QuietReporter implements Reporter {
  onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
    reason: TestRunEndReason,
  ): void {
    let totalTests = 0;
    let failedTests = 0;
    let skippedTests = 0;
    const lines: string[] = [];

    for (const module of testModules) {
      for (const moduleError of module.errors()) {
        failedTests += 1;
        lines.push(`✗ ${fileOf(module)}\n${firstLines(moduleError.message)}`);
      }
      for (const test of module.children.allTests()) {
        const result = test.result();
        totalTests += 1;
        if (result.state === 'skipped') skippedTests += 1;
        if (result.state !== 'failed') continue;
        failedTests += 1;
        const [firstError] = result.errors;
        lines.push(
          `✗ ${fileOf(module)} > ${test.fullName}\n${firstLines(firstError?.message ?? 'sin mensaje')}`,
        );
      }
    }
    for (const unhandledError of unhandledErrors) {
      failedTests += 1;
      lines.push(`✗ error sin atribuir\n${firstLines(unhandledError.message)}`);
    }

    const skipped = skippedTests > 0 ? `, ${String(skippedTests)} omitidas` : '';
    const summary =
      reason === 'interrupted'
        ? '⚠ interrumpida'
        : failedTests > 0
          ? `✗ ${String(failedTests)} fallaron de ${String(totalTests)} pruebas en ${String(testModules.length)} archivos${skipped}`
          : `✓ ${String(totalTests)} pruebas en ${String(testModules.length)} archivos${skipped}`;
    process.stdout.write(`${lines.join('\n')}${lines.length > 0 ? '\n' : ''}${summary}\n`);
  }
}
