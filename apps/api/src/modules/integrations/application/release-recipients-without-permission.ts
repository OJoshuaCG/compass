/**
 * Desvincula a quien dejó de poder recibir avisos de seguridad por un cambio de roles (COD-27, ADR 0047).
 *
 * El borrado al desactivar a una persona o bajarla de rango lo hace la base (migración 0053), pero perder el permiso
 * `alerts.security.manage` porque le quitaron o archivaron un rol, sin cambiar de rango, no toca `users`. El
 * identificador de chat es un dato personal y solo debe existir mientras la persona puede recibir los avisos: esta
 * pasada periódica compara el permiso vigente (lo decide el motor de acceso, no una lista aparte) con quienes siguen
 * vinculadas y desvincula, con rastro en la auditoría, a quien ya no lo conserva.
 *
 * Invariantes de seguridad
 * - El permiso lo decide `SecurityAlertPermission` (roles vigentes recortados por el techo de rango), la misma
 *   comprobación que usa el envío: nunca una regla paralela.
 * - Desvincular y auditar van en la misma transacción de la organización y su aislamiento por filas; si la auditoría
 *   falla, no se desvincula. El evento lo hace el sistema (sin persona que actúa) y lleva solo el motivo, nunca el chat.
 * - Una organización que falla (por ejemplo, el servicio de roles) no impide revisar las demás, y una falla de
 *   lectura nunca desvincula a nadie: en caso de duda se conserva el vínculo (el envío igual ignora a quien no tiene
 *   el permiso).
 */
import type { IdGenerator, OrganizationId } from '../../../shared/kernel/index.js';
import type { AuditLog } from '../../audit/index.js';
import type { TenantScope } from '../../organization/index.js';
import type { SecurityAlertPermission } from './notify-security-alert.js';
import type { AlertRecipientStore } from './ports/alert-recipient-store.js';
import { recordOrThrow } from './record-or-throw.js';

const AUDIT_TARGET_TYPE = 'user';
const PERMISSION_LOST_REASON = 'permission_lost';

export interface ReleaseRecipientsDeps {
  readonly organizations: { listIds(): Promise<readonly OrganizationId[]> };
  readonly scope: TenantScope;
  readonly recipients: Pick<AlertRecipientStore, 'listLinkedRecipients' | 'unlink'>;
  readonly permission: SecurityAlertPermission;
  readonly audit: AuditLog;
  readonly ids: IdGenerator;
}

export interface ReleaseRecipientsSummary {
  readonly organizations: number;
  /** Personas desvinculadas porque ya no tienen el permiso. */
  readonly released: number;
  readonly failedOrganizations: readonly {
    readonly organizationId: OrganizationId;
    /** Nombre del error y su código, nunca el mensaje (puede traer datos). */
    readonly reason: string;
  }[];
}

export class ReleaseRecipientsWithoutPermission {
  constructor(private readonly deps: ReleaseRecipientsDeps) {}

  async execute(): Promise<ReleaseRecipientsSummary> {
    const organizationIds = await this.deps.organizations.listIds();
    const failedOrganizations: { organizationId: OrganizationId; reason: string }[] = [];
    let released = 0;
    for (const organizationId of organizationIds) {
      try {
        released += await this.releaseOrganization(organizationId);
      } catch (error) {
        // Una organización con problemas no debe impedir revisar las demás.
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }
    return { organizations: organizationIds.length, released, failedOrganizations };
  }

  private releaseOrganization(organizationId: OrganizationId): Promise<number> {
    const { scope, recipients, permission, audit, ids } = this.deps;
    return scope.runAs({ organizationId, actorId: null, requestId: ids.next() }, async () => {
      const linked = await recipients.listLinkedRecipients();
      let released = 0;
      for (const recipient of linked) {
        if (await permission.holdsPermission(recipient.userId, recipient.rank)) continue;
        await recipients.unlink(recipient.userId);
        await recordOrThrow(audit, {
          action: 'integration.recipient_unlinked',
          actorId: null,
          targetType: AUDIT_TARGET_TYPE,
          targetId: recipient.userId,
          outcome: 'success',
          reasonCode: null,
          ip: null,
          requestId: ids.next(),
          metadata: { self: false, reason: PERMISSION_LOST_REASON },
        });
        released += 1;
      }
      return released;
    });
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? `${error.name}:${code}` : error.name;
  }
  return 'UnknownError';
}
