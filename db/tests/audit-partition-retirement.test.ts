import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Client } from 'pg';
import { connect, createMigratedDatabase, createOrganization, inOrg, sqlState } from './helpers.js';
import type { TestDb } from './helpers.js';

// SENSIBLE (revisión humana): la 0048 construye el retiro de particiones de la bitácora de auditoría (ruta
// protegida, ADR 0024, COD-9). Estas pruebas protegen lo que impide que se pierdan eventos: ninguna partición sale sin
// una exportación verificada y sin un ancla que la cubra, nunca la que tiene el último evento de una organización,
// nunca fuera de orden ni antes de 6 meses, y la cadena sigue verificable después de retirarla.
const LEGACY = 'audit_events_legacy';
const OBJECT_KEY = 'audit-archive/legacy.jsonl';
const FORMAT_VERSION = 'audit-event-hash/v1';
const ACTOR = 'test:archiver';
const INVALID_PARAMETER = '22023';
const NOT_IN_PREREQUISITE_STATE = '55000';
const INSUFFICIENT_PRIVILEGE = '42501';
const NO_FAILURE = 'none';
const DAY_MS = 24 * 60 * 60 * 1000;
// Con un reloj 8 meses adelantado la partición legada (que cierra a fin del mes en curso) ya cumple los 6 meses.
const FAR_FUTURE = new Date(Date.now() + 240 * DAY_MS).toISOString();
const SEQ_SHORT = 'seq';

interface Scenario {
  db: TestDb;
  admin: Client;
  app: Client;
  orgIds: string[];
  /** Primera partición mensual: ahí caen los eventos «más nuevos». */
  next: string;
  nextMidMonth: string;
}

const errorOf = async (
  client: Client,
  sql: string,
  params: unknown[] = [],
): Promise<{ code: string; message: string }> => {
  try {
    await client.query(sql, params);
    return { code: NO_FAILURE, message: '' };
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    return { code: failure.code ?? 'unknown', message: failure.message ?? '' };
  }
};

async function appendInLegacy(app: Client, orgId: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await inOrg(app, orgId, () =>
      app.query(
        "insert into audit_events (organization_id, action, outcome) values ($1, 'test.event', 'success')",
        [orgId],
      ),
    );
  }
}

/** Escribe eventos encadenados en la primera partición mensual con el encadenado apagado (así se elige la fecha). */
async function appendInNext(
  s: Pick<Scenario, 'admin' | 'next' | 'nextMidMonth'>,
  orgId: string,
  count: number,
) {
  await s.admin.query(`alter table ${s.next} disable trigger audit_events_chain`);
  try {
    for (let index = 0; index < count; index += 1) {
      await s.admin.query(
        `with last_event as (
           select e.hash, e.seq from audit_events e where e.organization_id = $1 order by e.seq desc limit 1
         ), new_event as (
           select uuid_generate_v7() as id, ($2::timestamptz + make_interval(secs => $3::int)) as at
         )
         insert into audit_events (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
         select n.id, $1, l.seq + 1, 'test.newer', 'success', l.hash,
                audit_event_hash(l.hash, $1, l.seq + 1, n.id, n.at, null, 'test.newer', null, null,
                                 'success', null, null, null, '{}'::jsonb),
                n.at
           from last_event l cross join new_event n`,
        [orgId, s.nextMidMonth, index],
      );
    }
  } finally {
    await s.admin.query(`alter table ${s.next} enable trigger audit_events_chain`);
  }
}

const anchor = (app: Client, orgId: string) =>
  inOrg(app, orgId, () =>
    app.query('insert into audit_anchors (organization_id) values ($1)', [orgId]),
  );

async function scenario(options: {
  orgs?: number;
  inLegacy: number;
  inNext: number;
  anchored?: boolean;
}): Promise<Scenario> {
  const db = await createMigratedDatabase(inject('adminUrl'));
  const admin = await connect(db.adminUrl);
  const app = await connect(db.appUrl);
  const names = (
    await admin.query<{ relname: string }>(
      `select c.relname from pg_inherits i join pg_class c on c.oid = i.inhrelid
        where i.inhparent = 'public.audit_events'::regclass and c.relname like 'audit_events_p%' order by c.relname`,
    )
  ).rows;
  const next = names[0]?.relname ?? '';
  const month = next.slice('audit_events_p'.length);
  const nextMidMonth = `${month.slice(0, 4)}-${month.slice(4, 6)}-15T12:00:00Z`;
  const orgIds: string[] = [];
  for (let index = 0; index < (options.orgs ?? 1); index += 1) {
    const orgId = await createOrganization(db.adminUrl, `retire-${String(index)}`);
    orgIds.push(orgId);
    await appendInLegacy(app, orgId, options.inLegacy);
    const state = { admin, next, nextMidMonth };
    if (options.inNext > 0) await appendInNext(state, orgId, options.inNext);
    if (options.anchored !== false) await anchor(app, orgId);
  }
  return { db, admin, app, orgIds, next, nextMidMonth };
}

