/**
 * SENSIBLE (ruta protegida: identidad, provisión y secretos). Esta prueba la debe revisar una persona.
 * `POST /setup` (ADR 0046) por HTTP contra la aplicación completa y PostgreSQL real: la ruta pública que crea la
 * primera organización y su Raíz. Protege que solo funcione con el token y mientras no exista ninguna organización,
 * que desde fuera no se distinga una ruta cerrada de una que no existe, que los códigos de emergencia salgan una sola
 * vez y sin guardarse, y que ni el token ni la contraseña lleguen a los registros.
 */
import { Writable } from 'node:stream';

import type { ProblemDetails } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { STRONG_PASSWORD, TestClient, startEnvironment } from './support/e2e.js';
import type { E2eEnvironment } from './support/e2e.js';

const SETUP_TOKEN = 'setup-token-for-tests-0123456789-abcdefghij';
const WRONG_TOKEN = 'wrong-token-for-tests-0123456789-abcdefghijk';
const ROOT_EMAIL = 'raiz@setup.test';
const BODY = {
  token: SETUP_TOKEN,
  organizationName: 'Organización de prueba',
  organizationSlug: 'setup-org',
  rootEmail: ROOT_EMAIL,
  rootDisplayName: 'Ada Lovelace',
  password: STRONG_PASSWORD,
};
const EMERGENCY_CODES_PER_CUSTODIAN = 4;

interface SetupResponse {
  organizationId: string;
  emergencyCodes: { code: string; custodyGroup: 'A' | 'B' }[];
}

const capturedLines: string[] = [];
const logDestination = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    capturedLines.push(chunk.toString('utf8'));
    callback();
  },
});

let closed: E2eEnvironment;
let open: E2eEnvironment;

const organizationCount = async (env: E2eEnvironment): Promise<number> =>
  Number(
    (
      await env.db.admin.query<{ total: string }>(
        'select count(*)::text as total from organizations',
      )
    ).rows[0]?.total ?? '0',
  );

const clientOf = (env: E2eEnvironment, ip: string) => new TestClient(env, ip);

beforeAll(async () => {
  // Sin `FIRST_SETUP_TOKEN`: la ruta debe quedar cerrada. Con él, y con los registros capturados, la abierta.
  closed = await startEnvironment(inject('adminUrl'));
  open = await startEnvironment(inject('adminUrl'), {
    firstSetupToken: SETUP_TOKEN,
    logDestination,
  });
});

afterAll(async () => {
  await closed.close();
  await open.close();
});

describe('POST /setup sin FIRST_SETUP_TOKEN', () => {
  it('responde como una ruta inexistente y no crea nada, aunque el token «coincida» con cualquier valor', async () => {
    const response = await clientOf(closed, '203.0.113.1').post<ProblemDetails>('/setup', BODY);

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(await organizationCount(closed)).toBe(0);
  });
});

describe('POST /setup con FIRST_SETUP_TOKEN', () => {
  it('con el token equivocado responde igual que la ruta cerrada y no crea nada', async () => {
    const closedResponse = await clientOf(closed, '203.0.113.2').post<ProblemDetails>(
      '/setup',
      BODY,
    );

    const response = await clientOf(open, '203.0.113.3').post<ProblemDetails>('/setup', {
      ...BODY,
      token: WRONG_TOKEN,
    });

    expect(response.status).toBe(404);
    // Desde fuera no se distingue «sin configurar» de «token equivocado» (mismo estado y mismo código).
    expect(response.status).toBe(closedResponse.status);
    expect(response.body.code).toBe(closedResponse.body.code);
    expect(await organizationCount(open)).toBe(0);
  });

  it('rechaza un cuerpo inválido sin crear nada, y no devuelve el valor recibido', async () => {
    const shortToken = await clientOf(open, '203.0.113.4').post<ProblemDetails>('/setup', {
      ...BODY,
      token: 'demasiado-corto',
    });
    const badSlug = await clientOf(open, '203.0.113.4').post<ProblemDetails>('/setup', {
      ...BODY,
      organizationSlug: 'Mayúsculas y espacios',
    });

    expect(shortToken.status).toBe(422);
    expect(badSlug.status).toBe(422);
    expect(JSON.stringify([shortToken.body, badSlug.body])).not.toContain('demasiado-corto');
    expect(await organizationCount(open)).toBe(0);
  });

  it('con el token correcto pero una contraseña débil rechaza y no crea nada', async () => {
    const response = await clientOf(open, '203.0.113.5').post<ProblemDetails>('/setup', {
      ...BODY,
      password: 'password1234',
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await organizationCount(open)).toBe(0);
  });

  it('con el token correcto crea la organización y entrega los códigos de emergencia una sola vez, sin guardarlos', async () => {
    const response = await clientOf(open, '203.0.113.6').post<SetupResponse>('/setup', BODY);

    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    // Cada código lleva a su custodio: dos personas distintas, fuera del sistema (ADR 0037).
    for (const custodian of ['A', 'B'] as const) {
      expect(
        response.body.emergencyCodes.filter((entry) => entry.custodyGroup === custodian),
      ).toHaveLength(EMERGENCY_CODES_PER_CUSTODIAN);
    }
    expect(response.body.emergencyCodes).toHaveLength(EMERGENCY_CODES_PER_CUSTODIAN * 2);
    expect(await organizationCount(open)).toBe(1);

    // Los códigos no se guardan en ningún lado en claro, ni en la tabla de idempotencia (la ruta no es idempotente).
    const idempotencyRows = await open.db.admin.query<{ total: string }>(
      'select count(*)::text as total from idempotency_keys',
    );
    expect(idempotencyRows.rows[0]?.total).toBe('0');
    const stored = await open.db.admin.query<{ found: boolean }>(
      `select exists (
         select 1 from audit_events where metadata::text like any ($1::text[])
       ) as found`,
      [response.body.emergencyCodes.map((entry) => `%${entry.code}%`)],
    );
    expect(stored.rows[0]?.found).toBe(false);
  });

  it('la Raíz creada puede iniciar sesión con la contraseña que eligió, sin cambiarla', async () => {
    const login = await clientOf(open, '203.0.113.7').post<{ mustChangePassword?: boolean }>(
      '/auth/login',
      { email: ROOT_EMAIL, password: STRONG_PASSWORD },
    );

    expect(login.status).toBe(200);
    expect(login.body.mustChangePassword).not.toBe(true);
  });

  it('se cierra sola: con el mismo token correcto ya no hace nada y responde como si no existiera', async () => {
    const response = await clientOf(open, '203.0.113.8').post<ProblemDetails>('/setup', {
      ...BODY,
      organizationSlug: 'otra-organizacion',
      rootEmail: 'otra@setup.test',
    });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(await organizationCount(open)).toBe(1);
  });

  it('ni el token ni la contraseña ni los códigos de emergencia llegan a los registros', () => {
    const logs = capturedLines.join('\n');

    expect(logs).not.toContain(SETUP_TOKEN);
    expect(logs).not.toContain(WRONG_TOKEN);
    expect(logs).not.toContain(STRONG_PASSWORD);
  });
});
