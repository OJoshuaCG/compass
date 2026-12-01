import { z } from 'zod';

/**
 * Configuración propia del proceso generador de códigos TOTP (COD-4, ADR 0053). No usa `loadConfig`: aquel exige
 * la configuración completa de la API (origen web, SMTP, WebAuthn...), y este proceso debe arrancar solo con su
 * identidad de base de datos, el KMS y su socket. Así el rol `iam_totp_generator` no comparte variables con la API.
 */
const PRODUCTION_KMS_ADAPTERS: readonly string[] = ['aws'];

const envSchema = z
  .object({
    /** Obligatorio, sin valor por defecto: un archivo de entorno sin él no debe poder abrir la KEK local por omisión. */
    NODE_ENV: z.enum(['development', 'test', 'production']),
    /** Conexión con el rol `iam_totp_generator` (nunca la de la aplicación ni la de migraciones). */
    DATABASE_URL_TOTP_GENERATOR: z.string().min(1),
    KMS_ADAPTER: z.enum(['local', 'aws']).default('local'),
    AWS_KMS_KEY_ID: z.string().min(1).optional(),
    AWS_REGION: z.string().min(1).optional(),
    LOCAL_KMS_KEY_FILE: z.string().min(1).default('.local-kms/kek.key'),
    /** Socket Unix donde escucha. La API lo abre con `TOTP_GENERATOR_SOCKET_PATH`: debe ser la misma ruta. */
    TOTP_GENERATOR_SOCKET_PATH: z.string().min(1),
    /** Conexiones simultáneas a la base de datos. */
    TOTP_GENERATOR_DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(5),
  })
  .superRefine((env, ctx) => {
    if (env.KMS_ADAPTER === 'aws') {
      for (const key of ['AWS_KMS_KEY_ID', 'AWS_REGION'] as const) {
        if (env[key] === undefined)
          ctx.addIssue({ code: 'custom', path: [key], message: 'required' });
      }
    }
    if (env.NODE_ENV === 'production' && !PRODUCTION_KMS_ADAPTERS.includes(env.KMS_ADAPTER)) {
      ctx.addIssue({
        code: 'custom',
        path: ['KMS_ADAPTER'],
        message: 'the local key management is not allowed in production',
      });
    }
  });

export type TotpGeneratorConfig = z.infer<typeof envSchema>;

/** Igual que `loadConfig`: el error nombra claves y tipo de falla, jamás valores (podrían ser secretos). */
export function loadTotpGeneratorConfig(
  env: Readonly<Record<string, string | undefined>>,
): TotpGeneratorConfig {
  const result = envSchema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `${issue.path.map(String).join('.')}: ${issue.code}`)
    .join(', ');
  throw new Error(`Invalid configuration: ${problems}`);
}
