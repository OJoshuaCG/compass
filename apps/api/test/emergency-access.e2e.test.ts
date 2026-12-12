/**
 * SENSIBLE (ruta protegida: acceso a la bóveda). Esta prueba la debe revisar una persona.
 * Acceso de emergencia (COD-14) de punta a punta con PostgreSQL real: quien tiene el permiso se concede VIEW a una
 * cuenta por una hora, con reautenticación y motivo escrito; no puede compartir ni exportar con él; se avisa a quienes
 * gestionan la cuenta; queda en la auditoría; y a la hora termina solo.
 */
import type {
  Account,
  Credential,
  EmergencyAccessResponse,
  ProblemDetails,
  RevealedPassword,
  Role,
} from '@iam/contracts';
import { generateSync } from 'otplib';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  freshTotp,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const REASON = 'Cliente reporta cuenta bloqueada; el responsable está fuera de oficina';
const PASSWORD_CANARY = 'Canary-Vault-Password-5512';
const ONE_HOUR_MS = 60 * 60 * 1000;
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

let env: E2eEnvironment;
let orgId: string;
let root: EnrolledSession;
let owner: EnrolledSession;
let admin: EnrolledSession;
let leader: EnrolledSession;
let instagramId: string;

const userId = async (email: string): Promise<string> =>
  (await env.db.admin.query<{ id: string }>('select id from users where email = $1', [email]))
    .rows[0]?.id ?? '';

const reauth = async (who: EnrolledSession): Promise<void> => {
  expect(
    (await who.client.post('/auth/reauth', { code: freshTotp(who.secret, env.clock) })).status,
  ).toBe(204);
};

const newAccount = async (displayName: string): Promise<Account> => {
  const created = await owner.client.post<Account>('/accounts', {
    platformId: instagramId,
    displayName,
  });
  expect(created.status).toBe(201);
  return created.body;
};

const newCredential = async (accountId: string): Promise<Credential> => {
  const created = await owner.client.post<Credential>(`/accounts/${accountId}/credentials`, {
    label: 'Principal',
    username: 'brand@example.test',
    password: PASSWORD_CANARY,
  });
  expect(created.status).toBe(201);
  return created.body;
};

const TOTP_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const PERIOD_SECONDS = 30;

/** Credencial con el segundo factor registrado y confirmado: así exportarlo SÍ funcionaría con nivel MANAGE. */
const newCredentialWithTotp = async (accountId: string): Promise<Credential> => {
  const credential = await newCredential(accountId);
  expect(
    (
      await owner.client.post(`/credentials/${credential.id}/totp`, {
        otpauthUri: `otpauth://totp/Brand:ada@brand.example?secret=${TOTP_SECRET}&issuer=Brand`,
      })
    ).status,
  ).toBe(201);
  const code = generateSync({
    secret: TOTP_SECRET,
    strategy: 'totp',
    digits: 6,
    period: PERIOD_SECONDS,
    epoch: Math.floor(env.clock.now().getTime() / 1000),
  });
  expect(
    (await owner.client.post(`/credentials/${credential.id}/totp/confirm`, { code })).status,
  ).toBe(200);
  return credential;
};

const canSee = async (who: EnrolledSession, accountId: string): Promise<boolean> =>
  (await who.client.get(`/accounts/${accountId}`)).status === 200;

const requestEmergency = (who: EnrolledSession, accountId: string, reason: unknown = REASON) =>
  who.client.post<EmergencyAccessResponse & ProblemDetails>(
    `/accounts/${accountId}/emergency-access`,
    { reason },
  );

const shareRows = async (accountId: string, email: string) =>
  (
    await env.db.admin.query<{
      level: string;
      expires_at: Date | null;
      reason: string | null;
      revoked_at: Date | null;
    }>(
      `select level, expires_at, reason, revoked_at from shares
        where resource_id = $1 and grantee_id = $2 order by created_at`,
      [accountId, await userId(email)],
    )
  ).rows;

