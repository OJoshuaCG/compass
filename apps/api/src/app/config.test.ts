import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('applies safe defaults', () => {
    expect(loadConfig({})).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 3000,
      LOG_LEVEL: 'info',
    });
  });

  it('coerces PORT from a string', () => {
    expect(loadConfig({ PORT: '8080' }).PORT).toBe(8080);
  });

  it('refuses to start with an invalid value and does not echo it', () => {
    expect(() => loadConfig({ NODE_ENV: 'staging-secret-value' })).toThrow(/NODE_ENV/);
    try {
      loadConfig({ NODE_ENV: 'staging-secret-value' });
    } catch (error) {
      expect(String(error)).not.toContain('staging-secret-value');
    }
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });

  describe('TRUST_PROXY', () => {
    it('trusts no proxy by default', () => {
      expect(loadConfig({}).TRUST_PROXY).toBe(false);
    });

    it('accepts true, a number of hops or a list of addresses and ranges', () => {
      expect(loadConfig({ TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
      expect(loadConfig({ TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
      expect(loadConfig({ TRUST_PROXY: '10.0.0.0/8,192.168.1.10' }).TRUST_PROXY).toEqual([
        '10.0.0.0/8',
        '192.168.1.10',
      ]);
    });

    it('refuses to start with an invalid value and does not echo it', () => {
      expect(() => loadConfig({ TRUST_PROXY: '0.0.0.0/0' })).toThrow(/TRUST_PROXY/);
      let message = '';
      try {
        loadConfig({ TRUST_PROXY: '10.99.99.99/abc' });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain('TRUST_PROXY');
      expect(message).not.toContain('10.99.99.99');
    });
  });

  describe('key management', () => {
    const completeSmtp = {
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'mail.example.com',
      MAIL_FROM: 'Compass <no-reply@example.com>',
    };

    it('uses the local adapter by default outside production', () => {
      expect(loadConfig({}).KMS_ADAPTER).toBe('local');
    });

    it('does not start in production with the local adapter, even with a valid mail setup', () => {
      expect(() => loadConfig({ NODE_ENV: 'production', ...completeSmtp })).toThrow(/KMS_ADAPTER/);
    });

    it('needs the key id and the region to use AWS KMS', () => {
      expect(() => loadConfig({ KMS_ADAPTER: 'aws' })).toThrow(/AWS_KMS_KEY_ID/);
      expect(() => loadConfig({ KMS_ADAPTER: 'aws', AWS_KMS_KEY_ID: 'alias/iam' })).toThrow(
        /AWS_REGION/,
      );
    });

    it('starts in production with AWS KMS and a complete setup', () => {
      const config = loadConfig({
        NODE_ENV: 'production',
        KMS_ADAPTER: 'aws',
        AWS_KMS_KEY_ID: 'alias/iam',
        AWS_REGION: 'us-east-1',
        TOTP_GENERATOR_MODE: 'remote',
        TOTP_GENERATOR_SOCKET_PATH: '/run/totp/generator.sock',
        ...completeSmtp,
      });

      expect(config.KMS_ADAPTER).toBe('aws');
    });

    it('does not echo the key id when the configuration is invalid', () => {
      const message = (): string => {
        try {
          loadConfig({ KMS_ADAPTER: 'aws', AWS_KMS_KEY_ID: 'arn:aws:kms:secret-key-id' });
          return '';
        } catch (error) {
          return (error as Error).message;
        }
      };

      expect(message()).not.toContain('secret-key-id');
    });
  });

  describe('mail', () => {
    it('defaults to the development log transport', () => {
      expect(loadConfig({}).MAIL_TRANSPORT).toBe('log');
    });

    it('needs a host and a sender to use SMTP, and user with password together', () => {
      expect(() => loadConfig({ MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_HOST/);
      expect(() => loadConfig({ MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'mail.example.com' })).toThrow(
        /MAIL_FROM/,
      );
      expect(() =>
        loadConfig({
          MAIL_TRANSPORT: 'smtp',
          SMTP_HOST: 'mail.example.com',
          MAIL_FROM: 'Compass <no-reply@example.com>',
          SMTP_USER: 'no-reply@example.com',
        }),
      ).toThrow(/SMTP_USER/);
    });

    it('accepts a complete SMTP configuration with STARTTLS by default', () => {
      const config = loadConfig({
        MAIL_TRANSPORT: 'smtp',
        SMTP_HOST: 'mail.example.com',
        MAIL_FROM: 'Compass <no-reply@example.com>',
        SMTP_USER: 'no-reply@example.com',
        SMTP_PASSWORD: 'secret-value',
      });
      expect(config).toMatchObject({ SMTP_PORT: 587, SMTP_SECURITY: 'starttls' });
    });

    it('does not start in production with the log transport, and never echoes the password', () => {
      expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/MAIL_TRANSPORT/);
      try {
        loadConfig({ MAIL_TRANSPORT: 'smtp', SMTP_PASSWORD: 'secret-value', SMTP_PORT: '0' });
      } catch (error) {
        expect(String(error)).not.toContain('secret-value');
      }
    });
  });
  describe('outbox worker', () => {
    it('is disabled by default and reads the text, not the truthiness', () => {
      expect(loadConfig({}).OUTBOX_WORKER_ENABLED).toBe(false);
      expect(loadConfig({ OUTBOX_WORKER_ENABLED: 'false' }).OUTBOX_WORKER_ENABLED).toBe(false);
      expect(loadConfig({ OUTBOX_WORKER_ENABLED: 'true' }).OUTBOX_WORKER_ENABLED).toBe(true);
      expect(() => loadConfig({ OUTBOX_WORKER_ENABLED: 'yes' })).toThrow(/OUTBOX_WORKER_ENABLED/);
    });

    it('bounds the polling interval', () => {
      expect(loadConfig({}).OUTBOX_POLL_INTERVAL_MS).toBe(5000);
      expect(() => loadConfig({ OUTBOX_POLL_INTERVAL_MS: '100' })).toThrow(
        /OUTBOX_POLL_INTERVAL_MS/,
      );
      expect(() => loadConfig({ OUTBOX_POLL_INTERVAL_MS: '600000' })).toThrow(
        /OUTBOX_POLL_INTERVAL_MS/,
      );
    });
  });

  describe('FIRST_SETUP_TOKEN', () => {
    it('is optional: without it the first setup route stays closed', () => {
      expect(loadConfig({}).FIRST_SETUP_TOKEN).toBeUndefined();
    });

    it('accepts a token of at least 32 characters', () => {
      const token = 'a'.repeat(32);
      expect(loadConfig({ FIRST_SETUP_TOKEN: token }).FIRST_SETUP_TOKEN).toBe(token);
    });

    it('rejects a short token without echoing it', () => {
      const shortToken = 'too-short-secret';
      expect(() => loadConfig({ FIRST_SETUP_TOKEN: shortToken })).toThrow(/FIRST_SETUP_TOKEN/);
      try {
        loadConfig({ FIRST_SETUP_TOKEN: shortToken });
      } catch (error) {
        expect(String(error)).not.toContain(shortToken);
      }
    });
  });

  describe('OIDC provider', () => {
    const KEY = 'k'.repeat(32);

    it('is off by default and needs no cookie keys', () => {
      expect(loadConfig({})).toMatchObject({ OIDC_ENABLED: false, OIDC_ID_TOKEN_ALG: 'ES256' });
    });

    it('requires at least one long cookie key when enabled', () => {
      expect(() => loadConfig({ OIDC_ENABLED: 'true' })).toThrow(/OIDC_COOKIE_KEYS/);
      expect(() => loadConfig({ OIDC_ENABLED: 'true', OIDC_COOKIE_KEYS: 'short' })).toThrow(
        /OIDC_COOKIE_KEYS/,
      );
    });

    it('accepts several keys for rotation and never echoes them', () => {
      const config = loadConfig({ OIDC_ENABLED: 'true', OIDC_COOKIE_KEYS: `${KEY}, ${KEY}x` });
      expect(config.OIDC_COOKIE_KEYS).toEqual([KEY, `${KEY}x`]);
      try {
        loadConfig({ OIDC_ENABLED: 'true', OIDC_COOKIE_KEYS: 'short-secret' });
      } catch (error) {
        expect(String(error)).not.toContain('short-secret');
      }
    });

    it('refuses an unknown signing algorithm', () => {
      expect(() => loadConfig({ OIDC_ID_TOKEN_ALG: 'none' })).toThrow(/OIDC_ID_TOKEN_ALG/);
    });
  });

  describe('TOTP code generator (COD-4, ADR 0053)', () => {
    const productionBase = {
      NODE_ENV: 'production',
      KMS_ADAPTER: 'aws',
      AWS_KMS_KEY_ID: 'alias/iam',
      AWS_REGION: 'us-east-1',
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      MAIL_FROM: 'compass@example.test',
    };

    it('generates the codes in the API process outside production, by default', () => {
      const config = loadConfig({});

      expect(config.TOTP_GENERATOR_MODE).toBe('in-process');
      expect(config.TOTP_GENERATOR_TIMEOUT_MS).toBe(3000);
    });

    // SENSIBLE (revisión humana): ADR 0054, en producción la API genera los códigos ella misma salvo que se elija
    // `remote`; antes (ADR 0053) se negaba a arrancar sin el generador aparte.
    it('generates the codes in the API process in production, by default', () => {
      expect(loadConfig(productionBase).TOTP_GENERATOR_MODE).toBe('in-process');
      expect(
        loadConfig({ ...productionBase, TOTP_GENERATOR_MODE: 'in-process' }).TOTP_GENERATOR_MODE,
      ).toBe('in-process');
    });

    it('needs the socket path with the remote mode', () => {
      expect(() => loadConfig({ ...productionBase, TOTP_GENERATOR_MODE: 'remote' })).toThrow(
        /TOTP_GENERATOR_SOCKET_PATH/,
      );
      expect(() => loadConfig({ TOTP_GENERATOR_MODE: 'remote' })).toThrow(
        /TOTP_GENERATOR_SOCKET_PATH/,
      );
    });

    it('starts in production with the remote generator', () => {
      const config = loadConfig({
        ...productionBase,
        TOTP_GENERATOR_MODE: 'remote',
        TOTP_GENERATOR_SOCKET_PATH: '/run/totp/generator.sock',
      });

      expect(config.TOTP_GENERATOR_MODE).toBe('remote');
    });

    it('bounds the timeout the API waits for the generator', () => {
      expect(() => loadConfig({ TOTP_GENERATOR_TIMEOUT_MS: '10' })).toThrow(
        /TOTP_GENERATOR_TIMEOUT_MS/,
      );
      expect(() => loadConfig({ TOTP_GENERATOR_TIMEOUT_MS: '999999' })).toThrow(
        /TOTP_GENERATOR_TIMEOUT_MS/,
      );
    });
  });
});
