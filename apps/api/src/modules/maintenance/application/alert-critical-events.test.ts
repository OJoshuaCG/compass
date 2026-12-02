/**
 * SENSIBLE (ruta protegida: auditoría y alertas). Esta prueba la debe revisar una persona.
 * Aviso a la Raíz de los eventos críticos (governance §1.5, GO-6): un aviso por evento, ninguno repetido, la
 * ventana de lectura exacta y aislamiento entre organizaciones.
 */
import { describe, expect, it } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { OrganizationId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import { AlertCriticalEvents, CRITICAL_EVENT_LOOKBACK_MS } from './alert-critical-events.js';
import type { CriticalAuditEvent } from './ports/operational-signal-ports.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ORG_A = asOrganizationId('0198aaaa-0000-7000-8000-00000000000a');
const ORG_B = asOrganizationId('0198aaaa-0000-7000-8000-00000000000b');

const emergencyEvent: CriticalAuditEvent = {
  auditEventId: 'audit-1',
  code: 'emergency_access_granted',
  occurredAt: new Date('2026-12-01T11:58:00.000Z'),
};
const exportEvent: CriticalAuditEvent = {
  auditEventId: 'audit-2',
  code: 'totp_exported',
  occurredAt: new Date('2026-12-01T11:59:00.000Z'),
};

function build(
  options: {
    eventsByOrganization?: Partial<Record<string, readonly CriticalAuditEvent[]>>;
    alreadyAlerted?: readonly string[];
    failingOrganization?: OrganizationId;
  } = {},
) {
  let current: OrganizationId = ORG_A;
  const sinceValues: Date[] = [];
  const alerts: { organizationId: OrganizationId; event: CriticalAuditEvent }[] = [];
  const scope = {
    runAs: <T>(context: ScopeContext, fn: () => Promise<T>) => {
      current = context.organizationId;
      if (options.failingOrganization === context.organizationId) {
        return Promise.reject(new Error('db down'));
      }
      return fn();
    },
  } as unknown as TenantScope;
  const useCase = new AlertCriticalEvents({
    organizations: { listIds: () => Promise.resolve([ORG_A, ORG_B]) },
    reader: {
      listCriticalEventsSince: (since) => {
        sinceValues.push(since);
        return Promise.resolve(options.eventsByOrganization?.[current] ?? []);
      },
    },
    history: {
      hasAlertForAuditEvent: (id) => Promise.resolve(options.alreadyAlerted?.includes(id) === true),
    },
    alerter: {
      alert: (event) => {
        alerts.push({ organizationId: current, event });
        return Promise.resolve();
      },
    },
    scope,
    ids: { next: () => 'request-1' },
    clock: { now: () => NOW },
  });
  return { useCase, alerts, sinceValues };
}

describe('AlertCriticalEvents', () => {
  it('encola un aviso por cada evento crítico nuevo', async () => {
    const { useCase, alerts } = build({
      eventsByOrganization: { [ORG_A]: [emergencyEvent, exportEvent] },
    });

    const summary = await useCase.execute();

    expect(summary.alertsEnqueued).toBe(2);
    expect(alerts.map((alert) => alert.event.auditEventId)).toEqual(['audit-1', 'audit-2']);
  });

  it('no vuelve a avisar de un evento que ya tiene aviso', async () => {
    const { useCase, alerts } = build({
      eventsByOrganization: { [ORG_A]: [emergencyEvent, exportEvent] },
      alreadyAlerted: ['audit-1'],
    });

    const summary = await useCase.execute();

    expect(summary.alertsEnqueued).toBe(1);
    expect(alerts.map((alert) => alert.event.auditEventId)).toEqual(['audit-2']);
  });

  it('lee exactamente la ventana de una hora hacia atrás', async () => {
    const { useCase, sinceValues } = build();

    await useCase.execute();

    expect(sinceValues).toEqual([
      new Date(NOW.getTime() - CRITICAL_EVENT_LOOKBACK_MS),
      new Date(NOW.getTime() - CRITICAL_EVENT_LOOKBACK_MS),
    ]);
    expect(CRITICAL_EVENT_LOOKBACK_MS).toBe(60 * 60 * 1000);
  });

  // SENSIBLE (revisión humana): el aviso de una organización nunca se encola en el contexto de otra.
  it('encola cada aviso en la organización del evento', async () => {
    const { useCase, alerts } = build({
      eventsByOrganization: { [ORG_A]: [emergencyEvent], [ORG_B]: [exportEvent] },
    });

    await useCase.execute();

    expect(alerts).toEqual([
      { organizationId: ORG_A, event: emergencyEvent },
      { organizationId: ORG_B, event: exportEvent },
    ]);
  });

  it('una organización que falla no impide avisar a las demás y se reporta sin su mensaje', async () => {
    const { useCase, alerts } = build({
      eventsByOrganization: { [ORG_B]: [exportEvent] },
      failingOrganization: ORG_A,
    });

    const summary = await useCase.execute();

    expect(alerts.map((alert) => alert.organizationId)).toEqual([ORG_B]);
    expect(summary.failedOrganizations).toHaveLength(1);
    expect(summary.failedOrganizations[0]?.organizationId).toBe(ORG_A);
    expect(JSON.stringify(summary.failedOrganizations)).not.toContain('db down');
  });
});