const close = async (s: Scenario) => {
  await s.admin.end();
  await s.app.end();
};

const summaryOf = async (admin: Client, partition: string): Promise<unknown> =>
  (
    await admin.query<{ summary: unknown }>('select audit_partition_summary($1) as summary', [
      partition,
    ])
  ).rows[0]?.summary;

const rowCountOf = (summary: unknown): number =>
  (summary as { rowCount: number }[]).reduce((total, item) => total + item.rowCount, 0);

async function recordExport(
  s: Scenario,
  overrides: { organizations?: unknown; rows?: number; at?: string } = {},
) {
  const summary = await summaryOf(s.admin, LEGACY);
  return errorOf(
    s.admin,
    `select audit_record_partition_export_as_of($1, $2, decode(repeat('ab', 32), 'hex'), $3, $4::jsonb, $5, $6, $7::timestamptz)`,
    [
      LEGACY,
      OBJECT_KEY,
      overrides.rows ?? rowCountOf(summary),
      JSON.stringify(overrides.organizations ?? summary),
      FORMAT_VERSION,
      ACTOR,
      overrides.at ?? FAR_FUTURE,
    ],
  );
}

const detach = (s: Scenario, at = FAR_FUTURE, partition = LEGACY) =>
  errorOf(s.admin, 'select audit_detach_partition_as_of($1, $2::timestamptz, $3)', [
    partition,
    at,
    ACTOR,
  ]);

const drop = (s: Scenario, at: string, partition = LEGACY) =>
  errorOf(s.admin, 'select audit_drop_detached_partition_as_of($1, $2::timestamptz, $3)', [
    partition,
    at,
    ACTOR,
  ]);

const isAttached = async (admin: Client, name: string): Promise<boolean> =>
  (
    await admin.query<{ attached: boolean }>(
      `select exists (select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
                       where i.inhparent = 'public.audit_events'::regclass and c.relname = $1) as attached`,
      [name],
    )
  ).rows[0]?.attached ?? false;

const lifecycleOf = async (admin: Client): Promise<string[]> =>
  (
    await admin.query<{ event: string }>(
      'select event from audit_partition_lifecycle order by occurred_at, event',
    )
  ).rows.map((row) => row.event);

// Una sola base para las pruebas que solo comprueban rechazos: no cambian ningún estado, y crear una base por prueba
// cargaría la máquina para nada.
let sharedScenario: Scenario | undefined;
const shared = (): Scenario => {
  if (sharedScenario === undefined) throw new Error('shared scenario not ready');
  return sharedScenario;
};
beforeAll(async () => {
  sharedScenario = await scenario({ inLegacy: 3, inNext: 1 });
});
afterAll(async () => {
  if (sharedScenario !== undefined) await close(sharedScenario);
});

