import enUSAuth from './locales/en-US/auth.json' with { type: 'json' };
import enUSCommon from './locales/en-US/common.json' with { type: 'json' };
import enUSErrors from './locales/en-US/errors.json' with { type: 'json' };
import esMXAuth from './locales/es-MX/auth.json' with { type: 'json' };
import esMXCommon from './locales/es-MX/common.json' with { type: 'json' };
import esMXErrors from './locales/es-MX/errors.json' with { type: 'json' };

export const LOCALES = ['es-MX', 'en-US'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'es-MX';

export const NAMESPACES = ['common', 'errors', 'auth'] as const;
export type Namespace = (typeof NAMESPACES)[number];

/**
 * Catálogos planos: las claves llevan puntos literales ("table.next"), por lo que i18next
 * debe iniciarse con `keySeparator: false`. Así la clave de un error es el propio código
 * de la API, sin transformaciones que puedan divergir del backend.
 */
export const resources = {
  'es-MX': { common: esMXCommon, errors: esMXErrors, auth: esMXAuth },
  'en-US': { common: enUSCommon, errors: enUSErrors, auth: enUSAuth },
} as const satisfies Record<Locale, Record<Namespace, Record<string, string>>>;

/**
 * Catálogos que NO viajan en el JavaScript inicial: se descargan con la pantalla que los usa
 * (docs/frontend.md §12). `directory` solo hace falta en `/users`; `sessions`, en `/sessions` y en
 * el diálogo "Cerrar sesiones" de la gestión del equipo; `roles`, en `/roles`; `security`, en `/security`; `accounts`, en `/accounts`; `credentials`, en `/accounts/:id/credentials`; `shares`, en `/accounts/:id/shares`; `accessRequests`, en `/access-requests`; `inbound`, en `/inbound` y `/inbound/views/:viewId`; `sso`, en `/sso/reauth` y `/sso/consent`; `oidcClients`, en `/sso/clients`. Cada cargador trae los dos idiomas.
 */
export const LAZY_NAMESPACES = [
  'directory',
  'sessions',
  'roles',
  'security',
  'accounts',
  'credentials',
  'shares',
  'accessRequests',
  'inbound',
  'integrations',
  'sso',
  'oidcClients',
] as const;
export type LazyNamespace = (typeof LAZY_NAMESPACES)[number];
export type LazyCatalog = Record<Locale, Record<string, string>>;

/** Une los dos idiomas de un catálogo diferido; un solo punto evita repetir el armado en cada cargador. */
async function bothLocales<Es extends Record<string, string>, En extends Record<string, string>>(
  esMX: Promise<{ default: Es }>,
  enUS: Promise<{ default: En }>,
) {
  const [es, en] = await Promise.all([esMX, enUS]);
  return { 'es-MX': es.default, 'en-US': en.default } as const;
}

export const loadDirectoryCatalog = () =>
  bothLocales(
    import('./locales/es-MX/directory.json', { with: { type: 'json' } }),
    import('./locales/en-US/directory.json', { with: { type: 'json' } }),
  );

export const loadSessionsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/sessions.json', { with: { type: 'json' } }),
    import('./locales/en-US/sessions.json', { with: { type: 'json' } }),
  );

export const loadRolesCatalog = () =>
  bothLocales(
    import('./locales/es-MX/roles.json', { with: { type: 'json' } }),
    import('./locales/en-US/roles.json', { with: { type: 'json' } }),
  );

export const loadSecurityCatalog = () =>
  bothLocales(
    import('./locales/es-MX/security.json', { with: { type: 'json' } }),
    import('./locales/en-US/security.json', { with: { type: 'json' } }),
  );

export const loadAccountsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/accounts.json', { with: { type: 'json' } }),
    import('./locales/en-US/accounts.json', { with: { type: 'json' } }),
  );

export const loadCredentialsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/credentials.json', { with: { type: 'json' } }),
    import('./locales/en-US/credentials.json', { with: { type: 'json' } }),
  );

export const loadSharesCatalog = () =>
  bothLocales(
    import('./locales/es-MX/shares.json', { with: { type: 'json' } }),
    import('./locales/en-US/shares.json', { with: { type: 'json' } }),
  );

export const loadAccessRequestsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/accessRequests.json', { with: { type: 'json' } }),
    import('./locales/en-US/accessRequests.json', { with: { type: 'json' } }),
  );

export const loadInboundCatalog = () =>
  bothLocales(
    import('./locales/es-MX/inbound.json', { with: { type: 'json' } }),
    import('./locales/en-US/inbound.json', { with: { type: 'json' } }),
  );

export const loadIntegrationsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/integrations.json', { with: { type: 'json' } }),
    import('./locales/en-US/integrations.json', { with: { type: 'json' } }),
  );

export const loadSsoCatalog = () =>
  bothLocales(
    import('./locales/es-MX/sso.json', { with: { type: 'json' } }),
    import('./locales/en-US/sso.json', { with: { type: 'json' } }),
  );

export const loadOidcClientsCatalog = () =>
  bothLocales(
    import('./locales/es-MX/oidc-clients.json', { with: { type: 'json' } }),
    import('./locales/en-US/oidc-clients.json', { with: { type: 'json' } }),
  );

export const lazyCatalogLoaders: Record<LazyNamespace, () => Promise<LazyCatalog>> = {
  directory: loadDirectoryCatalog,
  sessions: loadSessionsCatalog,
  roles: loadRolesCatalog,
  security: loadSecurityCatalog,
  accounts: loadAccountsCatalog,
  credentials: loadCredentialsCatalog,
  shares: loadSharesCatalog,
  accessRequests: loadAccessRequestsCatalog,
  inbound: loadInboundCatalog,
  integrations: loadIntegrationsCatalog,
  sso: loadSsoCatalog,
  oidcClients: loadOidcClientsCatalog,
};

export type CommonKey = keyof (typeof resources)['es-MX']['common'];
export type ErrorsKey = keyof (typeof resources)['es-MX']['errors'];

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Convierte un idioma del navegador ("es", "es-AR", "en-GB") al idioma soportado más cercano.
 * Solo se usa en el primer acceso; después manda la preferencia guardada.
 */
export function resolveLocale(input: string | undefined | null): Locale {
  if (input === undefined || input === null) return DEFAULT_LOCALE;
  if (isLocale(input)) return input;
  const language = input.toLowerCase().split('-')[0];
  return language === 'en' ? 'en-US' : DEFAULT_LOCALE;
}

/** Clave i18n (namespace `errors`) de un código de error de la API. */
export function errorMessageKey(code: string): string {
  return code;
}

/**
 * Resuelve la clave de un código de error: si el catálogo no lo conoce devuelve `generic`,
 * para que la UI nunca muestre una clave cruda. El llamador debe registrar el código ausente.
 */
export function knownErrorKey(code: string): { key: string; known: boolean } {
  const known = code in resources[DEFAULT_LOCALE].errors && code !== 'generic';
  return known ? { key: errorMessageKey(code), known } : { key: 'generic', known };
}
