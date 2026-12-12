import type { AuditLog } from '../../audit/index.js';

/**
 * `AuditLog.record` devuelve un resultado en vez de lanzar. En los casos de uso de integraciones un fallo de
 * auditoría revierte la acción (GO-3: si la auditoría falla, la acción sensible falla).
 */
export async function recordOrThrow(
  audit: AuditLog,
  input: Parameters<AuditLog['record']>[0],
): Promise<void> {
  const recorded = await audit.record(input);
  if (!recorded.ok) throw recorded.error;
}