describe('retiro de particiones: el flujo completo, paso a paso', () => {
  it('exporta, separa y elimina la partición más antigua dejando la cadena verificable y escribible', async () => {
    const s = await scenario({ orgs: 2, inLegacy: 3, inNext: 2 });
    try {
      const [orgA, orgB] = s.orgIds as [string, string];
      const lastLegacy = async (orgId: string) =>
        (
          await s.admin.query<{ seq: string; hash: string }>(
            `select seq::text as seq, encode(hash, 'hex') as hash from ${LEGACY}
              where organization_id = $1 order by seq desc limit 1`,
            [orgId],
          )
        ).rows[0];
      const expectedA = await lastLegacy(orgA);

      expect((await recordExport(s)).code).toBe(NO_FAILURE);
      expect((await detach(s)).code).toBe(NO_FAILURE);

      expect(await isAttached(s.admin, LEGACY)).toBe(false);
      const checkpoints = await s.admin.query<{
        organization_id: string;
        seq: string;
        hash: string;
        partition: string;
      }>(
        `select organization_id::text, seq::text, encode(hash, 'hex') as hash, retired_partition as partition
           from audit_chain_checkpoints order by organization_id`,
      );
      expect(checkpoints.rows).toHaveLength(2);
      expect(checkpoints.rows.find((row) => row.organization_id === orgA)).toMatchObject({
        seq: expectedA?.seq,
        hash: expectedA?.hash,
        partition: LEGACY,
      });

      // Lo que queda en línea sigue verificándose, ahora desde el punto de control.
      for (const orgId of [orgA, orgB]) {
        const verification = await inOrg(s.app, orgId, () =>
          s.app.query<{ broken: string | null }>('select audit_verify_chain()::text as broken'),
        );
        expect(verification.rows[0]?.broken).toBeNull();
      }

      // Nota: aquí no se inserta un evento nuevo. La partición legada de la prueba cubre el mes en curso y, ya separada,
      // no queda partición para escribir con la hora real; en producción la separación llega meses después y el mes en
      // curso tiene la suya. El arranque desde el punto de control se prueba aparte, más abajo.
      // Eliminar exige la espera de 30 días tras separarla.
      const tenDaysLater = new Date(Date.now() + 10 * DAY_MS).toISOString();
      const waiting = await drop(s, tenDaysLater);
      expect(waiting.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(waiting.message).toContain('waiting period');
      const afterWaiting = new Date(Date.now() + 31 * DAY_MS).toISOString();
      expect((await drop(s, afterWaiting)).code).toBe(NO_FAILURE);
      expect(await lifecycleOf(s.admin)).toEqual(['exported', 'detached', 'dropped']);
      const table = await s.admin.query<{ exists: boolean }>(
        `select to_regclass('public.${LEGACY}') is not null as exists`,
      );
      expect(table.rows[0]?.exists).toBe(false);
    } finally {
      await close(s);
    }
  });

  it('separar se deshace con attach y se puede volver a separar: los puntos de control no se duplican y la espera cuenta desde la última', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      const bound = (
        await s.admin.query<{ bound: string }>(
          `select pg_get_expr(c.relpartbound, c.oid) as bound from pg_class c where c.relname = $1`,
          [LEGACY],
        )
      ).rows[0]?.bound;
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);

      await s.admin.query(`alter table audit_events attach partition ${LEGACY} ${bound ?? ''}`);

      expect(await isAttached(s.admin, LEGACY)).toBe(true);
      const verification = await inOrg(s.app, orgId, () =>
        s.app.query<{ broken: string | null }>('select audit_verify_chain()::text as broken'),
      );
      expect(verification.rows[0]?.broken).toBeNull();

      // Volver a separar no choca con el punto de control ni con la fila de la separación anterior.
      await s.admin.query('select pg_sleep(2)');
      expect((await detach(s)).code).toBe(NO_FAILURE);
      expect(await lifecycleOf(s.admin)).toEqual(['exported', 'detached', 'detached']);
      const checkpoints = await s.admin.query<{ total: string }>(
        'select count(*)::text as total from audit_chain_checkpoints',
      );
      expect(checkpoints.rows[0]?.total).toBe('1');
      // La espera de 30 días cuenta desde la ÚLTIMA separación, no desde la primera.
      const lastDetach = (
        await s.admin.query<{ at: string }>(
          `select to_char(max(occurred_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
             from audit_partition_lifecycle where event = 'detached'`,
        )
      ).rows[0]?.at;
      const justBefore = new Date(new Date(lastDetach ?? '').getTime() + 30 * DAY_MS - 1000);
      expect((await drop(s, justBefore.toISOString())).message).toContain('waiting period');
    } finally {
      await close(s);
    }
  });

  it('un punto de control previo que contradice el contenido impide separar', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      await recordExport(s);
      await s.admin.query(
        `insert into audit_chain_checkpoints (organization_id, seq, hash, retired_partition)
         values ($1, 3, decode(repeat('ee', 32), 'hex'), $2)`,
        [orgId, LEGACY],
      );

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('contradicts');
      expect(await isAttached(s.admin, LEGACY)).toBe(true);
    } finally {
      await close(s);
    }
  });
});

