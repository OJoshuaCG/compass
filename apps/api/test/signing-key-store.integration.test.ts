import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { PgSigningKeyStore } from '../src/modules/crypto/index.js';
import type { StoredSigningKey } from '../src/modules/crypto/index.js';
import { createTestDatabase, openOperatorPool } from './support/database.js';
import type { TestDatabase } from './support/database.js';

/**
 * Claves de firma del emisor OIDC con el rol de la aplicación (`iam_app`): ¿solo se alcanzan por las
 * funciones `auth.*`, el sobre cifrado viaja intacto y retirar una clave la saca del listado? (ADR 0052)
 */

let db: TestDatabase;
let store: PgSigningKeyStore;
/** Alta y retiro con actor propio: solo el rol de operaciones (migración 0055). */
let operatorPool: Pool;
let operatorStore: PgSigningKeyStore;

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  store = new PgSigningKeyStore(db.appPool);
  operatorPool = openOperatorPool(db);
  operatorStore = new PgSigningKeyStore(operatorPool);
  // Una clave de reserva que nunca se retira: la base se niega a retirar la última activa (migración 0049) y
  // varias pruebas de abajo retiran la clave que acaban de crear.
  await store.addInitial(keyWith(`kid-${crypto.randomUUID()}`, [0]));
});

afterAll(async () => {
  await operatorPool.end();
  await db.close();
});

const AUDIT_ACTOR = 'os:integration-test';

const keyWith = (kid: string, ciphertext: number[]): StoredSigningKey => ({
  kid,
  algorithm: 'ES256',
  publicJwk: { kty: 'EC', crv: 'P-256', kid, alg: 'ES256', use: 'sig' },
  privateJwkCiphertext: Uint8Array.from(ciphertext),
});

