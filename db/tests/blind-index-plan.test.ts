/**
 * SENSIBLE (revisión humana): plan de ejecución de la búsqueda exacta por usuario de la plataforma con
 * el índice ciego (`credential_secrets.blind_index`, ruta protegida de la bóveda).
 *
 * Volumen medido el 2026-11-30 con 20 000 credenciales (equipo local, PostgreSQL 18):
 * - el hallazgo exacto por índice ciego usa el índice parcial `credential_secrets_blind`: 0,04 ms;
 * - la consulta COMPLETA de «Mis cuentas» (búsqueda de texto O usuario exacto, `exists` correlacionado
 *   de `pg-account-repository.ts`) NO lo usa: recorre `credential_secrets` y tarda unos 28 ms. Es lineal,
 *   aceptable para el tamaño previsto (menos de 20 clientes de unas 3 personas), y está anotado como
 *   límite en `odd/tasks/vault-search.md`. Si el volumen crece, hay que reescribirla como semiunión que
 *   parta del índice.
 * Esta prueba protege lo primero (que el índice exista y sirva) y pone un tope muy holgado a lo segundo
 * para detectar un empeoramiento grave, no para medir milisegundos.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Client } from 'pg';
import { connect, createMigratedDatabase, inOrg, seedTenant } from './helpers.js';
import type { Tenant } from './helpers.js';

const ACCOUNTS = 10_000;
const DEK_VERSION = 1;
/**
 * Tope muy holgado: unas 70 veces los 28 ms medidos con 20 000 credenciales (esta prueba siembra la
 * mitad para no alargar la suite). Solo salta ante un empeoramiento grave, no por ruido.
 */
const FULL_QUERY_MAX_MS = 2_000;
const INDEX_NAME = 'credential_secrets_blind';
// Mínimo de 17 bytes que exige la restricción de `ciphertext` (16 de etiqueta GCM más 1).
const CIPHERTEXT = '\\x00112233445566778899aabbccddeeff00';
const NONCE = '\\x000000000000000000000000';

let admin: Client;
let app: Client;
let tenant: Tenant;
let wantedHex: string;

beforeAll(async () => {
  const db = await createMigratedDatabase(inject('adminUrl'));
  tenant = await seedTenant(db.appUrl, db.adminUrl, 'blind');
  admin = await connect(db.adminUrl);
  app = await connect(db.appUrl);

  await admin.query(
    `insert into accounts (organization_id, platform_id, display_name, created_by)
     select $1::uuid, $2::uuid, 'acc-' || g, $3::uuid from generate_series(1, $4::int) g`,
    [tenant.orgId, tenant.platformId, tenant.rootId, ACCOUNTS],
  );
  await admin.query(
    `insert into credentials (organization_id, account_id, label, kind, created_by)
     select $1::uuid, a.id, 'cred', 'password', $2::uuid
       from accounts a where a.organization_id = $1::uuid and a.display_name like 'acc-%'`,
    [tenant.orgId, tenant.rootId],
  );
  await admin.query(
    `insert into credential_secrets
       (organization_id, credential_id, field, version, ciphertext, nonce, dek_version, blind_index, created_by)
     select $1::uuid, c.id, 'username', 1, $3::bytea, $4::bytea, $5::int, sha256(c.id::text::bytea), $2::uuid
       from credentials c where c.organization_id = $1::uuid and c.label = 'cred'`,
    [tenant.orgId, tenant.rootId, CIPHERTEXT, NONCE, DEK_VERSION],
  );
  // Sin estadísticas el planificador decide con tablas «vacías» y la prueba no diría nada.
  await admin.query('analyze accounts; analyze credentials; analyze credential_secrets');

  const wanted = await admin.query<{ hex: string }>(
    "select encode(blind_index, 'hex') as hex from credential_secrets where field = 'username' limit 1",
  );
  const row = wanted.rows[0];
  if (row === undefined) throw new Error('no username secret was seeded');
  wantedHex = row.hex;
}, 180_000);

afterAll(async () => {
  await admin.end();
  await app.end();
});

async function explain(sql: string, params: unknown[]): Promise<string> {
  const plan = await inOrg(app, tenant.orgId, () => app.query<Record<string, string>>(sql, params));
  return plan.rows.map((row) => row['QUERY PLAN']).join('\n');
}

describe('búsqueda por usuario exacto con el índice ciego (plan de ejecución)', () => {
  // OJO con lo que protege: la capacidad del índice (existe, es parcial y sirve a una búsqueda por valor
  // ciego). NO protege la consulta que ejecuta hoy la pantalla, que no lo aprovecha (ver el encabezado y
  // la prueba siguiente). Si se reescribe la consulta real para partir del índice, esta prueba es la
  // red de seguridad de esa mejora.
  it('el índice parcial sirve a una búsqueda por valor ciego: la usa en vez de recorrer la tabla', async () => {
    const plan = await explain(
      `explain (costs off, timing off)
       select s.credential_id from credential_secrets s
        where s.field = 'username' and s.is_current and s.dek_version = $1
          and s.blind_index = decode($2, 'hex')`,
      [DEK_VERSION, wantedHex],
    );
    expect(plan).toContain(INDEX_NAME);
    expect(plan).not.toContain('Seq Scan on credential_secrets');
  });

  it('la consulta completa de Mis cuentas encuentra la cuenta y no se degrada de forma grave', async () => {
    // Copia de la rama de usuario exacto de `usernameMatchClause` (pg-account-repository.ts), unida con
    // una búsqueda de texto que no coincide con nada, como hace el listado real.
    const plan = await explain(
      `explain (analyze, costs off)
       select a.id from accounts a
        where a.status = 'active'
          and (a.display_name ilike $1
               or exists (select 1
                            from credentials c
                            join credential_secrets s
                              on s.credential_id = c.id and s.organization_id = c.organization_id
                           where c.account_id = a.id and c.archived_at is null
                             and s.field = 'username' and s.is_current
                             and exists (select 1
                                           from unnest($2::int[], $3::text[]) as wanted(dek_version, index_hex)
                                          where wanted.dek_version = s.dek_version
                                            and s.blind_index = decode(wanted.index_hex, 'hex'))))
        order by lower(a.display_name), a.id
        limit 26`,
      ['%no-coincide-con-nada%', [DEK_VERSION], [wantedHex]],
    );
    // Devuelve exactamente la cuenta del usuario buscado (la primera fila del plan lo informa).
    // PostgreSQL 18 imprime las filas con decimales (`rows=1.00`).
    expect(plan).toMatch(/Limit \(actual time=[\d.]+\.\.[\d.]+ rows=1(?:\.00)? /);
    const execution = /Execution Time: ([\d.]+) ms/.exec(plan);
    expect(execution).not.toBeNull();
    expect(Number(execution?.[1])).toBeLessThan(FULL_QUERY_MAX_MS);
  });
});
