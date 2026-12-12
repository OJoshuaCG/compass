import { describe, expect, it } from 'vitest';

import { assertTotpGeneratorRole } from './assert-totp-generator-role.js';

const poolAs = (role: string | undefined) => ({
  query: () => Promise.resolve({ rows: role === undefined ? [] : [{ role }] }),
});

describe('assertTotpGeneratorRole', () => {
  it('acepta la conexión del rol del generador', async () => {
    await expect(
      assertTotpGeneratorRole(poolAs('iam_totp_generator') as never),
    ).resolves.toBeUndefined();
  });

  // SENSIBLE (revisión humana): con otro rol el aislamiento de lectura de la migración 0051 no aplica.
  it.each(['iam_app', 'iam_migrator', 'iam_inbound_worker', 'postgres'])(
    'se niega a arrancar con el rol %s',
    async (role) => {
      await expect(assertTotpGeneratorRole(poolAs(role) as never)).rejects.toThrow(
        /Invalid configuration: DATABASE_URL_TOTP_GENERATOR/,
      );
    },
  );

  it('se niega si la base no responde con un rol', async () => {
    await expect(assertTotpGeneratorRole(poolAs(undefined) as never)).rejects.toThrow(
      /wrong_database_role/,
    );
  });

  it('el mensaje no lleva datos de la conexión', async () => {
    const error = await assertTotpGeneratorRole(poolAs('iam_app') as never).catch(
      (e: unknown) => e,
    );

    expect((error as Error).message).not.toContain('iam_app');
  });
});
