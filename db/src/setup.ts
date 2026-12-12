import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import { bootstrapRoles } from './bootstrap.js';

/** Roles that log in, with the environment variable that carries each password. */
const ROLE_PASSWORD_VARIABLES = {
  iam_migrator: 'IAM_MIGRATOR_PASSWORD',
  iam_app: 'IAM_APP_PASSWORD',
  iam_inbound_worker: 'IAM_INBOUND_WORKER_PASSWORD',
  iam_totp_generator: 'IAM_TOTP_GENERATOR_PASSWORD',
} as const;

type LoginRole = keyof typeof ROLE_PASSWORD_VARIABLES;

/** Every deployment logs in with these two; the others only with their optional process. */
const REQUIRED_LOGIN_ROLES: readonly LoginRole[] = ['iam_migrator', 'iam_app'];

export type RolePasswords = Partial<Record<LoginRole, string>>;

/** A required password is missing from the environment. Names the variables, never their values. */
export class RoleSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleSetupError';
  }
}

/**
 * Reads the role passwords from the environment (filled from the secrets manager). The migrator
 * and the application are required; the inbound-mail worker and the separate TOTP generator are
 * optional (ADR 0045, ADR 0054) and are left untouched when their variable is absent.
 */
export function readRolePasswords(env: Record<string, string | undefined>): RolePasswords {
  const passwords: RolePasswords = {};
  for (const [role, variable] of Object.entries(ROLE_PASSWORD_VARIABLES) as [LoginRole, string][]) {
    const password = env[variable];
    if (password !== undefined && password !== '') passwords[role] = password;
  }
  const missingVariables = REQUIRED_LOGIN_ROLES.filter((role) => passwords[role] === undefined).map(
    (role) => ROLE_PASSWORD_VARIABLES[role],
  );
  if (missingVariables.length > 0) {
    throw new RoleSetupError(`missing required variables: ${missingVariables.join(', ')}`);
  }
  return passwords;
}

export interface SetupOptions {
  /** Connection string of an administrator (CREATEROLE + ownership of the database). */
  connectionString: string;
  passwords: RolePasswords;
}

/**
 * The statement that lets `role` log in with `password`. `ALTER ROLE` does not accept bind
 * parameters, so the password goes escaped as a literal. As with a manual `ALTER ROLE`, the server
 * receives it in the statement text: `log_statement` set to `ddl` or `all`, or a failed statement
 * under the default `log_min_error_statement`, writes it to the server log (`docs/deployment.md` §2.4).
 */
export function loginStatement(role: LoginRole, password: string): string {
  return `alter role ${escapeIdentifier(role)} login password ${escapeLiteral(password)}`;
}

/**
 * Prepares the database in one step: creates the roles (`bootstrapRoles`, idempotent) and gives
 * LOGIN and a password to each role that has one, so nobody types `ALTER ROLE` by hand. Running it
 * again leaves the same end state (the stored SCRAM hash is rewritten with a new salt, the password
 * still works); with a new value it rotates that password. A role whose variable is absent is not
 * touched: it keeps whatever LOGIN it already had.
 *
 * @returns the roles that received LOGIN and a password, never the passwords.
 */
export async function setupRoles(options: SetupOptions): Promise<LoginRole[]> {
  await bootstrapRoles({ connectionString: options.connectionString });
  const client = new Client({ connectionString: options.connectionString });
  await client.connect();
  const configuredRoles: LoginRole[] = [];
  try {
    await client.query('begin');
    for (const [role, password] of Object.entries(options.passwords) as [LoginRole, string][]) {
      await client.query(loginStatement(role, password));
      configuredRoles.push(role);
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    await client.end();
  }
  return configuredRoles;
}
