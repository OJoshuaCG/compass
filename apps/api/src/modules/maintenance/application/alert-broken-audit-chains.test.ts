/**
 * SENSIBLE (ruta protegida: auditoría y alertas). Esta prueba la debe revisar una persona.
 * Una cadena de auditoría rota es una señal crítica (governance §5): avisa a la Raíz de la organización afectada,
 * una vez al día, y nunca a las demás.
 */
import { describe, expect, it } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { OrganizationId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import { AlertBrokenAuditChains } from './alert-broken-audit-chains.js';
import { ALERT_REPEAT_INTERVAL_MS } from './check-operational-signals.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ORG_A = asOrganizationId('0198aaaa-0000-7000-8000-00000000000a');
const ORG_B = asOrganizationId('0198aaaa-0000-7000-8000-00000000000b');

function build(options: { alerted?: readonly OrganizationId[]; failing?: OrganizationId } = {}) {
  let current: OrganizationId = ORG_A;
  const alerts: { organizationId: OrganizationId; code: string }[] = [];
  const queried: { code: string; since: Date }[] = [];
  const scope = {
    runAs: <T>(context: ScopeContext, fn: () => Promise<T>) => {
      current = context.organizationId;
      if (options.failing === context.organizationId) return Promise.reject(new Error('db down'));
      return fn();
    },
  } as unknown as TenantScope;
  const useCase = new AlertBrokenAuditChains({
    history: {
      hasAlertSince: (code, since) => {
        queried.push({ code, since });
        return Promise.resolve(options.alerted?.includes(current) === true);
      },
    },
    alerter: {
      alert: (code) => {
        alerts.push({ organizationId: current, code });
        return Promise.resolve();
      },
    },
    scope,
    ids: { next: () => 'request-1' },
    clock: { now: () => NOW },
  });
  return { useCase, alerts, queried };
}

describe('AlertBrokenAuditChains', () => {
  it('alerta con audit_chain_broken a cada organización con la cadena rota', async () => {
    const { useCase, alerts } = build();

    const summary = await useCase.execute([ORG_A, ORG_B]);

    expect(alerts).toEqual([
      { organizationId: ORG_A, code: 'audit_chain_broken' },
      { organizationId: ORG_B, code: 'audit_chain_broken' },
    ]);
    expect(summary.alertsEnqueued).toBe(2);
  });

  it('sin cadenas rotas no alerta a nadie', async () => {
    const { useCase, alerts } = build();

    const summary = await useCase.execute([]);

    expect(alerts).toEqual([]);
    expect(summary.alertsEnqueued).toBe(0);
  });

  it('avisa a lo sumo una vez al día por organización', async () => {
    const { useCase, alerts, queried } = build({ alerted: [ORG_A] });

    const summary = await useCase.execute([ORG_A, ORG_B]);

    expect(alerts).toEqual([{ organizationId: ORG_B, code: 'audit_chain_broken' }]);
    expect(summary.alertsEnqueued).toBe(1);
    expect(queried[0]?.since).toEqual(
      new Date(NOW.getTime() - ALERT_REPEAT_INTERVAL_MS.audit_chain_broken),
    );
    expect(ALERT_REPEAT_INTERVAL_MS.audit_chain_broken).toBeLessThan(24 * 60 * 60 * 1000);
  });

  it('una organización que no se pudo avisar no impide avisar a las demás y no revela su mensaje', async () => {
    const { useCase, alerts } = build({ failing: ORG_A });

    const summary = await useCase.execute([ORG_A, ORG_B]);

    expect(alerts).toEqual([{ organizationId: ORG_B, code: 'audit_chain_broken' }]);
    expect(summary.failedOrganizations).toHaveLength(1);
    expect(summary.failedOrganizations[0]?.reason).not.toContain('db down');
  });
});
