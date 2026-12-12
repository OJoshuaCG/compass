import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
  type RouterHistory,
} from '@tanstack/react-router';

import { AppLayout } from '../routes/app-layout';
import { auditSearchSchema } from '../routes/audit-search';
import { catalogSearchSchema } from '../routes/catalog-search';
import { rotationTasksSearchSchema } from '../routes/rotation-tasks-search';
import { requirePendingState, requireSession } from '../routes/guards';
import { HomePage } from '../routes/home-page';
import { NotFoundPage, RootNotFound } from '../routes/not-found-page';
import { PublicLayout } from '../routes/public-layout';
import { RootLayout } from '../routes/root-layout';
import { vaultPreviewSearchSchema } from '../routes/vault-preview-search';
import {
  invitationSearchSchema,
  mfaSearchSchema,
  returnToSearchSchema,
  roleEditorSearchSchema,
  ssoInteractionSearchSchema,
  usersSearchSchema,
} from '../routes/search-schemas';

export type RouterContext = { queryClient: QueryClient };

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: RootNotFound,
});

// Dos marcos sin ruta propia: el público (login, MFA, enrolamiento, invitación) y el privado,
// cuya guarda exige sesión completa.
const publicLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: '_public',
  component: PublicLayout,
});

const appLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  beforeLoad: ({ context, location }) => requireSession(context.queryClient, location.href),
  component: AppLayout,
});

// Pantallas que el proveedor OIDC abre en el navegador: exigen sesión completa (la guarda lleva
// al login con `returnTo` y vuelve aquí) pero usan el marco público, sin menú lateral: son pasos
// de un flujo de otra aplicación, no navegación de Compass.
const ssoLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: '_sso',
  beforeLoad: ({ context, location }) => requireSession(context.queryClient, location.href),
  component: PublicLayout,
});

const ssoReauthRoute = createRoute({
  getParentRoute: () => ssoLayout,
  path: '/sso/reauth',
  validateSearch: ssoInteractionSearchSchema,
  component: lazyRouteComponent(() => import('../features/sso-interaction'), 'SsoReauthRoute'),
});

const ssoConsentRoute = createRoute({
  getParentRoute: () => ssoLayout,
  path: '/sso/consent',
  validateSearch: ssoInteractionSearchSchema,
  component: lazyRouteComponent(() => import('../features/sso-interaction'), 'SsoConsentRoute'),
});

// Pantallas de acceso: cada una en su fragmento (el login no descarga el directorio).
const loginRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/login',
  validateSearch: returnToSearchSchema,
  beforeLoad: ({ context, search }) =>
    requirePendingState(context.queryClient, 'login', search.returnTo),
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'LoginRoute'),
});

const passwordChangeRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/password/change',
  validateSearch: returnToSearchSchema,
  beforeLoad: ({ context, search }) =>
    requirePendingState(context.queryClient, 'password', search.returnTo),
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'PasswordChangeRoute'),
});

const mfaRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/login/mfa',
  validateSearch: mfaSearchSchema,
  beforeLoad: ({ context, search }) =>
    requirePendingState(context.queryClient, 'mfa', search.returnTo),
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'MfaRoute'),
});

const enrollRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/enroll',
  validateSearch: returnToSearchSchema,
  beforeLoad: ({ context, search }) =>
    requirePendingState(context.queryClient, 'enroll', search.returnTo),
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'EnrollRoute'),
});

const invitationRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/invitation',
  validateSearch: invitationSearchSchema,
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'InvitationRoute'),
});

const firstSetupRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/setup',
  component: lazyRouteComponent(() => import('../routes/auth-routes'), 'FirstSetupRoute'),
});

const homeRoute = createRoute({ getParentRoute: () => appLayout, path: '/', component: HomePage });

const usersRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/users',
  validateSearch: usersSearchSchema,
  component: lazyRouteComponent(() => import('../routes/users-route'), 'UsersRoute'),
});

const sessionsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/sessions',
  component: lazyRouteComponent(() => import('../routes/sessions-route'), 'SessionsRoute'),
});

const securityRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/security',
  component: lazyRouteComponent(() => import('../routes/security-route'), 'SecurityRoute'),
});

const alertsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/alerts',
  component: lazyRouteComponent(() => import('../routes/alerts-route'), 'AlertsRoute'),
});

const securityAlertsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/security-alerts',
  component: lazyRouteComponent(
    () => import('../routes/security-alerts-route'),
    'SecurityAlertsRoute',
  ),
});

const groupsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/groups',
  component: lazyRouteComponent(() => import('../routes/groups-route'), 'GroupsRoute'),
});

const rootTransferRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/root-transfer',
  component: lazyRouteComponent(() => import('../routes/root-transfer-route'), 'RootTransferRoute'),
});

const oidcClientsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/sso/clients',
  component: lazyRouteComponent(() => import('../routes/oidc-clients-route'), 'OidcClientsRoute'),
});

const rolesRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/roles',
  component: lazyRouteComponent(() => import('../routes/roles-route'), 'RolesRoute'),
});

const newRoleRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/roles/new',
  validateSearch: roleEditorSearchSchema,
  component: lazyRouteComponent(() => import('../routes/roles-route'), 'NewRoleRoute'),
});

const roleRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/roles/$roleId',
  component: lazyRouteComponent(() => import('../routes/roles-route'), 'RoleRoute'),
});

const accountsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/accounts',
  component: lazyRouteComponent(() => import('../routes/accounts-route'), 'AccountsRoute'),
});

const accessRequestsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/access-requests',
  component: lazyRouteComponent(
    () => import('../routes/access-requests-route'),
    'AccessRequestsRoute',
  ),
});

const credentialsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/accounts/$accountId/credentials',
  component: lazyRouteComponent(() => import('../routes/credentials-route'), 'CredentialsRoute'),
});

const credentialImportRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/credentials/import',
  component: lazyRouteComponent(
    () => import('../routes/credential-import-route'),
    'CredentialImportRoute',
  ),
});

const sharesRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/accounts/$accountId/shares',
  component: lazyRouteComponent(() => import('../routes/shares-route'), 'SharesRoute'),
});

const credentialHealthRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/credential-health',
  component: lazyRouteComponent(
    () => import('../routes/credential-health-route'),
    'CredentialHealthRoute',
  ),
});

const inboundRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/inbound',
  component: lazyRouteComponent(() => import('../routes/inbound-route'), 'InboundRoute'),
});

const inboundSourcesRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/inbound/sources',
  component: lazyRouteComponent(
    () => import('../routes/inbound-sources-route'),
    'InboundSourcesRoute',
  ),
});

const inboundViewSettingsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/inbound/view-settings',
  component: lazyRouteComponent(
    () => import('../routes/inbound-view-settings-route'),
    'InboundViewSettingsRoute',
  ),
});

const inboundViewRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/inbound/views/$viewId',
  component: lazyRouteComponent(() => import('../routes/inbound-view-route'), 'InboundViewRoute'),
});

const inboundViewSharesRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/inbound/views/$viewId/shares',
  component: lazyRouteComponent(
    () => import('../routes/inbound-view-shares-route'),
    'InboundViewSharesRoute',
  ),
});

// El catálogo solo existe en desarrollo: en producción el `import()` queda como código muerto
// (se elimina del bundle) y la ruta responde 404.
const loadCatalog = import.meta.env.DEV
  ? () => import('../routes/catalog-route-page')
  : () => Promise.resolve({ CatalogRoutePage: NotFoundPage });

const catalogRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/catalog',
  validateSearch: catalogSearchSchema,
  beforeLoad: () => {
    // `notFound()` es el mecanismo del router: lanza un objeto propio, no un Error.
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (!import.meta.env.DEV) throw notFound();
  },
  component: lazyRouteComponent(loadCatalog, 'CatalogRoutePage'),
});

// Vista previa de la bóveda (diseño de Compass con datos ficticios), también solo en desarrollo:
// la bóveda real es la fase 1b y llegará con su API (B01). En producción responde 404.
const loadVaultPreview = import.meta.env.DEV
  ? () => import('../routes/vault-preview-route-page')
  : () => Promise.resolve({ VaultPreviewRoutePage: NotFoundPage });

const vaultPreviewRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/vault',
  validateSearch: vaultPreviewSearchSchema,
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (!import.meta.env.DEV) throw notFound();
  },
  component: lazyRouteComponent(loadVaultPreview, 'VaultPreviewRoutePage'),
});

// La pantalla de auditoría es de producción; el contenedor de la ruta decide por permisos (sin ellos
// responde como inexistente) y el servidor decide la lectura real.
const auditRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/audit',
  validateSearch: auditSearchSchema,
  component: lazyRouteComponent(() => import('../routes/audit-route-page'), 'AuditRoutePage'),
});

// Tareas de rotación (y informe de baja): el contenedor decide por `rotation.manage` (sin él responde
// como inexistente) y el servidor decide qué tareas se ven.
const rotationTasksRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/rotation-tasks',
  validateSearch: rotationTasksSearchSchema,
  component: lazyRouteComponent(
    () => import('../routes/rotation-tasks-route-page'),
    'RotationTasksRoutePage',
  ),
});

// Rutas en código (sin file-based routing): el árbol es explícito y revisable.
const routeTree = rootRoute.addChildren([
  publicLayout.addChildren([
    loginRoute,
    passwordChangeRoute,
    mfaRoute,
    enrollRoute,
    invitationRoute,
    firstSetupRoute,
  ]),
  ssoLayout.addChildren([ssoReauthRoute, ssoConsentRoute]),
  appLayout.addChildren([
    homeRoute,
    usersRoute,
    sessionsRoute,
    securityRoute,
    alertsRoute,
    securityAlertsRoute,
    rootTransferRoute,
    groupsRoute,
    oidcClientsRoute,
    rolesRoute,
    newRoleRoute,
    roleRoute,
    accountsRoute,
    accessRequestsRoute,
    credentialsRoute,
    credentialImportRoute,
    credentialHealthRoute,
    sharesRoute,
    inboundRoute,
    inboundViewRoute,
    inboundViewSharesRoute,
    inboundSourcesRoute,
    inboundViewSettingsRoute,
    catalogRoute,
    vaultPreviewRoute,
    auditRoute,
    rotationTasksRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    ...(history ? { history } : {}),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