describe('retiro de particiones: las guardas de la separación', () => {
  it('rechaza nombres que no son de una partición de auditoría y particiones que no existen', async () => {
    const s = shared();
    for (const name of [
      'audit_events',
      'users',
      'audit_events_p2020',
      'audit_events_legacy; drop table users',
    ]) {
      expect((await detach(s, FAR_FUTURE, name)).code).toBe(INVALID_PARAMETER);
      expect((await drop(s, FAR_FUTURE, name)).code).toBe(INVALID_PARAMETER);
    }
    expect((await detach(s, FAR_FUTURE, 'audit_events_p199901')).code).toBe(
      NOT_IN_PREREQUISITE_STATE,
    );
  });

  it('sin una exportación registrada no se separa nada, aunque todo lo demás se cumpla', async () => {
    const s = shared();
    const failure = await detach(s);

    expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
    expect(failure.message).toContain('no verified export');
    expect(await isAttached(s.admin, LEGACY)).toBe(true);
  });

  it('solo se separa la más antigua: una partición posterior espera a las anteriores', async () => {
    const s = shared();
    const failure = await detach(s, FAR_FUTURE, s.next);

    expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
    expect(failure.message).toContain('oldest');
  });

  it('no separa dentro de los 6 meses en línea: con el reloj real la partición legada todavía cuenta', async () => {
    // El margen se comprueba antes que la exportación: no hace falta registrar ninguna.
    const s = shared();

    const failure = await detach(s, new Date().toISOString());
    const wrapper = await errorOf(s.admin, 'select audit_detach_partition($1, $2)', [
      LEGACY,
      ACTOR,
    ]);

    expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
    expect(failure.message).toContain('online window');
    // El envoltorio que se concederá a quien archive pasa siempre `now()`: no admite un reloj ajeno.
    expect(wrapper.code).toBe(NOT_IN_PREREQUISITE_STATE);
    expect(wrapper.message).toContain('online window');
  });

  it('el margen es de 6 meses completos: un reloj a 5 meses no basta y a 8 sí', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      await recordExport(s);
      const fiveMonths = new Date(Date.now() + 150 * DAY_MS).toISOString();

      expect((await detach(s, fiveMonths)).code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect((await detach(s, FAR_FUTURE)).code).toBe(NO_FAILURE);
    } finally {
      await close(s);
    }
  });

  it('el margen de 6 meses se cuenta en UTC y exacto al segundo, sin importar la zona de la sesión', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      await recordExport(s);
      await s.admin.query("set time zone 'America/Mexico_City'");
      const boundary = (
        await s.admin.query<{ at: string; before: string }>(
          `select to_char((b at time zone 'UTC') + interval '6 months', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
                  to_char((b at time zone 'UTC') + interval '6 months' - interval '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as before
             from (select audit_partition_bound_end('${LEGACY}') as b) t`,
        )
      ).rows[0];

      expect((await detach(s, boundary?.before)).message).toContain('online window');
      expect((await detach(s, boundary?.at)).code).toBe(NO_FAILURE);
    } finally {
      await close(s);
    }
  });

  it('un reloj nulo no se salta las guardas de tiempo', async () => {
    const s = shared();

    for (const statement of [
      'select audit_detach_partition_as_of($1, null, $2)',
      'select audit_drop_detached_partition_as_of($1, null, $2)',
      `select audit_record_partition_export_as_of($1, 'k', decode(repeat('ab', 32), 'hex'), 1, '[]'::jsonb, 'v', $2, null)`,
    ]) {
      expect((await errorOf(s.admin, statement, [LEGACY, ACTOR])).code).toBe(INVALID_PARAMETER);
    }
  });

  it('el resumen de la partición reproduce el primer y el último eslabón reales de cada organización', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 1 });
    try {
      const [orgId] = s.orgIds as [string];
      const events = await s.admin.query<{ seq: string; hash: string }>(
        `select seq::text as seq, encode(hash, 'hex') as hash from ${LEGACY}
          where organization_id = $1 order by seq`,
        [orgId],
      );

      expect(await summaryOf(s.admin, LEGACY)).toEqual([
        {
          organizationId: orgId,
          rowCount: 3,
          firstSeq: 1,
          firstPrevHash: '00'.repeat(32),
          lastSeq: 3,
          lastHash: events.rows[2]?.hash,
        },
      ]);
    } finally {
      await close(s);
    }
  });

  it('el resumen solo acepta nombres de partición de auditoría', async () => {
    const s = shared();

    for (const name of ['audit_events', 'users', 'audit_events_p1; drop table users']) {
      expect((await errorOf(s.admin, 'select audit_partition_summary($1)', [name])).code).toBe(
        INVALID_PARAMETER,
      );
    }
  });

  it('no separa una partición que no empalma con la cadena: faltan filas dentro de ella', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      // Una fila con el seq 5 en la legada (con el encadenado apagado): quedan 4 filas para los seq 1 a 3 y 5.
      await s.admin.query(`alter table ${LEGACY} disable trigger audit_events_chain`);
      await s.admin.query(
        `insert into audit_events (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
         values (uuid_generate_v7(), $1, 5, 'gap', 'success', decode(repeat('00', 32), 'hex'),
                 decode(repeat('11', 32), 'hex'), now() - interval '1 day')`,
        [orgId],
      );
      expect((await recordExport(s)).code).toBe(NO_FAILURE);

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('does not continue');
      expect(await isAttached(s.admin, LEGACY)).toBe(true);
    } finally {
      await close(s);
    }
  });

  it('no separa una partición cuyo primer eslabón no empalma con el génesis ni con el punto de control', async () => {
    const s = await scenario({ orgs: 0, inLegacy: 0, inNext: 0 });
    try {
      const orgId = await createOrganization(s.db.adminUrl, 'retire-prev-hash');
      await s.admin.query(`alter table ${LEGACY} disable trigger audit_events_chain`);
      await s.admin.query(`alter table ${s.next} disable trigger audit_events_chain`);
      // El seq 1 declara un `prev_hash` que no es el génesis; el seq 2 (partición siguiente) mantiene la organización viva.
      for (const [seq, partitionAt, prev] of [
        [1, new Date(Date.now() - DAY_MS).toISOString(), 'ff'],
        [2, s.nextMidMonth, '11'],
      ] as const) {
        await s.admin.query(
          `insert into audit_events (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
           values (uuid_generate_v7(), $1, $2, 'forged', 'success', decode(repeat($4, 32), 'hex'),
                   decode(repeat('22', 32), 'hex'), $3::timestamptz)`,
          [orgId, seq, partitionAt, prev],
        );
      }
      await anchor(s.app, orgId);
      expect((await recordExport(s)).code).toBe(NO_FAILURE);

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('does not continue');
    } finally {
      await close(s);
    }
  });

  it('separar no deja el lock_timeout de la transacción cambiado para quien la llama', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      await recordExport(s);
      await s.admin.query('begin');
      await s.admin.query("set local lock_timeout = '7s'");
      await s.admin.query('select audit_detach_partition_as_of($1, $2::timestamptz, $3)', [
        LEGACY,
        FAR_FUTURE,
        ACTOR,
      ]);
      const after = await s.admin.query<{ lock_timeout: string }>('show lock_timeout');
      await s.admin.query('rollback');

      expect(after.rows[0]?.lock_timeout).toBe('7s');
    } finally {
      await close(s);
    }
  });

  it('no separa la partición que tiene el último evento de una organización', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 0 });
    try {
      expect((await recordExport(s)).code).toBe(NO_FAILURE);

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('newest event');
      expect(await isAttached(s.admin, LEGACY)).toBe(true);
      expect(await s.admin.query('select 1 from audit_chain_checkpoints')).toMatchObject({
        rowCount: 0,
      });
    } finally {
      await close(s);
    }
  });

  it('basta que UNA organización tenga su último evento ahí para no separar nada', async () => {
    const s = await scenario({ orgs: 2, inLegacy: 2, inNext: 0 });
    try {
      const [, orgB] = s.orgIds as [string, string];
      await appendInNext(s, s.orgIds[0] ?? '', 1);
      await anchor(s.app, orgB);
      expect((await recordExport(s)).code).toBe(NO_FAILURE);

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('newest event');
    } finally {
      await close(s);
    }
  });

  it('no separa si el contenido cambió después de exportar', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      expect((await recordExport(s)).code).toBe(NO_FAILURE);
      // Se cuela una fila nueva en la partición ya exportada (con el encadenado apagado, como lo haría un dueño).
      await s.admin.query(`alter table ${LEGACY} disable trigger audit_events_chain`);
      await s.admin.query(
        `insert into audit_events (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
         values (uuid_generate_v7(), $1, 99, 'sneaked', 'success', decode(repeat('00', 32), 'hex'),
                 decode(repeat('11', 32), 'hex'), now() - interval '1 day')`,
        [orgId],
      );

      const failure = await detach(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('content changed');
      expect(await isAttached(s.admin, LEGACY)).toBe(true);
    } finally {
      await close(s);
    }
  });
});

