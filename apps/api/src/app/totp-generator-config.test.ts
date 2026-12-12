import { describe, expect, it } from 'vitest';

import { loadTotpGeneratorConfig } from './totp-generator-config.js';

const VALID = {
  DATABASE_URL_TOTP_GENERATOR: 'postgres://generator@db/iam',
  TOTP_GENERATOR_SOCKET_PATH: '/run/totp/generator.sock',
  NODE_ENV: 'test',
};

describe('loadTotpGeneratorConfig', () => {
  it('needs only its own database, its socket and the key store', () => {
    const config = loadTotpGeneratorConfig(VALID);

    expect(config.KMS_ADAPTER).toBe('local');
    expect(config.TOTP_GENERATOR_DB_POOL_SIZE).toBe(5);
  });

  it('requires NODE_ENV so a missing variable cannot fall back to the development key store', () => {
    expect(() =>
      loadTotpGeneratorConfig({
        DATABASE_URL_TOTP_GENERATOR: VALID.DATABASE_URL_TOTP_GENERATOR,
        TOTP_GENERATOR_SOCKET_PATH: VALID.TOTP_GENERATOR_SOCKET_PATH,
      }),
    ).toThrow(/NODE_ENV/);
  });

  // SENSIBLE (revisión humana): el generador no comparte conexión con la API ni con las migraciones.
  it('does not accept the application or the migrator database variable as a substitute', () => {
    expect(() =>
      loadTotpGeneratorConfig({
        DATABASE_URL: 'postgres://app@db/iam',
        TOTP_GENERATOR_SOCKET_PATH: VALID.TOTP_GENERATOR_SOCKET_PATH,
        NODE_ENV: 'test',
      }),
    ).toThrow(/DATABASE_URL_TOTP_GENERATOR/);
  });

  it('needs the socket path', () => {
    expect(() =>
      loadTotpGeneratorConfig({
        DATABASE_URL_TOTP_GENERATOR: VALID.DATABASE_URL_TOTP_GENERATOR,
        NODE_ENV: 'test',
      }),
    ).toThrow(/TOTP_GENERATOR_SOCKET_PATH/);
  });

  it('does not start in production with the local key store', () => {
    expect(() => loadTotpGeneratorConfig({ ...VALID, NODE_ENV: 'production' })).toThrow(
      /KMS_ADAPTER/,
    );
  });

  it('needs the key id and the region with AWS KMS', () => {
    expect(() => loadTotpGeneratorConfig({ ...VALID, KMS_ADAPTER: 'aws' })).toThrow(
      /AWS_KMS_KEY_ID/,
    );
  });

  it('starts in production with AWS KMS', () => {
    const config = loadTotpGeneratorConfig({
      ...VALID,
      NODE_ENV: 'production',
      KMS_ADAPTER: 'aws',
      AWS_KMS_KEY_ID: 'alias/iam',
      AWS_REGION: 'us-east-1',
    });

    expect(config.NODE_ENV).toBe('production');
  });

  it('never echoes the connection string when the configuration is invalid', () => {
    const message = (): string => {
      try {
        loadTotpGeneratorConfig({
          DATABASE_URL_TOTP_GENERATOR: 'postgres://user:SECRET-PW@db/iam',
        });
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    };

    expect(message()).not.toContain('SECRET-PW');
  });
});
