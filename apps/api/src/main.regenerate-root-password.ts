/**
 * Regenera la contraseña inicial de una Raíz que nunca completó su alta (COD-22). Comando de operaciones:
 * se ejecuta con una conexión de administrador, nunca desde la API.
 *
 * Solo sirve si la Raíz todavía no entró a registrar su segundo factor. Si ya lo hizo, o si `recover-root`
 * la dejó pendiente, se rechaza: esa vía exige a los dos custodios. La contraseña nueva se imprime una
 * sola vez por la salida estándar (no pasa por los registros).
 */
import { Pool } from 'pg';
import { z } from 'zod';

import { NodeCryptoPrimitives } from './modules/crypto/index.js';
import { Argon2PasswordHasher, ZxcvbnPasswordStrength } from './modules/identity/index.js';
import {
  PgRootPasswordRegenerationStore,
  RegenerateRootPassword,
  RootPasswordRegenerationRejectedError,
} from './modules/provisioning/index.js';

const inputSchema = z.object({
  PROVISION_DATABASE_URL: z.string().min(1),
  ORG_SLUG: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
});

const parsed = inputSchema.safeParse(process.env);
if (!parsed.success) {
  // Solo los nombres de las variables con problema, nunca sus valores.
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Missing or invalid environment: ${names}`);
}
const input = parsed.data;

const pool = new Pool({ connectionString: input.PROVISION_DATABASE_URL, max: 2 });
const primitives = new NodeCryptoPrimitives();
try {
  const result = await new RegenerateRootPassword({
    store: new PgRootPasswordRegenerationStore(pool),
    hasher: new Argon2PasswordHasher(),
    strength: new ZxcvbnPasswordStrength(),
    randomBytes: (length) => primitives.randomBytes(length),
    now: () => new Date(),
  }).execute({ organizationSlug: input.ORG_SLUG });

  process.stdout.write(
    [
      '',
      'Contraseña inicial regenerada.',
      `  Persona Raíz: ${result.rootEmail}`,
      `  Contraseña inicial (de un solo uso): ${result.initialPassword}`,
      '',
      'Entrégala por un canal distinto al del correo de invitación. Se muestra solo esta vez y debe',
      'cambiarse en el primer ingreso. La anterior ya no sirve.',
      '',
    ].join('\n'),
  );
} catch (error) {
  if (error instanceof RootPasswordRegenerationRejectedError) {
    process.stderr.write(`${error.code}: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await pool.end();
}