const auditRows = async (action: string) =>
  (
    await env.db.admin.query<{
      outcome: string;
      target_id: string | null;
      metadata: Record<string, unknown>;
    }>(
      'select outcome, target_id, metadata from audit_events where organization_id = $1 and action = $2 order by seq',
      [orgId, action],
    )
  ).rows;

const noticesTo = async (email: string) =>
  (
    await env.db.admin.query(
      `select 1 from outbox_events
        where type = 'user.security_notice' and payload->>'kind' = 'emergency_access'
          and payload->>'userId' = $1`,
      [await userId(email)],
    )
  ).rowCount ?? 0;

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'ea',
    rootEmail: 'root@ea.test',
    rootName: 'Ada Lovelace',
  });
  orgId = created.organizationId;
  const rootClient = new TestClient(env, '203.0.113.130');
  await rootClient.post('/auth/login', { email: 'root@ea.test', password: STRONG_PASSWORD });
  root = await enroll(env, rootClient);

  const roles = (await root.client.get<{ data: Role[] }>('/roles')).body.data;
  const roleId = (name: string): string => roles.find((role) => role.name === name)?.id ?? '';
  owner = await inviteAndOnboard(env, root.client, {
    email: 'owner@ea.test',
    rank: 3,
    roleIds: [roleId('Operator')],
  });
  admin = await inviteAndOnboard(env, root.client, {
    email: 'admin@ea.test',
    rank: 1,
    roleIds: [roleId('Administrator')],
  });
  leader = await inviteAndOnboard(env, root.client, {
    email: 'leader@ea.test',
    rank: 2,
    roleIds: [roleId('Leader')],
  });
  const platforms = await owner.client.get<{ data: { id: string; slug: string }[] }>('/platforms');
  const instagram = platforms.body.data.find((platform) => platform.slug === 'instagram');
  instagramId = instagram?.id ?? '';
});

afterAll(async () => {
  await env.close();
});

