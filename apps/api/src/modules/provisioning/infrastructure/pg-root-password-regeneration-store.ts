/**
 * Invariantes de seguridad
 * - Se ejecuta con una conexión de OPERACIONES (administrador): `iam_app` no puede hacerlo y nunca se
 *   usa desde una petición HTTP.
 * - «Nunca completó su alta» se comprueba AQUÍ, dentro de la transacción y con la fila de la Raíz
 *   bloqueada: estado `invited` y ningún factor registrado, ni vigente ni revocado. Una Raíz que
 *   `recover-root` dejó en `invited` conserva sus factores revocados, así que no pasa: esa vía exige el
 *   control dual de los custodios.
 * - El cambio de contraseña, el cierre de las sesiones abiertas de la Raíz y su auditoría ocurren en la misma
 *   transacción.
 * - La auditoría no lleva contraseñas ni hashes: solo que ocurrió.
 */
import type { Pool } from 'pg';

import type {
  RootPasswordRegenerationPlan,
  RootPasswordRegenerationStore,
} from '../application/regenerate-root-password.js';
import type { RootIdentity } from '../application/recover-root.js';

const ROOT_RANK = 0;

export class PgRootPasswordRegenerationStore implements RootPasswordRegenerationStore {
  constructor(private readonly adminPool: Pool) {}

  async findRoot(organizationSlug: string): Promise<RootIdentity | null> {
    const result = await this.adminPool.query<{
      organization_id: string;
      user_id: string;
      email: string;
      display_name: string;
    }>(
      `select o.id as organization_id, u.id as user_id, u.email, u.display_name
         from organizations o
         join users u on u.organization_id = o.id and u.rank = $2
         join user_roles ur on ur.organization_id = u.organization_id and ur.user_id = u.id
         join roles r on r.organization_id = ur.organization_id and r.id = ur.role_id
        where o.slug = $1 and r.name = 'Root'`,
      [organizationSlug, ROOT_RANK],
    );
    const row = result.rows[0];
    if (result.rows.length !== 1 || row === undefined) return null;
    return {
      organizationId: row.organization_id,
      rootUserId: row.user_id,
      email: row.email,
      displayName: row.display_name,
    };
  }

  async regenerate(plan: RootPasswordRegenerationPlan): Promise<boolean> {
    const { root, newPasswordHash, regeneratedAt } = plan;
    const client = await this.adminPool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.org_id', $1, true)", [root.organizationId]);

      const locked = await client.query<{ status: string }>(
        `select u.status
           from users u
          where u.organization_id = $1 and u.id = $2 and u.rank = $3
            for update of u`,
        [root.organizationId, root.rootUserId, ROOT_RANK],
      );
      if (locked.rows[0]?.status !== 'invited') {
        await client.query('rollback');
        return false;
      }
      const registeredFactors = await client.query(
        `select 1 from user_totp_factors where organization_id = $1 and user_id = $2
         union all
         select 1 from webauthn_credentials where organization_id = $1 and user_id = $2`,
        [root.organizationId, root.rootUserId],
      );
      if (registeredFactors.rows.length > 0) {
        await client.query('rollback');
        return false;
      }

      const passwordUpdate = await client.query(
        `update user_passwords set argon2_hash = $3, must_change = true, changed_at = $4
          where organization_id = $1 and user_id = $2`,
        [root.organizationId, root.rootUserId, newPasswordHash, regeneratedAt],
      );
      // Si no cambió exactamente una fila, se imprimiría una contraseña que no quedó guardada: la
      // excepción deshace todo (el `catch` hace rollback).
      if (passwordUpdate.rowCount !== 1) {
        throw new Error('The Root initial password could not be replaced consistently.');
      }
      // Una sesión abierta con la contraseña vieja (por ejemplo, de quien la vio) no debe sobrevivir al cambio:
      // con ella se podría registrar un factor propio y quedarse con la Raíz. Igual que `recover-root`.
      await client.query(
        'update sessions set revoked_at = $3 where organization_id = $1 and user_id = $2 and revoked_at is null',
        [root.organizationId, root.rootUserId, regeneratedAt],
      );
      await client.query(
        `insert into audit_events (organization_id, action, target_type, target_id, outcome, metadata)
         values ($1, 'auth.root_password_regenerated', 'user', $2, 'success', '{}'::jsonb)`,
        [root.organizationId, root.rootUserId],
      );
      await client.query('commit');
      return true;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordRejection(root: RootIdentity): Promise<void> {
    const client = await this.adminPool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.org_id', $1, true)", [root.organizationId]);
      await client.query(
        `insert into audit_events (organization_id, action, target_type, target_id, outcome, metadata)
         values ($1, 'auth.root_password_regeneration_rejected', 'user', $2, 'denied', '{}'::jsonb)`,
        [root.organizationId, root.rootUserId],
      );
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }
}
