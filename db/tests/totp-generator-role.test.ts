import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Client } from 'pg';

import { connect, createMigratedDatabase, inOrg, seedTenant, sqlState } from './helpers.js';
import type { Tenant } from './helpers.js';

// SENSIBLE (revisión humana): migración 0051, rol `iam_totp_generator` (COD-4, ADR 0053). Es el único proceso
// que descifra semillas TOTP para emitir códigos, así que se comprueba lo que NO puede hacer: leer algo que no
// sea la versión vigente de `totp_uri` de SU organización, escribir, ver otras tablas o saltarse RLS.

const NO_PRIVILEGE = '42501';
const NO_FAILURE = 'none';
const TOTP_URI_FIELD = 'totp_uri';
const CIPHERTEXT = '\\x00112233445566778899aabbccddeeff01';
const NONCE = '\\x000000000000000000000000';

let admin: Client;
let generator: Client;
let tenantA: Tenant;
let tenantB: Tenant;

async function addSecret(
  tenant: Tenant,
  field: string,
  version: number,
  isCurrent: boolean,
): Promise<void> {
  await admin.query(
    `insert into credential_secrets (organization_id, credential_id, field, version, ciphertext, nonce, dek_version, is_current, created_by)
     values ($1, $2, $3, $4, $5, $6, 1, $7, $8)`,
    [
      tenant.orgId,
      tenant.credentialId,
      field,
      version,
      CIPHERTEXT,
      NONCE,
      isCurrent,
      tenant.rootId,
    ],
  );
}

beforeAll(async () => {
  const db = await createMigratedDatabase(inject('adminUrl'));
  admin = await connect(db.adminUrl);
  generator = await connect(db.generatorUrl);
  tenantA = await seedTenant(db.appUrl, db.adminUrl, 'ga');
  tenantB = await seedTenant(db.appUrl, db.adminUrl, 'gb');
  // `seedTenant` ya deja una contraseña vigente en `credential_secrets` (campo `password`); aquí se suma una fila vigente
  // de códigos de recuperación, para que el predicado `field = 'totp_uri'` de la política se ejercite de verdad.
  await addSecret(tenantA, 'recovery_codes', 1, true);
  // A: un factor TOTP vigente y uno anterior ya retirado. B: uno vigente.
  await addSecret(tenantA, TOTP_URI_FIELD, 1, false);
  await addSecret(tenantA, TOTP_URI_FIELD, 2, true);
  await addSecret(tenantB, TOTP_URI_FIELD, 1, true);
});

afterAll(async () => {
  await generator.end();
  await admin.end();
});

const readSecrets = (orgId: string) =>
  inOrg(
    generator,
    orgId,
    async () =>
      (
        await generator.query<{ field: string; version: number; is_current: boolean }>(
          'select field, version, is_current from credential_secrets',
        )
      ).rows,
  );

describe('iam_totp_generator: lo que SÍ puede leer', () => {
  it('ve la versión vigente del factor TOTP de su organización y nada más', async () => {
    const rows = await readSecrets(tenantA.orgId);

    expect(rows).toEqual([{ field: TOTP_URI_FIELD, version: 2, is_current: true }]);
  });

  it('puede leer el material envuelto de la llave de datos de su organización', async () => {
    const rows = await inOrg(
      generator,
      tenantA.orgId,
      async () =>
        (
          await generator.query<{ version: number }>(
            'select organization_id, version, wrapped_dek, kms_key_ref, status from data_keys',
          )
        ).rows,
    );

    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('iam_totp_generator: lo que NO puede leer', () => {
  // SENSIBLE (revisión humana): contraseñas, usuarios y demás secretos de la bóveda siguen fuera de su alcance.
  it('no ve las contraseñas ni ningún campo que no sea totp_uri, aunque existan en su organización', async () => {
    const fields = (await readSecrets(tenantA.orgId)).map((row) => row.field);

    expect(fields).not.toContain('password');
    const total = await admin.query('select 1 from credential_secrets where organization_id = $1', [
      tenantA.orgId,
    ]);
    expect(total.rowCount).toBeGreaterThan(fields.length);
  });

  it('no ve versiones anteriores del factor', async () => {
    const versions = (await readSecrets(tenantA.orgId)).map((row) => row.version);

    expect(versions).not.toContain(1);
  });

  // SENSIBLE (revisión humana): aislamiento por organización.
  it('con la organización A no ve nada de la B, ni sin organización ve algo', async () => {
    const asB = await readSecrets(tenantB.orgId);
    expect(asB).toEqual([{ field: TOTP_URI_FIELD, version: 1, is_current: true }]);

    const withoutOrganization = await generator.query('select 1 from credential_secrets');
    expect(withoutOrganization.rowCount).toBe(0);
  });

  it('no puede leer columnas que no necesita (autor, índice ciego)', async () => {
    const state = await sqlState(generator, 'select created_by from credential_secrets');
    const blind = await sqlState(generator, 'select blind_index from credential_secrets');

    expect(state).toBe(NO_PRIVILEGE);
    expect(blind).toBe(NO_PRIVILEGE);
  });

  it.each([
    'users',
    'credentials',
    'accounts',
    'user_passwords',
    'user_totp_factors',
    'sessions',
    'audit_events',
    'shares',
    'outbox_events',
  ])('no tiene acceso a la tabla %s', async (table) => {
    expect(await sqlState(generator, `select 1 from ${table} limit 1`)).toBe(NO_PRIVILEGE);
  });
});

describe('iam_totp_generator: no escribe nada', () => {
  it.each([
    [
      "insert into credential_secrets (organization_id) values ('00000000-0000-0000-0000-000000000000')",
    ],
    ['update credential_secrets set is_current = false'],
    ['delete from credential_secrets'],
    [
      "insert into data_keys (organization_id, version, wrapped_dek, kms_key_ref) values (gen_random_uuid(), 1, '\\x01', 'x')",
    ],
    ["update data_keys set status = 'retired'"],
    ['delete from data_keys'],
  ])('rechaza %s', async (statement) => {
    expect(await sqlState(generator, statement)).toBe(NO_PRIVILEGE);
  });

  it('no puede crear objetos ni cambiar su propia identidad', async () => {
    expect(await sqlState(generator, 'create table x (a int)')).toBe(NO_PRIVILEGE);
    expect(await sqlState(generator, 'set role iam_app')).not.toBe(NO_FAILURE);
  });
});

describe('iam_totp_generator: el rol', () => {
  it('no omite RLS, no es superusuario, no crea roles ni es dueño de ninguna tabla', async () => {
    const { rows } = await admin.query<{
      rolbypassrls: boolean;
      rolsuper: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
    }>(
      "select rolbypassrls, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = 'iam_totp_generator'",
    );
    expect(rows[0]).toEqual({
      rolbypassrls: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
    });
    const owned = await admin.query(
      "select 1 from pg_tables where schemaname = 'public' and tableowner = 'iam_totp_generator'",
    );
    expect(owned.rowCount).toBe(0);
  });

  // SENSIBLE (revisión humana): sin la política restrictiva el rol vería todos los campos de la bóveda.
  it('la política que lo limita a totp_uri vigente existe y es restrictiva', async () => {
    const { rows } = await admin.query<{ permissive: string; roles: string[] }>(
      `select permissive, roles::text[] as roles from pg_policies
        where tablename = 'credential_secrets' and policyname = 'credential_secrets_totp_generator_only'`,
    );
    expect(rows).toEqual([{ permissive: 'RESTRICTIVE', roles: ['iam_totp_generator'] }]);
  });
});
