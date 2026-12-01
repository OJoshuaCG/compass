/**
 * SENSIBLE (ruta protegida: bóveda, auditoría y autorización). Esta prueba la debe revisar una persona.
 *
 * Recorre por la API real, contra PostgreSQL, lo que ve y atiende quien recibe una cuenta tras una baja
 * (governance §2.2 y §2.4): la lista de tareas de rotación con de quién vienen (el informe de baja), quién ve qué,
 * que la negación queda auditada, que cambiar la contraseña cierra la tarea en la misma operación y que la baja
 * mide cuánto dura.
 */
import { pageSchema, rotationTaskSchema } from '@iam/contracts';
import type { ProblemDetails, Role } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const tasksPageSchema = pageSchema(rotationTaskSchema);
const OVERDUE_BY_MS = 60 * 60 * 1000;
const NEW_PASSWORD = 'Another-Strong-Password-42!';

let env: E2eEnvironment;
let organizationId: string;
let rootUserId: string;
let admin: EnrolledSession;
let bystander: EnrolledSession;
let operator: EnrolledSession;
let adminId: string;
let leaverId: string;
let accountId: string;
let credentialId: string;

const userIdOf = async (email: string): Promise<string> =>
  (await env.db.admin.query<{ id: string }>('select id from users where email = $1', [email]))
    .rows[0]?.id ?? '';

async function readTasks(client: TestClient, view: string) {
  const response = await client.get(`/rotation-tasks?view=${view}&limit=100`);
  expect(response.status).toBe(200);
  return tasksPageSchema.parse(response.body).data;
}

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'rotation',
    rootEmail: 'root@rotation.test',
    rootName: 'Ada Lovelace',
  });
  organizationId = created.organizationId;
  rootUserId = created.rootUserId;

  const rootClient = new TestClient(env, '203.0.113.150');
  await rootClient.post('/auth/login', { email: 'root@rotation.test', password: STRONG_PASSWORD });
  const root = await enroll(env, rootClient);
  const roles = (await root.client.get<{ data: Role[] }>('/roles')).body.data;
  const roleId = (name: string): string => roles.find((role) => role.name === name)?.id ?? '';

  admin = await inviteAndOnboard(env, root.client, {
    email: 'admin@rotation.test',
    rank: 1,
    roleIds: [roleId('Administrator')],
  });
  await inviteAndOnboard(env, admin.client, {
    email: 'leaver@rotation.test',
    rank: 2,
    roleIds: [roleId('Leader')],
    name: 'Persona Saliente',
  });
  bystander = await inviteAndOnboard(env, root.client, {
    email: 'bystander@rotation.test',
    rank: 2,
    roleIds: [roleId('Leader')],
  });
  operator = await inviteAndOnboard(env, root.client, {
    email: 'operator@rotation.test',
    rank: 3,
    roleIds: [roleId('Operator')],
  });
  adminId = await userIdOf('admin@rotation.test');
  leaverId = await userIdOf('leaver@rotation.test');

  // Una cuenta con una credencial cuyo único responsable es quien se va.
  const account = await env.db.admin.query<{ id: string }>(
    `insert into accounts (organization_id, platform_id, display_name, created_by)
     values ($1, (select id from platforms where slug = 'custom' and organization_id is null), 'Cuenta de la marca', $2)
     returning id`,
    [organizationId, rootUserId],
  );
  accountId = account.rows[0]?.id ?? '';
  await env.db.admin.query(
    `insert into shares (organization_id, resource_type, resource_id, grantee_type, grantee_id, level, granted_by)
     values ($1, 'account', $2, 'user', $3, 'MANAGE', $4)`,
    [organizationId, accountId, leaverId, rootUserId],
  );
  const credential = await env.db.admin.query<{ id: string }>(
    `insert into credentials (organization_id, account_id, label, kind, created_by)
     values ($1, $2, 'Acceso principal', 'password', $3) returning id`,
    [organizationId, accountId, rootUserId],
  );
  credentialId = credential.rows[0]?.id ?? '';

  expect((await admin.client.post(`/users/${leaverId}/deactivate`)).status).toBe(204);
});

afterAll(async () => {
  await env.close();
});

