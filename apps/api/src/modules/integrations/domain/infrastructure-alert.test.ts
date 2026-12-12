import { describe, expect, it } from 'vitest';

import {
  InfrastructureAlertPayloadError,
  parseInfrastructureAlertPayload,
  serializeInfrastructureAlert,
} from './infrastructure-alert.js';

const OCCURRED_AT = new Date('2026-12-01T12:00:00.000Z');

describe('contenido de la alerta de infraestructura', () => {
  it('sin id de auditoría solo lleva código y hora', () => {
    const serialized = serializeInfrastructureAlert({
      code: 'clock_skew',
      occurredAt: OCCURRED_AT,
    });

    expect(serialized).toEqual({ code: 'clock_skew', occurredAt: OCCURRED_AT.toISOString() });
  });

  it('un evento crítico lleva además el id opaco del evento de auditoría y lo recupera al leerlo', () => {
    const serialized = serializeInfrastructureAlert({
      code: 'totp_exported',
      occurredAt: OCCURRED_AT,
      auditEventId: 'audit-1',
    });

    expect(serialized['auditEventId']).toBe('audit-1');
    expect(parseInfrastructureAlertPayload(serialized)).toEqual({
      code: 'totp_exported',
      occurredAt: OCCURRED_AT,
      auditEventId: 'audit-1',
    });
  });

  it('rechaza un id de auditoría que no es texto', () => {
    expect(() =>
      parseInfrastructureAlertPayload({
        code: 'totp_exported',
        occurredAt: OCCURRED_AT.toISOString(),
        auditEventId: 7,
      }),
    ).toThrow(InfrastructureAlertPayloadError);
  });
});