describe('retiro de particiones: registrar la exportación', () => {
  it('no acepta un resumen que no coincide con el contenido real, ni un total equivocado', async () => {
    const s = shared();
    const summary = (await summaryOf(s.admin, LEGACY)) as Record<string, unknown>[];
    const tampered = summary.map((item) => ({ ...item, lastHash: 'ff'.repeat(32) }));
    const fewer = summary.map((item) => ({ ...item, rowCount: 1 }));

    expect((await recordExport(s, { organizations: tampered })).code).toBe(INVALID_PARAMETER);
    expect((await recordExport(s, { organizations: fewer })).code).toBe(INVALID_PARAMETER);
    expect((await recordExport(s, { organizations: [] })).code).toBe(INVALID_PARAMETER);
    expect((await recordExport(s, { rows: rowCountOf(summary) + 1 })).code).toBe(INVALID_PARAMETER);
    expect(await lifecycleOf(s.admin)).toEqual([]);
  });

  it('no registra la exportación de una partición que todavía puede recibir eventos', async () => {
    const s = shared();
    const failure = await recordExport(s, { at: new Date().toISOString() });
    const wrapper = await errorOf(
      s.admin,
      `select audit_record_partition_export($1, $2, decode(repeat('ab', 32), 'hex'), 1, '[]'::jsonb, $3, $4)`,
      [LEGACY, OBJECT_KEY, FORMAT_VERSION, ACTOR],
    );

    expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
    expect(failure.message).toContain('still open');
    expect(wrapper.code).toBe(NOT_IN_PREREQUISITE_STATE);
  });

  it('exige que un ancla ya cubra el último evento de cada organización', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 1, anchored: false });
    try {
      const failure = await recordExport(s);

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('anchor');
      expect(await lifecycleOf(s.admin)).toEqual([]);
    } finally {
      await close(s);
    }
  });

  it('valida la huella, la clave, la versión del formato y el actor', async () => {
    const s = shared();
    const summary = JSON.stringify(await summaryOf(s.admin, LEGACY));
    const rows = rowCountOf(await summaryOf(s.admin, LEGACY));
    const call = (sha: string, key: string, version: string, actor: string) =>
      errorOf(
        s.admin,
        `select audit_record_partition_export_as_of($1, $2, ${sha}, $3, $4::jsonb, $5, $6, $7::timestamptz)`,
        [LEGACY, key, rows, summary, version, actor, FAR_FUTURE],
      );

    expect((await call("decode('abcd', 'hex')", OBJECT_KEY, FORMAT_VERSION, ACTOR)).code).toBe(
      INVALID_PARAMETER,
    );
    expect((await call("decode(repeat('ab', 32), 'hex')", '', FORMAT_VERSION, ACTOR)).code).toBe(
      INVALID_PARAMETER,
    );
    expect((await call("decode(repeat('ab', 32), 'hex')", OBJECT_KEY, '', ACTOR)).code).toBe(
      INVALID_PARAMETER,
    );
    expect(
      (await call("decode(repeat('ab', 32), 'hex')", OBJECT_KEY, FORMAT_VERSION, '')).code,
    ).toBe(INVALID_PARAMETER);
  });

  it('una partición se exporta una sola vez', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      expect((await recordExport(s)).code).toBe(NO_FAILURE);

      expect((await recordExport(s)).code).toBe('23505');
    } finally {
      await close(s);
    }
  });
});