describe('GET /rotation-tasks', () => {
  it('requires a session', async () => {
    expect((await new TestClient(env, '203.0.113.151').get('/rotation-tasks')).status).toBe(401);
  });

  it('shows the receiver the task created by the baja, with who it comes from (the offboarding report)', async () => {
    const pending = await readTasks(admin.client, 'pending');

    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      credential: { id: credentialId, label: 'Acceso principal' },
      account: { id: accountId, name: 'Cuenta de la marca' },
      trigger: 'user_deactivated',
      triggeredBy: { id: leaverId, displayName: 'Persona Saliente' },
      assignedTo: { id: adminId },
      status: 'pending',
      isOverdue: false,
      completedAt: null,
    });
  });

  it('does not show it to a person it is not assigned to, even with the permission', async () => {
    expect(await readTasks(bystander.client, 'pending')).toEqual([]);
  });

  it('denies a person without the permission and audits the denial', async () => {
    const response = await operator.client.get<ProblemDetails>('/rotation-tasks');

    expect(response.status).toBe(403);
    const operatorId = await userIdOf('operator@rotation.test');
    const denial = await env.db.admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events
        where organization_id = $1 and action = 'authz.denied' and actor_id = $2
        order by seq desc limit 1`,
      [organizationId, operatorId],
    );
    expect(denial.rows[0]?.metadata).toMatchObject({ permission: 'rotation.manage' });
  });

  it('rejects a view it does not know', async () => {
    expect((await admin.client.get('/rotation-tasks?view=everything')).status).toBe(422);
  });

  it('lists an open task past its deadline as overdue and not as pending', async () => {
    const lateCredential = await env.db.admin.query<{ id: string }>(
      `insert into credentials (organization_id, account_id, label, kind, created_by)
       values ($1, $2, 'Acceso atrasado', 'password', $3) returning id`,
      [organizationId, accountId, rootUserId],
    );
    await env.db.admin.query(
      `insert into rotation_tasks (organization_id, credential_id, trigger, assigned_to, priority, due_at)
       values ($1, $2, 'manual', $3, 'normal', $4)`,
      [
        organizationId,
        lateCredential.rows[0]?.id,
        adminId,
        new Date(env.clock.now().getTime() - OVERDUE_BY_MS),
      ],
    );

    const overdue = await readTasks(admin.client, 'overdue');
    const pending = await readTasks(admin.client, 'pending');

    expect(overdue.map((task) => task.credential.label)).toEqual(['Acceso atrasado']);
    expect(overdue[0]?.isOverdue).toBe(true);
    expect(pending.map((task) => task.credential.label)).not.toContain('Acceso atrasado');
  });
});

describe('attending a task', () => {
  it('closes the task when a new password is registered, in the same operation, and audits how many', async () => {
    const changed = await admin.client.post(`/credentials/${credentialId}/password`, {
      password: NEW_PASSWORD,
    });
    expect(changed.status).toBe(201);

    const pending = await readTasks(admin.client, 'pending');
    const completed = await readTasks(admin.client, 'completed');

    expect(pending.map((task) => task.credential.id)).not.toContain(credentialId);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      credential: { id: credentialId },
      status: 'done',
      isOverdue: false,
    });
    expect(completed[0]?.completedAt).not.toBeNull();
    const audit = await env.db.admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events
        where organization_id = $1 and action = 'credential.password_changed' and target_id = $2`,
      [organizationId, credentialId],
    );
    expect(audit.rows[0]?.metadata).toMatchObject({ closedRotationTasks: 1 });
  });

  describe('without rotating anything', () => {
    let ownCredentialId: string;

    beforeAll(async () => {
      const created = await admin.client.post<{ id: string }>(
        `/accounts/${accountId}/credentials`,
        {
          label: 'Con historial',
          username: 'usuario',
          password: 'First-Strong-Password-1!',
        },
      );
      expect(created.status).toBe(201);
      ownCredentialId = created.body.id;
      await env.db.admin.query(
        `insert into rotation_tasks (organization_id, credential_id, trigger, assigned_to, priority, due_at)
         values ($1, $2, 'user_deactivated', $3, 'high', $4)`,
        [organizationId, ownCredentialId, adminId, new Date(env.clock.now().getTime() + 3600_000)],
      );
    });

    const isStillOpen = async (): Promise<boolean> =>
      (await readTasks(admin.client, 'pending')).some(
        (task) => task.credential.id === ownCredentialId,
      );

    it('keeps the task open when the same password is saved again', async () => {
      const again = await admin.client.post(`/credentials/${ownCredentialId}/password`, {
        password: 'First-Strong-Password-1!',
      });

      expect(again.status).toBe(201);
      expect(await isStillOpen()).toBe(true);
    });

    it('keeps the task open when an old version is restored, because that secret already existed', async () => {
      const restored = await admin.client.post(
        `/credentials/${ownCredentialId}/versions/1/restore`,
      );

      expect(restored.status).toBe(201);
      expect(await isStillOpen()).toBe(true);
    });

    it('keeps the task open when an OLDER password is typed again, not only the current one', async () => {
      // Se pasa por otra contraseña antes de volver a la primera: ya no es la vigente, pero sigue siendo una conocida.
      const other = await admin.client.post(`/credentials/${ownCredentialId}/password`, {
        password: 'Second-Strong-Password-2!',
      });
      expect(other.status).toBe(201);
      // Una contraseña que la credencial nunca tuvo SÍ cierra la tarea; se reabre a mano para probar lo siguiente.
      expect(await isStillOpen()).toBe(false);
      await env.db.admin.query(
        `update rotation_tasks set status = 'pending', completed_at = null where credential_id = $1`,
        [ownCredentialId],
      );

      const back = await admin.client.post(`/credentials/${ownCredentialId}/password`, {
        password: 'First-Strong-Password-1!',
      });

      expect(back.status).toBe(201);
      expect(await isStillOpen()).toBe(true);
    });

    it('closes it only with a password the credential never had', async () => {
      const changed = await admin.client.post(`/credentials/${ownCredentialId}/password`, {
        password: 'Third-Strong-Password-3!',
      });

      expect(changed.status).toBe(201);
      expect(await isStillOpen()).toBe(false);
    });
  });

  it('does not close a task of a credential the new password did not touch', async () => {
    const stillOpen = await readTasks(admin.client, 'overdue');

    expect(stillOpen.map((task) => task.credential.label)).toEqual(['Acceso atrasado']);
  });
});

describe('measuring the baja', () => {
  it('records how long the offboarding held the hierarchy lock, as a number', async () => {
    const audit = await env.db.admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events
        where organization_id = $1 and action = 'user.deactivated' and target_id = $2`,
      [organizationId, leaverId],
    );

    expect(typeof audit.rows[0]?.metadata.durationMs).toBe('number');
    expect(audit.rows[0]?.metadata.durationMs).toBeGreaterThanOrEqual(0);
  });
});
