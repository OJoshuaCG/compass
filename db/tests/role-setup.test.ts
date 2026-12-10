/**
 * SENSIBLE (ruta protegida: secretos, contraseñas de los roles de base de datos). Esta prueba la debe revisar una persona.
 */
import { describe, expect, inject, it } from 'vitest';

import { readRolePasswords, RoleSetupError, setupRoles } from '../src/index.js';
import { loginStatement } from '../src/setup.js';
import { connect, createDatabase, PASSWORDS } from './helpers.js';

/** El mismo candado con el que los `global-setup` de `db` y de la API ponen en fila sus `ALTER ROLE`. */
const SETUP_ADVISORY_LOCK_KEY = 20_260_202;

// `db:setup` (decisión de la persona dueña, 2026-12-10): crea los roles y les da LOGIN y contraseña desde variables de entorno, para que nadie
// escriba `ALTER ROLE` a mano. Los roles son del clúster y las pruebas corren en paralelo: se usan las mismas
// contraseñas que `global-setup.ts` para no romper las conexiones de las demás pruebas. Como esos roles ya tienen
// LOGIN en el clúster de pruebas, lo que prueba que `setupRoles` sí escribió es el hash SCRAM: lleva sal aleatoria,
// así que cambia con cada `ALTER ROLE … PASSWORD` aunque la contraseña sea la misma.

async function passwordHashes(adminUrl: string): Promise<Record<string, string | null>> {
  const admin = await connect(adminUrl);
  try {
    const { rows } = await admin.query<{ rolname: string; rolpassword: string | null }>(
      "select rolname, rolpassword from pg_authid where rolname in ('iam_migrator','iam_app','iam_inbound_worker')",
    );
    return Object.fromEntries(rows.map((row) => [row.rolname, row.rolpassword]));
  } finally {
    await admin.end();
  }
}

describe('readRolePasswords', () => {
  it('requires the migrator and the application, naming the variables but never the values', () => {
    const read = () => readRolePasswords({ IAM_APP_PASSWORD: 'present-value' });
    expect(read).toThrow(RoleSetupError);
    expect(read).toThrow('missing required variables: IAM_MIGRATOR_PASSWORD');
    try {
      read();
    } catch (error) {
      expect(String(error)).not.toContain('present-value');
    }
  });

  it('leaves the optional roles out when their variable is absent or empty', () => {
    expect(
      readRolePasswords({
        IAM_MIGRATOR_PASSWORD: 'm',
        IAM_APP_PASSWORD: 'a',
        IAM_INBOUND_WORKER_PASSWORD: '',
      }),
    ).toEqual({ iam_migrator: 'm', iam_app: 'a' });
  });
});

describe('loginStatement', () => {
  // Los roles de prueba ya tienen LOGIN en el clúster, así que la prueba de integración no ve si falta: se fija aquí.
  it('grants login together with the password, escaping the value', () => {
    expect(loginStatement('iam_app', "it's")).toBe(`alter role "iam_app" login password 'it''s'`);
  });
});

describe('setupRoles', () => {
  it('sets the password only for the roles given and leaves the others untouched', async () => {
    const db = await createDatabase(inject('adminUrl'));
    const passwords = { iam_migrator: PASSWORDS.iam_migrator, iam_app: PASSWORDS.iam_app };
    // Sin el candado, el `global-setup` de otro paquete podría cambiar los mismos roles a la vez.
    const lock = await connect(db.adminUrl);
    let before: Record<string, string | null>;
    let after: Record<string, string | null>;
    try {
      await lock.query('select pg_advisory_lock($1)', [SETUP_ADVISORY_LOCK_KEY]);
      before = await passwordHashes(db.adminUrl);
      expect(await setupRoles({ connectionString: db.adminUrl, passwords })).toEqual([
        'iam_migrator',
        'iam_app',
      ]);
      await setupRoles({ connectionString: db.adminUrl, passwords });
      after = await passwordHashes(db.adminUrl);
    } finally {
      await lock.end();
    }
    expect(after['iam_migrator']).not.toBe(before['iam_migrator']);
    expect(after['iam_app']).not.toBe(before['iam_app']);
    // Sin su variable, el rol opcional queda como estaba.
    expect(after['iam_inbound_worker']).toBe(before['iam_inbound_worker']);

    const admin = await connect(db.adminUrl);
    try {
      const { rows } = await admin.query<{ rolname: string; rolcanlogin: boolean }>(
        "select rolname, rolcanlogin from pg_roles where rolname in ('iam_migrator','iam_app') order by rolname",
      );
      expect(rows).toEqual([
        { rolname: 'iam_app', rolcanlogin: true },
        { rolname: 'iam_migrator', rolcanlogin: true },
      ]);
    } finally {
      await admin.end();
    }
    for (const url of [db.migratorUrl, db.appUrl]) {
      const client = await connect(url);
      await client.end();
    }
  });
});
