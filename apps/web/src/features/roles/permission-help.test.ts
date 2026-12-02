import { PERMISSIONS } from '@iam/contracts';
import { LOCALES, loadRolesCatalog } from '@iam/i18n';
import { describe, expect, it } from 'vitest';

/** Una línea de ayuda debe caber en una fila de la cuadrícula de permisos. */
const MAX_HELP_LENGTH = 110;

// Vive aquí y no en `@iam/i18n` porque ese paquete no depende de `@iam/contracts`.
describe('permission help lines', () => {
  it('has a non-empty one-line help for every permission in both locales', async () => {
    const catalog = await loadRolesCatalog();
    for (const locale of LOCALES) {
      const texts: Record<string, string> = catalog[locale];
      for (const permission of PERMISSIONS) {
        const key = `permission.${permission}.help`;
        const text = texts[key] ?? '';
        expect(text.trim(), `${locale}/${key}`).not.toBe('');
        expect(text.length, `${locale}/${key}`).toBeLessThanOrEqual(MAX_HELP_LENGTH);
      }
    }
  });

  it('has no help key for a permission that no longer exists', async () => {
    const catalog = await loadRolesCatalog();
    const known = new Set(PERMISSIONS.map((permission) => `permission.${permission}.help`));
    for (const locale of LOCALES) {
      const texts: Record<string, string> = catalog[locale];
      const orphans = Object.keys(texts).filter(
        (key) => /^permission\..+\.help$/.test(key) && !known.has(key),
      );
      expect(orphans, locale).toEqual([]);
    }
  });
});
