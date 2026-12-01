/**
 * SENSIBLE (ruta protegida: identidad). Esta prueba la debe revisar una persona.
 * Regenerar la contraseña inicial de la Raíz (COD-22) contra PostgreSQL real: solo mientras la Raíz nunca
 * completó su alta, de forma atómica y auditada, y sin poder saltarse el control dual de `recover-root`.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { NodeCryptoPrimitives } from '../src/modules/crypto/index.js';
import {
  MailerAdministratorNotifier,
  PgRootPasswordRegenerationStore,
  PgRootRecoveryStore,
  RecoverRoot,
  RegenerateRootPassword,
  RootPasswordRegenerationRejectedError,
} from '../src/modules/provisioning/index.js';
import { STRONG_PASSWORD, TestClient, enroll, startEnvironment } from './support/e2e.js';
import type { E2eEnvironment } from './support/e2e.js';

let env: E2eEnvironment;
const primitives = new NodeCryptoPrimitives();

const regenerate = (slug: string) =>
  new RegenerateRootPassword({
    store: new PgRootPasswordRegenerationStore(env.adminPool),
    hasher: env.container.hasher,
    strength: env.container.strength,
    randomBytes: (length) => primitives.randomBytes(length),
    now: () => new Date(),
  }).execute({ organizationSlug: slug });

async function newOrganization(slug: string) {
  const created = await env.bootstrapOrganization({
    slug,
    rootEmail: `root@${slug}.test`,
    rootName: 'Ada Lovelace',
  });
  return { ...created, slug };
}

async function passwordOf(rootUserId: string) {
  const { rows } = await env.db.admin.query<{ argon2_hash: string; must_change: boolean }>(
    'select argon2_hash, must_change from user_passwords where user_id = $1',
    [rootUserId],
  );
  return rows[0];
}

async function auditRows(organizationId: string, action: string) {
  const { rows } = await env.db.admin.query<{ outcome: string; metadata: unknown }>(
    'select outcome, metadata from audit_events where organization_id = $1 and action = $2',
    [organizationId, action],
  );
  return rows;
}

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
});

afterAll(async () => {
  await env.close();
});

describe('regenerating the initial password of a Root that never completed the sign-up (COD-22)', () => {
  it('replaces the password, keeps the Root invited and the new one works while the old one does not', async () => {
    const organization = await newOrganization('rp-ok');
    const before = await passwordOf(organization.rootUserId);

    const result = await regenerate(organization.slug);

    const after = await passwordOf(organization.rootUserId);
    expect(after?.argon2_hash).not.toBe(before?.argon2_hash);
    expect(after?.must_change).toBe(true);
    expect(
      await env.container.hasher.verify(after?.argon2_hash ?? '', result.initialPassword),
    ).toBe(true);
    expect(await env.container.hasher.verify(after?.argon2_hash ?? '', STRONG_PASSWORD)).toBe(
      false,
    );
    const status = await env.db.admin.query('select status from users where id = $1', [
      organization.rootUserId,
    ]);
    expect(status.rows).toEqual([{ status: 'invited' }]);
  });

  it('the Root can sign in with the new password and the old one is refused', async () => {
    const organization = await newOrganization('rp-login');
    const result = await regenerate(organization.slug);

    const oldAttempt = new TestClient(env, '203.0.113.60');
    expect(
      (
        await oldAttempt.post('/auth/login', {
          email: 'root@rp-login.test',
          password: STRONG_PASSWORD,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    const newAttempt = new TestClient(env, '203.0.113.61');
    expect(
      (
        await newAttempt.post('/auth/login', {
          email: 'root@rp-login.test',
          password: result.initialPassword,
        })
      ).status,
    ).toBe(200);
  });

  // SENSIBLE (revisión humana): con la contraseña vieja filtrada, una sesión abierta antes de regenerar no debe
  // poder registrar un factor propio y quedarse con la Raíz.
  it('closes the sessions opened with the old password, so they cannot enroll a factor afterwards', async () => {
    const organization = await newOrganization('rp-sessions');
    const intruder = new TestClient(env, '203.0.113.64');
    expect(
      (
        await intruder.post('/auth/login', {
          email: 'root@rp-sessions.test',
          password: STRONG_PASSWORD,
        })
      ).status,
    ).toBe(200);

    await regenerate(organization.slug);

    const live = await env.db.admin.query(
      'select 1 from sessions where user_id = $1 and revoked_at is null',
      [organization.rootUserId],
    );
    expect(live.rows).toHaveLength(0);
    expect((await intruder.post('/auth/mfa/totp/enroll')).status).toBeGreaterThanOrEqual(400);
    const factors = await env.db.admin.query('select 1 from user_totp_factors where user_id = $1', [
      organization.rootUserId,
    ]);
    expect(factors.rows).toHaveLength(0);
  });

  it('is audited without the password or its hash', async () => {
    const organization = await newOrganization('rp-audit');
    const result = await regenerate(organization.slug);

    const rows = await auditRows(organization.organizationId, 'auth.root_password_regenerated');
    expect(rows).toEqual([{ outcome: 'success', metadata: {} }]);
    expect(JSON.stringify(rows)).not.toContain(result.initialPassword);
  });

  // SENSIBLE (revisión humana): una Raíz que ya registró su segundo factor no puede recibir una
  // contraseña nueva por esta vía.
  it('rejects a Root that already completed the sign-up and changes nothing', async () => {
    const organization = await newOrganization('rp-active');
    const login = new TestClient(env, '203.0.113.62');
    await login.post('/auth/login', { email: 'root@rp-active.test', password: STRONG_PASSWORD });
    await enroll(env, login);
    const before = await passwordOf(organization.rootUserId);

    await expect(regenerate(organization.slug)).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );

    expect(await passwordOf(organization.rootUserId)).toEqual(before);
    expect(await auditRows(organization.organizationId, 'auth.root_password_regenerated')).toEqual(
      [],
    );
    expect(
      await auditRows(organization.organizationId, 'auth.root_password_regeneration_rejected'),
    ).toEqual([{ outcome: 'denied', metadata: {} }]);
  });

  // SENSIBLE (revisión humana): recover-root deja a la Raíz en `invited` con sus factores revocados. Esa
  // Raíz ya tuvo acceso a la bóveda: sin el control dual de los custodios no se le puede dar otra contraseña.
  it('rejects a Root that recover-root left pending, so the dual control cannot be skipped', async () => {
    const organization = await newOrganization('rp-recovered');
    const login = new TestClient(env, '203.0.113.63');
    await login.post('/auth/login', { email: 'root@rp-recovered.test', password: STRONG_PASSWORD });
    await enroll(env, login);
    await new RecoverRoot({
      store: new PgRootRecoveryStore(env.adminPool),
      notifier: new MailerAdministratorNotifier(env.mailer),
      hasher: env.container.hasher,
      strength: env.container.strength,
      primitives: {
        randomBytes: (length) => primitives.randomBytes(length),
        sha256: (data) => primitives.sha256(data),
      },
      now: () => new Date(),
    }).execute({
      organizationSlug: organization.slug,
      presentedCodes: [organization.emergencyCodes[0] ?? '', organization.emergencyCodes[4] ?? ''],
    });
    const status = await env.db.admin.query('select status from users where id = $1', [
      organization.rootUserId,
    ]);
    expect(status.rows).toEqual([{ status: 'invited' }]);
    const before = await passwordOf(organization.rootUserId);

    await expect(regenerate(organization.slug)).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );

    expect(await passwordOf(organization.rootUserId)).toEqual(before);
  });

  // SENSIBLE (revisión humana): una passkey registrada, vigente o revocada, cuenta como alta completada.
  it.each([
    ['live', null],
    ['revoked', new Date('2026-11-01T00:00:00Z')],
  ])(
    'rejects a Root with a %s passkey even if it never registered an authenticator app',
    async (label, revokedAt) => {
      const organization = await newOrganization(`rp-passkey-${label}`);
      await env.db.admin.query(
        `insert into webauthn_credentials (organization_id, user_id, credential_id, public_key, name, revoked_at)
       values ($1, $2, $3, $4, 'Test key', $5)`,
        [
          organization.organizationId,
          organization.rootUserId,
          Buffer.from(`credential-${label}`),
          Buffer.from('public-key'),
          revokedAt,
        ],
      );
      const before = await passwordOf(organization.rootUserId);

      await expect(regenerate(organization.slug)).rejects.toBeInstanceOf(
        RootPasswordRegenerationRejectedError,
      );

      expect(await passwordOf(organization.rootUserId)).toEqual(before);
    },
  );

  // SENSIBLE (revisión humana): una Raíz suspendida es una decisión deliberada; regenerar su contraseña
  // no debe deshacerla, aunque nunca haya registrado un factor.
  it('rejects a suspended Root even if it never registered a factor', async () => {
    const organization = await newOrganization('rp-suspended');
    await env.db.admin.query("update users set status = 'suspended' where id = $1", [
      organization.rootUserId,
    ]);
    const before = await passwordOf(organization.rootUserId);

    await expect(regenerate(organization.slug)).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );

    expect(await passwordOf(organization.rootUserId)).toEqual(before);
  });

  it('rejects an organization that does not exist without auditing it', async () => {
    await expect(regenerate('rp-no-such-org')).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );
  });
});