describe('retiro de particiones: eliminar la partición separada', () => {
  it('no elimina una partición que sigue adjunta, que no se separó con la función o que ya no existe', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      expect((await drop(s, FAR_FUTURE)).message).toContain('still attached');
      expect((await drop(s, FAR_FUTURE, 'audit_events_p199901')).code).toBe(
        NOT_IN_PREREQUISITE_STATE,
      );

      // Una tabla separada a mano, sin pasar por la función, no se puede eliminar con ella.
      await s.admin.query(`alter table audit_events detach partition ${LEGACY}`);
      const failure = await drop(
        s,
        new Date(new Date(FAR_FUTURE).getTime() + 60 * DAY_MS).toISOString(),
      );

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('not detached by the retirement function');
    } finally {
      await close(s);
    }
  });

  it('la espera de 30 días es exacta y el envoltorio que se concederá usa la hora real', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);
      const detachedAt = (
        await s.admin.query<{ at: string }>(
          `select to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
             from audit_partition_lifecycle where event = 'detached'`,
        )
      ).rows[0]?.at;
      const thirtyDays = new Date(detachedAt ?? '').getTime() + 30 * DAY_MS;

      // Recién separada, el envoltorio (siempre `now()`) no deja eliminar.
      const wrapper = await errorOf(s.admin, 'select audit_drop_detached_partition($1, $2)', [
        LEGACY,
        ACTOR,
      ]);
      expect(wrapper.message).toContain('waiting period');
      expect((await drop(s, new Date(thirtyDays - 1000).toISOString())).message).toContain(
        'waiting period',
      );
      expect((await drop(s, new Date(thirtyDays + 1000).toISOString())).code).toBe(NO_FAILURE);
    } finally {
      await close(s);
    }
  });

  it('antes de eliminar vuelve a comprobar que el contenido sigue siendo el exportado', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);
      // Separada, la tabla ya no lleva los disparadores clonados del padre: la fila entra tal cual.
      await s.admin.query(
        `insert into ${LEGACY} (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
         values (uuid_generate_v7(), $1, 99, 'sneaked', 'success', decode(repeat('00', 32), 'hex'),
                 decode(repeat('11', 32), 'hex'), now() - interval '1 day')`,
        [orgId],
      );

      const failure = await drop(
        s,
        new Date(new Date(FAR_FUTURE).getTime() + 31 * DAY_MS).toISOString(),
      );

      expect(failure.code).toBe(NOT_IN_PREREQUISITE_STATE);
      expect(failure.message).toContain('differs from the verified export');
    } finally {
      await close(s);
    }
  });
});

