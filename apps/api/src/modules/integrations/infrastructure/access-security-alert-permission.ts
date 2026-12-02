import type { Rank, UserId } from '../../../shared/kernel/index.js';
import { effectivePermissions } from '../../access/index.js';
import type { RoleRepository } from '../../access/index.js';
import type { SecurityAlertPermission } from '../application/notify-security-alert.js';

const SECURITY_ALERTS_PERMISSION = 'alerts.security.manage';

/**
 * Decide con el motor de acceso (roles vigentes de la persona recortados por el techo de su rango) si conserva el
 * permiso de recibir avisos de seguridad. Solo lee: no audita ni niega nada, porque no es una acción de la persona.
 */
export class AccessSecurityAlertPermission implements SecurityAlertPermission {
  constructor(private readonly roles: Pick<RoleRepository, 'rolePermissionsOf'>) {}

  async holdsPermission(userId: UserId, rank: Rank): Promise<boolean> {
    const rolePermissions = await this.roles.rolePermissionsOf(userId);
    return effectivePermissions(rolePermissions, rank).has(SECURITY_ALERTS_PERMISSION);
  }
}
