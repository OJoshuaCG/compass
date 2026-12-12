import { z } from 'zod';

import { parseTrustProxy } from './trust-proxy.js';
import type { TrustProxySetting } from './trust-proxy.js';

/** Adaptadores de gestión de claves aptos para producción: solo el KMS gestionado (ADR 0020). */
const PRODUCTION_KMS_ADAPTERS: readonly string[] = ['aws'];

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1).optional(),
    LOCAL_KMS_KEY_FILE: z.string().min(1).default('.local-kms/kek.key'),
    /** Adaptador de gestión de claves: `local` (archivo en disco, solo desarrollo) o `aws` (AWS KMS). */
    KMS_ADAPTER: z.enum(['local', 'aws']).default('local'),
    /** Id, ARN o alias de la clave de AWS KMS que envuelve las DEK. Obligatoria con `KMS_ADAPTER=aws`. */
    AWS_KMS_KEY_ID: z.string().min(1).optional(),
    /** Región de AWS KMS. Obligatoria con `KMS_ADAPTER=aws`. Las credenciales las resuelve el SDK, no esta configuración. */
    AWS_REGION: z.string().min(1).optional(),
    /** Origen del navegador que usa la API (verificación de `Origin` contra CSRF y enlaces de correo). */
    APP_ORIGIN: z.url().default('http://localhost:5173'),
    /**
     * Token del enlace único que crea la primera organización y su Raíz (ADR 0046). Lo genera quien
     * despliega (por ejemplo `openssl rand -base64 36`) y se retira al terminar. Sin él la ruta no
     * existe. Es un secreto: no se registra ni se compone con otros valores.
     */
    FIRST_SETUP_TOKEN: z.string().min(32).max(200).optional(),
    /** Carpeta de la SPA compilada; si se omite, la API no sirve el frontend (útil en desarrollo con Vite). */
    WEB_DIST_DIR: z.string().min(1).optional(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    /**
     * Solo detrás de un balanceador de confianza: usa `X-Forwarded-For` para la IP del cliente.
     * `false`, `true` (toda la cadena), un número de saltos o una lista de IP/CIDR de los proxies.
     */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((value, ctx): TrustProxySetting => {
        const setting = parseTrustProxy(value);
        if (setting === undefined) {
          // No se repite el valor: es configuración de red y no hay motivo para escribirla en un error.
          ctx.addIssue({ code: 'custom', message: 'invalid trust proxy setting' });
          return z.NEVER;
        }
        return setting;
      }),
    /**
     * De dónde sale el código TOTP al emitirlo. `in-process` (por defecto, también en producción desde el ADR 0054): la
     * API descifra la semilla ella misma. `remote` (opcional, ADR 0053): lo pide al proceso generador aparte por un
     * socket Unix local; si no responde, la API falla cerrada. El ADR 0054 quitó la exigencia de `remote` en producción:
     * el proceso aparte protege contra quien tome control de la API desde fuera, amenaza que un sistema interno deja
     * fuera de su alcance, y costaba un segundo contenedor, un volumen, un rol con contraseña y una credencial de KMS.
     */
    TOTP_GENERATOR_MODE: z.enum(['in-process', 'remote']).default('in-process'),
    /** Socket Unix del proceso generador; obligatorio con `remote`. */
    TOTP_GENERATOR_SOCKET_PATH: z.string().min(1).optional(),
    /** Cuánto espera la API al generador antes de fallar cerrada. */
    TOTP_GENERATOR_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(3000),
    /** `log` escribe el enlace en el registro (solo desarrollo); `smtp` envía por el correo del dominio propio. */
    MAIL_TRANSPORT: z.enum(['log', 'smtp']).default('log'),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURITY: z.enum(['starttls', 'tls', 'none']).default('starttls'),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(3).optional(),
    /** Nombre que el autenticador muestra al registrar una llave de acceso. */
    WEBAUTHN_RP_NAME: z.string().min(1).max(100).default('Compass'),
    /**
     * Publicador de eventos del outbox dentro de la API (ADR 0035). Apagado salvo que se active
     * expresamente: un manejador mal configurado no debe empezar a actuar por un despliegue.
     * Se compara el texto: `z.coerce.boolean()` leería "false" como verdadero.
     */
    OUTBOX_WORKER_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /**
     * Proveedor OIDC de Compass (ADR 0050-0052): SSO para las aplicaciones registradas. Apagado salvo que se
     * active expresamente. Se compara el texto, igual que `OUTBOX_WORKER_ENABLED`.
     */
    OIDC_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /**
     * Claves que firman las cookies del proveedor, separadas por comas (la primera firma, las demás solo
     * verifican para poder rotar). Cada una de al menos 32 caracteres, p. ej. `openssl rand -base64 36`.
     * Obligatoria con `OIDC_ENABLED=true`. Es un secreto: no se registra.
     */
    OIDC_COOKIE_KEYS: z
      .string()
      .optional()
      .transform((value) =>
        value === undefined
          ? []
          : value
              .split(',')
              .map((key) => key.trim())
              .filter((key) => key !== ''),
      ),
    /** Algoritmo de firma de los id token; debe coincidir con el de la clave activa (ADR 0052, L9). */
    OIDC_ID_TOKEN_ALG: z.enum(['ES256', 'RS256']).default('ES256'),
    /**
     * Redes privadas (IP o CIDR, separadas por comas) a las que pueden avisar de un logout los clientes OIDC
     * marcados `allowPrivateNetworkBackchannel`. Vacío por defecto: solo direcciones públicas. Bucle local,
     * link-local y multicast no se permiten aunque aparezcan aquí. Cada entrada se valida en `NetworkGuard`.
     */
    OIDC_BACKCHANNEL_PRIVATE_NETWORKS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry !== ''),
      ),
    /** Pausa entre pasadas del publicador. Mínimo 500 ms para no saturar la base; máximo 60 s para acotar la latencia. */
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'smtp') {
      for (const key of ['SMTP_HOST', 'MAIL_FROM'] as const) {
        if (env[key] === undefined)
          ctx.addIssue({ code: 'custom', path: [key], message: 'required' });
      }
      if ((env.SMTP_USER === undefined) !== (env.SMTP_PASSWORD === undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: ['SMTP_USER'],
          message: 'user and password go together',
        });
      }
    }
    if (env.TOTP_GENERATOR_MODE === 'remote' && env.TOTP_GENERATOR_SOCKET_PATH === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['TOTP_GENERATOR_SOCKET_PATH'],
        message: 'required with TOTP_GENERATOR_MODE=remote',
      });
    }
    if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT !== 'smtp') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'smtp is required in production',
      });
    }
    if (env.OIDC_ENABLED) {
      const validKeys =
        env.OIDC_COOKIE_KEYS.length > 0 &&
        env.OIDC_COOKIE_KEYS.every((key) => key.length >= MIN_OIDC_COOKIE_KEY_LENGTH);
      if (!validKeys) {
        ctx.addIssue({
          code: 'custom',
          path: ['OIDC_COOKIE_KEYS'],
          message: 'at least one key of 32 characters or more is required',
        });
      }
    }
    if (env.KMS_ADAPTER === 'aws') {
      for (const key of ['AWS_KMS_KEY_ID', 'AWS_REGION'] as const) {
        if (env[key] === undefined)
          ctx.addIssue({ code: 'custom', path: [key], message: 'required' });
      }
    }
    // La KEK local vive en un archivo: en producción debe usarse el KMS gestionado (TODO L1). La
    // comprobación del adaptador es una segunda barrera; esta falla antes, con un mensaje de configuración.
    if (env.NODE_ENV === 'production' && !PRODUCTION_KMS_ADAPTERS.includes(env.KMS_ADAPTER)) {
      ctx.addIssue({
        code: 'custom',
        path: ['KMS_ADAPTER'],
        message: 'the local key management is not allowed in production',
      });
    }
  });

/** Longitud mínima de cada clave de cookie del proveedor OIDC (mismo mínimo que `FIRST_SETUP_TOKEN`). */
const MIN_OIDC_COOKIE_KEY_LENGTH = 32;

export type Config = z.infer<typeof envSchema>;

/**
 * Valida el entorno al arrancar: el servicio no inicia con configuración inválida.
 * El error lista las claves y el tipo de falla, jamás los valores (podrían ser secretos).
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const result = envSchema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `${issue.path.map(String).join('.')}: ${issue.code}`)
    .join(', ');
  throw new Error(`Invalid configuration: ${problems}`);
}