describe('retiro de particiones: privilegios, aislamiento y solo agregar', () => {
  it('iam_app no ejecuta ninguna función de retiro ni toca la bitácora del ciclo de vida', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      const statements = [
        `select audit_detach_partition('${LEGACY}', 'app')`,
        `select audit_drop_detached_partition('${LEGACY}', 'app')`,
        `select audit_detach_partition_as_of('${LEGACY}', now(), 'app')`,
        `select audit_drop_detached_partition_as_of('${LEGACY}', now(), 'app')`,
        `select audit_partition_summary('${LEGACY}')`,
        `select audit_record_partition_export('${LEGACY}', 'k', decode(repeat('ab', 32), 'hex'), 1, '[]'::jsonb, 'v', 'app')`,
        'select * from audit_partition_lifecycle',
        `insert into audit_partition_lifecycle (partition_name, event, actor) values ('${LEGACY}', 'exported', 'app')`,
        `insert into audit_chain_checkpoints (organization_id, seq, hash, retired_partition)
         values ('${s.orgIds[0] ?? ''}', 1, decode(repeat('00', 32), 'hex'), '${LEGACY}')`,
      ];

      for (const statement of statements) {
        expect(await sqlState(s.app, statement, [], s.orgIds[0])).toBe(INSUFFICIENT_PRIVILEGE);
      }
    } finally {
      await close(s);
    }
  });

  it('cada organización ve solo sus puntos de control', async () => {
    const s = await scenario({ orgs: 2, inLegacy: 2, inNext: 1 });
    try {
      const [orgA, orgB] = s.orgIds as [string, string];
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);

      const seenByA = await inOrg(s.app, orgA, () =>
        s.app.query<{ organization_id: string }>(
          'select organization_id::text from audit_chain_checkpoints',
        ),
      );
      const seenByB = await inOrg(s.app, orgB, () =>
        s.app.query<{ organization_id: string }>(
          'select organization_id::text from audit_chain_checkpoints',
        ),
      );
      const withoutContext = await s.app.query('select 1 from audit_chain_checkpoints');

      expect(seenByA.rows.map((row) => row.organization_id)).toEqual([orgA]);
      expect(seenByB.rows.map((row) => row.organization_id)).toEqual([orgB]);
      expect(withoutContext.rowCount).toBe(0);
    } finally {
      await close(s);
    }
  });

  it('los puntos de control y el ciclo de vida son de solo agregar, también para el administrador', async () => {
    const s = await scenario({ inLegacy: 2, inNext: 1 });
    try {
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);

      for (const table of ['audit_chain_checkpoints', 'audit_partition_lifecycle']) {
        expect(
          await sqlState(
            s.admin,
            `update ${table} set ${table === 'audit_chain_checkpoints' ? SEQ_SHORT + ' = 1' : "actor = 'x'"}`,
          ),
        ).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await sqlState(s.admin, `delete from ${table}`)).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await sqlState(s.admin, `truncate ${table}`)).toBe(INSUFFICIENT_PRIVILEGE);
      }
    } finally {
      await close(s);
    }
  });
});