describe('emergency access (COD-14)', () => {
  it('grants VIEW for one hour: the Administrator sees the account and reveals its password', async () => {
    const account = await newAccount('Cuenta de emergencia');
    const credential = await newCredential(account.id);
    expect(await canSee(admin, account.id)).toBe(false);
    await reauth(admin);

    const response = await requestEmergency(admin, account.id);

    expect(response.status).toBe(200);
    const expiresAt = new Date(response.body.expiresAt).getTime();
    expect(Math.abs(expiresAt - (Date.now() + ONE_HOUR_MS))).toBeLessThan(CLOCK_TOLERANCE_MS);
    expect(await canSee(admin, account.id)).toBe(true);
    await reauth(admin);
    const revealed = await admin.client.post<RevealedPassword>(
      `/credentials/${credential.id}/reveal`,
    );
    expect(revealed.status).toBe(200);
    expect(revealed.body.password).toBe(PASSWORD_CANARY);
    const [share] = await shareRows(account.id, 'admin@ea.test');
    expect(share).toMatchObject({ level: 'VIEW', reason: REASON, revoked_at: null });
    // El vencimiento guardado en la base (no solo el de la respuesta) es de una hora: sin él el acceso sería permanente.
    expect(share?.expires_at).not.toBeNull();
    expect(Math.abs((share?.expires_at?.getTime() ?? 0) - (Date.now() + ONE_HOUR_MS))).toBeLessThan(
      CLOCK_TOLERANCE_MS,
    );
  });

  // SENSIBLE (revisión humana): VIEW no basta para compartir, exportar el segundo factor ni editar. La credencial tiene
  // un TOTP real confirmado, así que exportarlo SÍ funcionaría con MANAGE: lo único que lo frena es el nivel.
  it('does not allow sharing, editing or exporting the second factor with it', async () => {
    const account = await newAccount('Solo ver');
    const credential = await newCredentialWithTotp(account.id);
    await reauth(admin);
    expect((await requestEmergency(admin, account.id)).status).toBe(200);

    const share = await admin.client.post<ProblemDetails>(`/accounts/${account.id}/shares`, {
      granteeType: 'user',
      granteeId: await userId('leader@ea.test'),
      level: 'VIEW',
    });
    const edit = await admin.client.patch<ProblemDetails>(`/accounts/${account.id}`, {
      displayName: 'Renombrada con acceso de emergencia',
    });
    await reauth(admin);
    const exported = await admin.client.post<ProblemDetails>(
      `/credentials/${credential.id}/totp/export`,
      { reason: 'Intento de exportar el segundo factor con acceso de emergencia' },
    );

    expect(share.status).toBe(403);
    expect(edit.status).toBe(403);
    expect(exported.status).toBe(403);
    expect(exported.body.code).toBe('AUTHZ.SHARE');
  });

  it('is audited with the written reason and notifies the people who manage the account, not the requester', async () => {
    const account = await newAccount('Con aviso');
    await reauth(admin);
    const before = await noticesTo('owner@ea.test');
    const adminBefore = await noticesTo('admin@ea.test');

    expect((await requestEmergency(admin, account.id)).status).toBe(200);

    const events = (await auditRows('share.emergency_granted')).filter(
      (event) => event.target_id === account.id,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      outcome: 'success',
      metadata: { level: 'VIEW', reason: REASON, notified: 1 },
    });
    expect(await noticesTo('owner@ea.test')).toBe(before + 1);
    expect(await noticesTo('admin@ea.test')).toBe(adminBefore);
    // El aviso viaja solo con ids, tipo y fecha: nunca el nombre de la cuenta ni el motivo.
    const queued = await env.db.admin.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events
        where type = 'user.security_notice' and payload->>'kind' = 'emergency_access'`,
    );
    expect(queued.rows.length).toBeGreaterThan(0);
    for (const row of queued.rows) {
      expect(Object.keys(row.payload).sort()).toEqual(['kind', 'occurredAt', 'userId']);
      expect(JSON.stringify(row.payload)).not.toContain('Con aviso');
      expect(JSON.stringify(row.payload)).not.toContain(REASON);
    }
  });

  // SENSIBLE (revisión humana): se avisa a quien gestiona la cuenta HOY, igual que decide `effective_access`: por un
  // grupo sí, pero no si el grupo está archivado, ni si la persona está inactiva, ni si el MANAGE venció o se revocó.
  it('notifies exactly the people who manage the account today (groups too; not archived, expired, revoked or inactive)', async () => {
    const account = await newAccount('Gestores variados');
    await inviteAndOnboard(env, root.client, { email: 'gm@ea.test', rank: 3 });
    await inviteAndOnboard(env, root.client, {
      email: 'agm@ea.test',
      rank: 3,
    });
    await inviteAndOnboard(env, root.client, {
      email: 'exp@ea.test',
      rank: 3,
    });
    await inviteAndOnboard(env, root.client, {
      email: 'rev@ea.test',
      rank: 3,
    });
    await inviteAndOnboard(env, root.client, {
      email: 'ina@ea.test',
      rank: 3,
    });
    const creator = await userId('root@ea.test');
    const newGroup = async (name: string, member: string, archived: boolean): Promise<string> => {
      const group = await env.db.admin.query<{ id: string }>(
        `insert into groups (organization_id, name, created_by, archived_at)
         values ($1, $2, $3, $4) returning id`,
        [orgId, name, creator, archived ? new Date() : null],
      );
      await env.db.admin.query(
        `insert into group_memberships (organization_id, group_id, user_id, role, added_by)
         values ($1, $2, $3, 'member', $4)`,
        [orgId, group.rows[0]?.id, await userId(member), creator],
      );
      return group.rows[0]?.id ?? '';
    };
    const manage = async (
      granteeType: 'user' | 'group',
      granteeId: string,
      extra: { expiresAt?: Date; revoked?: boolean } = {},
    ): Promise<void> => {
      await env.db.admin.query(
        `insert into shares (organization_id, resource_type, resource_id, grantee_type, grantee_id, level, granted_by,
                             expires_at, revoked_at, revoked_by)
         values ($1, 'account', $2, $3, $4, 'MANAGE', $5, $6, $7, $8)`,
        [
          orgId,
          account.id,
          granteeType,
          granteeId,
          creator,
          extra.expiresAt ?? null,
          extra.revoked === true ? new Date() : null,
          extra.revoked === true ? creator : null,
        ],
      );
    };
    await manage('group', await newGroup('Gestores', 'gm@ea.test', false));
    await manage('group', await newGroup('Gestores archivados', 'agm@ea.test', true));
    await manage('user', await userId('exp@ea.test'), { expiresAt: new Date(Date.now() - 60_000) });
    await manage('user', await userId('rev@ea.test'), { revoked: true });
    await manage('user', await userId('ina@ea.test'));
    await env.db.admin.query("update users set status = 'suspended' where email = 'ina@ea.test'");
    const before = new Map<string, number>();
    const emails = ['owner', 'gm', 'agm', 'exp', 'rev', 'ina', 'admin'].map(
      (name) => `${name}@ea.test`,
    );
    for (const email of emails) before.set(email, await noticesTo(email));
    await reauth(admin);

    expect((await requestEmergency(admin, account.id)).status).toBe(200);

    const received = async (email: string): Promise<number> =>
      (await noticesTo(email)) - (before.get(email) ?? 0);
    expect(await received('owner@ea.test')).toBe(1);
    expect(await received('gm@ea.test')).toBe(1);
    for (const email of [
      'agm@ea.test',
      'exp@ea.test',
      'rev@ea.test',
      'ina@ea.test',
      'admin@ea.test',
    ]) {
      expect(await received(email), email).toBe(0);
    }
    const events = (await auditRows('share.emergency_granted')).filter(
      (event) => event.target_id === account.id,
    );
    expect(events[0]?.metadata).toMatchObject({ notified: 2 });
  });

  // SENSIBLE (revisión humana): aislamiento por organización. La Raíz de OTRA organización tiene el permiso, pero no ve
  // ni toca las cuentas de ésta.
  it('does not work across organizations', async () => {
    const account = await newAccount('De otra organización');
    await env.bootstrapOrganization({
      slug: 'ea2',
      rootEmail: 'root@ea2.test',
      rootName: 'Grace Hopper',
    });
    const otherClient = new TestClient(env, '203.0.113.131');
    await otherClient.post('/auth/login', { email: 'root@ea2.test', password: STRONG_PASSWORD });
    const otherRoot = await enroll(env, otherClient);
    await reauth(otherRoot);

    const response = await requestEmergency(otherRoot, account.id);

    expect(response.status).toBe(404);
    const shares = await env.db.admin.query(
      'select 1 from shares where resource_id = $1 and grantee_id = $2',
      [account.id, await userId('root@ea2.test')],
    );
    expect(shares.rowCount).toBe(0);
  });

  it('the access ends by itself after the hour', async () => {
    const account = await newAccount('Vence');
    await reauth(admin);
    expect((await requestEmergency(admin, account.id)).status).toBe(200);
    expect(await canSee(admin, account.id)).toBe(true);

    await env.db.admin.query(
      "update shares set expires_at = now() - interval '1 minute' where resource_id = $1 and grantee_id = $2",
      [account.id, await userId('admin@ea.test')],
    );

    expect(await canSee(admin, account.id)).toBe(false);
  });

  it('after it expired, asking again closes the old one and grants a new hour (with its own audit event)', async () => {
    const account = await newAccount('Se renueva pidiéndolo');
    await reauth(admin);
    expect((await requestEmergency(admin, account.id)).status).toBe(200);
    await env.db.admin.query(
      "update shares set expires_at = now() - interval '1 minute' where resource_id = $1 and grantee_id = $2",
      [account.id, await userId('admin@ea.test')],
    );
    await reauth(admin);

    const again = await requestEmergency(admin, account.id);

    expect(again.status).toBe(200);
    expect(await canSee(admin, account.id)).toBe(true);
    const rows = await shareRows(account.id, 'admin@ea.test');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.revoked_at).not.toBeNull();
    const events = (await auditRows('share.emergency_granted')).filter(
      (event) => event.target_id === account.id,
    );
    expect(events).toHaveLength(2);
  });

  // SENSIBLE (revisión humana): sin reautenticación reciente no se concede nada.
  it('requires a recent reauthentication', async () => {
    const account = await newAccount('Sin reautenticar');
    const freshAdmin = await inviteAndOnboard(env, root.client, {
      email: 'admin2@ea.test',
      rank: 1,
      roleIds: [
        (await root.client.get<{ data: Role[] }>('/roles')).body.data.find(
          (role) => role.name === 'Administrator',
        )?.id ?? '',
      ],
    });

    const response = await requestEmergency(freshAdmin, account.id);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.REAUTH_REQUIRED');
    expect(await shareRows(account.id, 'admin2@ea.test')).toEqual([]);
  });

  // SENSIBLE (revisión humana): solo Raíz y Administradores con el permiso; los demás son negados y auditados.
  it.each(['leader', 'owner'] as const)(
    'denies a %s without the permission, even re-authenticated, and audits the denial',
    async (who) => {
      const account = await newAccount(`Negada a ${who}`);
      const person = who === 'leader' ? leader : owner;
      await reauth(person);
      const deniedBefore = (await auditRows('authz.denied')).length;

      const response = await requestEmergency(person, account.id);

      expect(response.status).toBe(403);
      expect(await shareRows(account.id, `${who}@ea.test`)).toEqual(
        who === 'owner' ? [expect.anything()] : [],
      );
      expect((await auditRows('authz.denied')).length).toBe(deniedBefore + 1);
    },
  );

  it('demands a written reason of at least 10 characters', async () => {
    const account = await newAccount('Sin motivo');
    await reauth(admin);

    for (const reason of ['', 'x', '         ', 'corto', null]) {
      expect((await requestEmergency(admin, account.id, reason)).status).toBe(422);
    }
    expect(await shareRows(account.id, 'admin@ea.test')).toEqual([]);
  });

  it('does not override an access the person already has directly', async () => {
    const account = await newAccount('Ya tiene acceso');
    expect(
      (
        await owner.client.post(`/accounts/${account.id}/shares`, {
          granteeType: 'user',
          granteeId: await userId('admin@ea.test'),
          level: 'USE',
        })
      ).status,
    ).toBe(201);
    await reauth(admin);
    const deniedBefore = (await auditRows('authz.denied')).length;

    const response = await requestEmergency(admin, account.id);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('SHARE.ALREADY_EXISTS');
    expect((await auditRows('authz.denied')).length).toBe(deniedBefore + 1);
    expect(await shareRows(account.id, 'admin@ea.test')).toEqual([
      expect.objectContaining({ level: 'USE' }),
    ]);
  });

  it('rejects an archived account and an unknown one', async () => {
    const account = await newAccount('Archivada');
    // Un Operador no puede archivar: se archiva directamente en la base, que es lo que importa aquí.
    await env.db.admin.query(
      "update accounts set status = 'archived', archived_at = now() where id = $1",
      [account.id],
    );
    await reauth(admin);

    const deniedBefore = (await auditRows('authz.denied')).length;

    const archived = await requestEmergency(admin, account.id);
    const unknown = await requestEmergency(admin, '0198cccc-0000-7000-8000-00000000ffff');

    // Los dos intentos quedan auditados como negación: quien sondea cuentas con este permiso deja rastro.
    expect((await auditRows('authz.denied')).length).toBe(deniedBefore + 2);

    expect(archived.status).toBe(409);
    expect(archived.body.code).toBe('ACCOUNT.ARCHIVED');
    expect(unknown.status).toBe(404);
  });
});