describe('PgSigningKeyStore', () => {
  it('guarda una clave, la lista con su sobre intacto y la retira', async () => {
    const kid = `kid-${crypto.randomUUID()}`;
    await operatorStore.add(keyWith(kid, [1, 2, 3, 250]), AUDIT_ACTOR);

    const listed = (await store.listActive()).find((key) => key.kid === kid);
    expect(listed?.algorithm).toBe('ES256');
    expect(listed?.publicJwk).toMatchObject({ kid, alg: 'ES256' });
    expect(Array.from(listed?.privateJwkCiphertext ?? [])).toEqual([1, 2, 3, 250]);

    expect(await operatorStore.retire(kid, AUDIT_ACTOR)).toBe(true);
    expect((await store.listActive()).some((key) => key.kid === kid)).toBe(false);
  });

  it('cada alta y cada retiro dejan una fila de auditoría de plataforma con el actor', async () => {
    const kid = `kid-${crypto.randomUUID()}`;
    await operatorStore.add(keyWith(kid, [7]), AUDIT_ACTOR);
    await operatorStore.retire(kid, AUDIT_ACTOR);

    const audit = await db.admin.query<{ event_type: string; actor: string }>(
      'select event_type, actor from platform_audit_events where subject = $1 order by occurred_at',
      [kid],
    );
    expect(audit.rows).toEqual([
      { event_type: 'oidc_signing_key.added', actor: AUDIT_ACTOR },
      { event_type: 'oidc_signing_key.retired', actor: AUDIT_ACTOR },
    ]);
  });

  it('retirar una clave inexistente o ya retirada devuelve false', async () => {
    const kid = `kid-${crypto.randomUUID()}`;
    expect(await operatorStore.retire(kid, AUDIT_ACTOR)).toBe(false);
    await operatorStore.add(keyWith(kid, [9]), AUDIT_ACTOR);
    expect(await operatorStore.retire(kid, AUDIT_ACTOR)).toBe(true);
    expect(await operatorStore.retire(kid, AUDIT_ACTOR)).toBe(false);
  });

  it('lista de la más antigua a la más nueva', async () => {
    const first = `kid-${crypto.randomUUID()}`;
    const second = `kid-${crypto.randomUUID()}`;
    await operatorStore.add(keyWith(first, [1]), AUDIT_ACTOR);
    await operatorStore.add(keyWith(second, [2]), AUDIT_ACTOR);
    const kids = (await store.listActive()).map((key) => key.kid);
    expect(kids.indexOf(first)).toBeLessThan(kids.indexOf(second));
  });

  // SENSIBLE (revisión humana): la API solo escribe la clave inicial y con actor fijo (migración 0055).
  it('la API no puede rotar ni retirar con actor propio; la clave inicial se niega si ya hay una activa', async () => {
    await expect(
      store.add(keyWith(`kid-${crypto.randomUUID()}`, [5]), 'os:forged'),
    ).rejects.toThrow(/permission denied/i);
    await expect(store.retire('any-kid', 'os:forged')).rejects.toThrow(/permission denied/i);
    await expect(
      store.recordRetireDenied('any-kid', 'last_active_key', 'os:forged'),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      store.addInitial(keyWith(`kid-${crypto.randomUUID()}`, [6])),
    ).rejects.toMatchObject({ code: '55000' });
  });

  it('la clave inicial queda auditada con el actor fijo de la API', async () => {
    const audit = await db.admin.query<{ actor: string }>(
      `select actor from platform_audit_events
        where event_type = 'oidc_signing_key.added' and actor = 'system:api-process'`,
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);
  });

  it('retirar la última clave y retirar una inexistente dejan una negación auditada', async () => {
    const unknownKid = `kid-${crypto.randomUUID()}`;
    await operatorStore.recordRetireDenied(unknownKid, 'not_active_or_unknown', AUDIT_ACTOR);
    const audit = await db.admin.query<{ details: { reason: string }; actor: string }>(
      `select details, actor from platform_audit_events
        where event_type = 'oidc_signing_key.retire_denied' and subject = $1`,
      [unknownKid],
    );
    expect(audit.rows).toEqual([
      { details: { reason: 'not_active_or_unknown' }, actor: AUDIT_ACTOR },
    ]);
  });

  it('la aplicación no alcanza la tabla directamente: solo por las funciones auth.*', async () => {
    await expect(db.appPool.query('select * from oidc_signing_keys')).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      db.appPool.query(`delete from oidc_signing_keys where status = 'active'`),
    ).rejects.toThrow(/permission denied/i);
  });

  // SENSIBLE (revisión humana): sin esta regla en la base, dos retiros simultáneos dejan al emisor OIDC sin clave.
  it('se niega a retirar la última clave activa con CRYPTO.LAST_SIGNING_KEY', async () => {
    const active = await store.listActive();
    const [spare, ...others] = active;
    for (const other of others) await operatorStore.retire(other.kid, AUDIT_ACTOR);

    await expect(operatorStore.retire(spare?.kid ?? '', AUDIT_ACTOR)).rejects.toMatchObject({
      code: 'CRYPTO.LAST_SIGNING_KEY',
    });
    expect((await store.listActive()).map((key) => key.kid)).toEqual([spare?.kid]);
    const denial = await db.admin.query<{ details: { reason: string } }>(
      `select details from platform_audit_events
        where event_type = 'oidc_signing_key.retire_denied' and subject = $1`,
      [spare?.kid],
    );
    expect(denial.rows).toEqual([{ details: { reason: 'last_active_key' } }]);
  });

  // SENSIBLE (revisión humana): la carrera de L30 a través del almacén. Es una prueba de humo: la que demuestra el
  // bloqueo (espera a que el segundo retiro esté bloqueado antes de confirmar el primero) está en
  // `db/tests/platform-audit.test.ts`. Aquí solo se comprueba que, por el pool, no quedan cero claves.
  it('dos retiros simultáneos de las dos únicas claves dejan una activa', async () => {
    const [onlyKey] = await store.listActive();
    const second = `kid-${crypto.randomUUID()}`;
    await operatorStore.add(keyWith(second, [4]), AUDIT_ACTOR);
    const kids = [onlyKey?.kid ?? '', second];

    const outcomes = await Promise.allSettled(
      kids.map((kid) => operatorStore.retire(kid, AUDIT_ACTOR)),
    );

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    expect(await store.listActive()).toHaveLength(1);
  });
});