describe('retiro de particiones: la cadena arranca desde el punto de control', () => {
  it('un evento de una organización sin eventos en línea continúa desde su punto de control, no desde 1', async () => {
    const s = await scenario({ inLegacy: 0, inNext: 0, anchored: false });
    try {
      const orgId = await createOrganization(s.db.adminUrl, 'checkpoint-only');
      const hash = 'ab'.repeat(32);
      await s.admin.query(
        `insert into audit_chain_checkpoints (organization_id, seq, hash, retired_partition)
         values ($1, 10, decode($2, 'hex'), $3)`,
        [orgId, hash, LEGACY],
      );

      await inOrg(s.app, orgId, () =>
        s.app.query(
          "insert into audit_events (organization_id, action, outcome) values ($1, 'first.after', 'success')",
          [orgId],
        ),
      );

      const event = await s.admin.query<{ seq: string; prev_hash: string }>(
        `select seq::text, encode(prev_hash, 'hex') as prev_hash from audit_events where organization_id = $1`,
        [orgId],
      );
      expect(event.rows[0]).toEqual({ seq: '11', prev_hash: hash });
      const verification = await inOrg(s.app, orgId, () =>
        s.app.query<{ broken: string | null }>('select audit_verify_chain()::text as broken'),
      );
      expect(verification.rows[0]?.broken).toBeNull();
    } finally {
      await close(s);
    }
  });

  it('la verificación sigue delatando un eslabón roto después de retirar una partición', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);
      // Un evento con prev_hash equivocado en la partición que queda.
      await s.admin.query(`alter table ${s.next} disable trigger audit_events_chain`);
      await s.admin.query(
        `with last_event as (select e.seq from audit_events e where e.organization_id = $1 order by e.seq desc limit 1),
              new_event as (select uuid_generate_v7() as id)
         insert into audit_events (id, organization_id, seq, action, outcome, prev_hash, hash, created_at)
         select n.id, $1, l.seq + 1, 'forged', 'success', decode(repeat('ee', 32), 'hex'),
                audit_event_hash(decode(repeat('ee', 32), 'hex'), $1, l.seq + 1, n.id, $2::timestamptz, null, 'forged', null, null,
                                 'success', null, null, null, '{}'::jsonb),
                $2::timestamptz
           from last_event l cross join new_event n`,
        [orgId, s.nextMidMonth],
      );

      const verification = await inOrg(s.app, orgId, () =>
        s.app.query<{ broken: string | null }>('select audit_verify_chain()::text as broken'),
      );

      expect(verification.rows[0]?.broken).toBe('6');
    } finally {
      await close(s);
    }
  });

  it('un punto de control que no coincide con el primer evento en línea se reporta como cadena rota', async () => {
    const s = await scenario({ inLegacy: 3, inNext: 2 });
    try {
      const [orgId] = s.orgIds as [string];
      await recordExport(s);
      expect((await detach(s)).code).toBe(NO_FAILURE);
      // Se sustituye el punto de control por uno con otro hash (lo que haría quien falsificara el archivo).
      await s.admin.query(
        'alter table audit_chain_checkpoints disable trigger audit_chain_checkpoints_no_update_delete',
      );
      await s.admin.query(
        `update audit_chain_checkpoints set hash = decode(repeat('cc', 32), 'hex') where organization_id = $1`,
        [orgId],
      );

      const verification = await inOrg(s.app, orgId, () =>
        s.app.query<{ broken: string | null }>('select audit_verify_chain()::text as broken'),
      );

      expect(verification.rows[0]?.broken).toBe('4');
    } finally {
      await close(s);
    }
  });
});
