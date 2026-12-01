import type { Pool } from 'pg';

/** El único rol de base de datos con el que puede correr el proceso generador (migración 0051). */
export const TOTP_GENERATOR_DATABASE_ROLE = 'iam_totp_generator';

/**
 * Comprueba al arrancar que la conexión es la del rol de solo lectura del generador. Si por un error de
 * configuración apuntara al rol de la aplicación o al de migraciones, el generador funcionaría igual pero el
 * aislamiento de lectura (ADR 0053) quedaría anulado en silencio. El mensaje empieza como un error de
 * configuración para que el proceso lo muestre (no lleva valores).
 */
export async function assertTotpGeneratorRole(pool: Pick<Pool, 'query'>): Promise<void> {
  const { rows } = await pool.query<{ role: string }>('select current_user as role');
  if (rows[0]?.role !== TOTP_GENERATOR_DATABASE_ROLE) {
    throw new Error('Invalid configuration: DATABASE_URL_TOTP_GENERATOR: wrong_database_role');
  }
}
