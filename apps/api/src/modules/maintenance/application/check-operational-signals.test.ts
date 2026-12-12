/**
 * SENSIBLE (ruta protegida: auditoría y alertas). Esta prueba la debe revisar una persona.
 * Vigilante de señales de operación (COD-7, governance §5): umbrales exactos decididos el 2026-12-01, un aviso a lo
 * sumo por señal y organización dentro de su intervalo, y aislamiento entre organizaciones.
 */
import { describe, expect, it, vi } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { OrganizationId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import {
  ALERT_REPEAT_INTERVAL_MS,
  CLOCK_SKEW_THRESHOLD_MS,
  CheckOperationalSignals,
  DENIALS_SPIKE_THRESHOLD,
  LOGIN_FAILURES_SPIKE_THRESHOLD,
  SPIKE_WINDOW_MS,
} from './check-operational-signals.js';
import type { OperationalSignalCode } from './ports/operational-signal-ports.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ORG_A = asOrganizationId('0198aaaa-0000-7000-8000-00000000000a');
const ORG_B = asOrganizationId('0198aaaa-0000-7000-8000-00000000000b');

interface OrgSignals {
  logins?: number;
  denials?: number;
  overdue?: number;
}

function build(
  options: {
    organizations?: readonly OrganizationId[];
    signals?: Partial<Record<string, OrgSignals>>;
    skewMs?: number;
    alreadyAlerted?: readonly OperationalSignalCode[];
    failingOrganization?: OrganizationId;
  } = {},
) {
  const organizations = options.organizations ?? [ORG_A];
  let current: OrganizationId = ORG_A;
  const alerts: { organizationId: OrganizationId; code: OperationalSignalCode }[] = [];
  const historyQueries: { code: OperationalSignalCode; since: Date }[] = [];
  const sinceByCall: { logins: Date[]; denials: Date[] } = { logins: [], denials: [] };
  const signalsOf = (): OrgSignals => options.signals?.[current] ?? {};
  const scope = {
    runAs: <T>(context: ScopeContext, fn: () => Promise<T>) => {
      current = context.organizationId;
      if (options.failingOrganization === context.organizationId) {
        return Promise.reject(new Error('db down'));
      }
      return fn();
    },
  } as unknown as TenantScope;
  const useCase = new CheckOperationalSignals({
    organizations: { listIds: () => Promise.resolve(organizations) },
    reader: {
      countFailedLoginsSince: (since) => {
        sinceByCall.logins.push(since);
        return Promise.resolve(signalsOf().logins ?? 0);
      },
      countDenialsSince: (since) => {
        sinceByCall.denials.push(since);
        return Promise.resolve(signalsOf().denials ?? 0);
      },
      countOverdueRotationTasks: () => Promise.resolve(signalsOf().overdue ?? 0),
    },
    clockProbe: {
      databaseNow: () => Promise.resolve(new Date(NOW.getTime() + (options.skewMs ?? 0))),
    },
    history: {
      hasAlertSince: (code, since) => {
        historyQueries.push({ code, since });
        return Promise.resolve(options.alreadyAlerted?.includes(code) === true);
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
  return { useCase, alerts, historyQueries, sinceByCall };
}

describe('CheckOperationalSignals: umbrales', () => {
  it('con todo en calma no alerta de nada', async () => {
    const { useCase, alerts } = build();

    const summary = await useCase.execute();

    expect(alerts).toEqual([]);
    expect(summary.activeSignals).toEqual({});
  });

  it('el límite de ingresos fallidos es exacto: 20 no alerta y 21 sí', async () => {
    const atLimit = build({ signals: { [ORG_A]: { logins: LOGIN_FAILURES_SPIKE_THRESHOLD } } });
    const overLimit = build({
      signals: { [ORG_A]: { logins: LOGIN_FAILURES_SPIKE_THRESHOLD + 1 } },
    });

    await atLimit.useCase.execute();
    await overLimit.useCase.execute();

    expect(atLimit.alerts).toEqual([]);
    expect(overLimit.alerts).toEqual([{ organizationId: ORG_A, code: 'login_failures_spike' }]);
    expect(LOGIN_FAILURES_SPIKE_THRESHOLD).toBe(20);
  });

  it('el límite de negaciones es exacto: 30 no alerta y 31 sí', async () => {
    const atLimit = build({ signals: { [ORG_A]: { denials: DENIALS_SPIKE_THRESHOLD } } });
    const overLimit = build({ signals: { [ORG_A]: { denials: DENIALS_SPIKE_THRESHOLD + 1 } } });

    await atLimit.useCase.execute();
    await overLimit.useCase.execute();

    expect(atLimit.alerts).toEqual([]);
    expect(overLimit.alerts).toEqual([{ organizationId: ORG_A, code: 'denials_spike' }]);
    expect(DENIALS_SPIKE_THRESHOLD).toBe(30);
  });

  it('el desfase del reloj es exacto: 2 segundos no alerta y más sí, en los dos sentidos', async () => {
    const atLimit = build({ skewMs: CLOCK_SKEW_THRESHOLD_MS });
    const over = build({ skewMs: CLOCK_SKEW_THRESHOLD_MS + 1 });
    const behind = build({ skewMs: -(CLOCK_SKEW_THRESHOLD_MS + 1) });

    await atLimit.useCase.execute();
    const summary = await over.useCase.execute();
    await behind.useCase.execute();

    expect(CLOCK_SKEW_THRESHOLD_MS).toBe(2000);
    expect(atLimit.alerts).toEqual([]);
    expect(over.alerts).toEqual([{ organizationId: ORG_A, code: 'clock_skew' }]);
    expect(behind.alerts).toEqual([{ organizationId: ORG_A, code: 'clock_skew' }]);
    expect(summary.clockSkewMs).toBe(CLOCK_SKEW_THRESHOLD_MS + 1);
  });

  it('cualquier tarea de rotación vencida alerta', async () => {
    const none = build({ signals: { [ORG_A]: { overdue: 0 } } });
    const one = build({ signals: { [ORG_A]: { overdue: 1 } } });

    await none.useCase.execute();
    await one.useCase.execute();

    expect(none.alerts).toEqual([]);
    expect(one.alerts).toEqual([{ organizationId: ORG_A, code: 'rotations_overdue' }]);
  });

  it('cuenta los ingresos fallidos y las negaciones de los últimos 5 minutos', async () => {
    const { useCase, sinceByCall } = build();

    await useCase.execute();

    const expected = new Date(NOW.getTime() - SPIKE_WINDOW_MS);
    expect(sinceByCall.logins).toEqual([expected]);
    expect(sinceByCall.denials).toEqual([expected]);
    expect(SPIKE_WINDOW_MS).toBe(5 * 60 * 1000);
  });

  it('varias señales a la vez generan una alerta por cada una', async () => {
    const { useCase, alerts } = build({
      signals: { [ORG_A]: { logins: 99, denials: 99, overdue: 3 } },
      skewMs: 5000,
    });

    await useCase.execute();

    expect(alerts.map((alert) => alert.code).sort()).toEqual([
      'clock_skew',
      'denials_spike',
      'login_failures_spike',
      'rotations_overdue',
    ]);
  });
});

describe('CheckOperationalSignals: no repite el aviso', () => {
  it('si ya hay una alerta reciente de esa señal no encola otra, pero la señal sigue contando como activa', async () => {
    const { useCase, alerts } = build({
      signals: { [ORG_A]: { logins: 50 } },
      alreadyAlerted: ['login_failures_spike'],
    });

    const summary = await useCase.execute();

    expect(alerts).toEqual([]);
    expect(summary.alertsEnqueued).toBe(0);
    expect(summary.activeSignals).toEqual({ login_failures_spike: 1 });
  });

  it('pregunta el historial con el intervalo propio de cada señal', async () => {
    const { useCase, historyQueries } = build({
      signals: { [ORG_A]: { logins: 99, denials: 99, overdue: 1 } },
      skewMs: 9000,
    });

    await useCase.execute();

    for (const query of historyQueries) {
      expect(query.since).toEqual(new Date(NOW.getTime() - ALERT_REPEAT_INTERVAL_MS[query.code]));
    }
    expect(ALERT_REPEAT_INTERVAL_MS.login_failures_spike).toBe(60 * 60 * 1000);
    expect(ALERT_REPEAT_INTERVAL_MS.rotations_overdue).toBe(24 * 60 * 60 * 1000);
  });

  it('el aviso de una señal no tapa el de otra', async () => {
    const { useCase, alerts } = build({
      signals: { [ORG_A]: { logins: 50, overdue: 2 } },
      alreadyAlerted: ['login_failures_spike'],
    });

    await useCase.execute();

    expect(alerts).toEqual([{ organizationId: ORG_A, code: 'rotations_overdue' }]);
  });
});

describe('CheckOperationalSignals: organizaciones', () => {
  // SENSIBLE (revisión humana): lo que pasa en una organización no dispara la alerta de otra.
  it('cada organización se mide con sus propios números y alerta solo a la suya', async () => {
    const { useCase, alerts } = build({
      organizations: [ORG_A, ORG_B],
      signals: { [ORG_A]: { logins: 99 }, [ORG_B]: { denials: 5 } },
    });

    await useCase.execute();

    expect(alerts).toEqual([{ organizationId: ORG_A, code: 'login_failures_spike' }]);
  });

  it('el desfase del reloj es de la plataforma: alerta a cada organización', async () => {
    const { useCase, alerts } = build({ organizations: [ORG_A, ORG_B], skewMs: 4000 });

    await useCase.execute();

    expect(alerts).toEqual([
      { organizationId: ORG_A, code: 'clock_skew' },
      { organizationId: ORG_B, code: 'clock_skew' },
    ]);
  });

  it('una organización que falla no impide revisar las demás y se informa sin su mensaje', async () => {
    const { useCase, alerts } = build({
      organizations: [ORG_A, ORG_B],
      signals: { [ORG_B]: { logins: 99 } },
      failingOrganization: ORG_A,
    });

    const summary = await useCase.execute();

    expect(alerts).toEqual([{ organizationId: ORG_B, code: 'login_failures_spike' }]);
    expect(summary.failedOrganizations).toHaveLength(1);
    expect(summary.failedOrganizations[0]?.organizationId).toBe(ORG_A);
    expect(summary.failedOrganizations[0]?.reason).not.toContain('db down');
  });

  it('con una lista de organizaciones vacía no hace nada', async () => {
    const reader = vi.fn();
    const { useCase, alerts } = build({ organizations: [] });

    const summary = await useCase.execute();

    expect(reader).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
    expect(summary.organizations).toBe(0);
  });
});
