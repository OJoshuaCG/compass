import {
  AlertTriangle,
  AppShell,
  ArrowRightLeft,
  Bell,
  BrandMark,
  Clock,
  House,
  IconButton,
  Inbox,
  KeyRound,
  Layers,
  LayoutGrid,
  LogOut,
  Monitor,
  NavGroup,
  navItemClass,
  navItemIconClass,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  SIDEBAR_ID,
  SlidersHorizontal,
  UserCog,
  UserMenu,
  Users,
  UsersRound,
  type LucideIcon,
} from '@iam/ui';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { RankBadge } from '../features/directory';
import { useLogout, useMe, usePermission } from '../shared/auth';
import { LanguageSwitcher } from '../shared/i18n';
import { useSidebarVisibility } from '../shared/layout';
import { ThemeSwitcher } from '../shared/theme';

/** La ruta actual cae en `path` o en alguna de sus subrutas (`/accounts/:id/...`). */
const isWithin = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`);

/**
 * Entrada del menú lateral con las clases de `NavItem` (ADR 0049). `paths` son las rutas que la
 * dejan marcada (Cuentas sigue activa en el detalle de una cuenta y en sus compartidos). El aspecto
 * activo sale de `aria-current`, como en `navItemClass`.
 */
function NavLink({
  to,
  paths = [to],
  icon: Icon,
  exact,
  onNavigate,
  children,
}: {
  to:
    | '/'
    | '/users'
    | '/groups'
    | '/sessions'
    | '/security'
    | '/accounts'
    | '/access-requests'
    | '/catalog'
    | '/audit'
    | '/alerts'
    | '/security-alerts'
    | '/roles'
    | '/inbound'
    | '/inbound/sources'
    | '/inbound/view-settings'
    | '/root-transfer'
    | '/sso/clients'
    | '/credential-health'
    | '/rotation-tasks';
  paths?: readonly string[];
  icon: LucideIcon;
  exact?: boolean;
  /** Se llama al activar el enlace; el menú lo usa para plegarse en móvil. */
  onNavigate: () => void;
  children: ReactNode;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const active = exact === true ? pathname === to : paths.some((path) => isWithin(pathname, path));
  return (
    <li>
      <Link
        to={to}
        className={navItemClass}
        activeOptions={{ exact: exact === true }}
        aria-current={active ? 'page' : undefined}
        onClick={onNavigate}
      >
        <span aria-hidden="true" className={navItemIconClass}>
          <Icon className="size-5" />
        </span>
        {children}
      </Link>
    </li>
  );
}

const ACCOUNTS_PATHS = ['/accounts', '/vault'] as const;

/** Rango máximo (número) que ve el enlace de la transferencia de la Raíz: la Raíz y los Administradores. */
const MAX_RANK_TO_SEE_ROOT_TRANSFER = 1;

/** Marco de la app autenticada (ADR 0049): barra superior de cristal y menú lateral por grupos. */
export function AppLayout() {
  const { t } = useTranslation('common');
  const me = useMe();
  const canManageRoles = usePermission('role.manage');
  const canReadAllAudit = usePermission('audit.read_all');
  const canReadScopeAudit = usePermission('audit.read_scope');
  // Solo comodidad: el enlace se ofrece a quien puede leer la auditoría (toda o la de su ámbito).
  const canReadAudit = canReadAllAudit || canReadScopeAudit;
  // Solo comodidad: el enlace se ofrece a quien puede leer códigos; el servidor decide siempre.
  const canReadInboundCodes = usePermission('inbound.read_codes');
  // Solo comodidad: el enlace de configurar fuentes se ofrece con `inbound.configure`; el servidor decide.
  const canConfigureInbound = usePermission('inbound.configure');
  // Solo comodidad: el enlace de salud de credenciales se ofrece con `credential.view_health`; el servidor decide.
  const canViewCredentialHealth = usePermission('credential.view_health');
  // Solo comodidad: el enlace de tareas de rotación se ofrece con `rotation.manage`; el servidor decide.
  const canManageRotation = usePermission('rotation.manage');
  // Solo comodidad: el enlace de alertas de infraestructura se ofrece con `alerts.infra.manage`; el servidor decide.
  const canManageInfraAlerts = usePermission('alerts.infra.manage');
  // Solo comodidad: el enlace de avisos de seguridad se ofrece con `alerts.security.manage`; el servidor decide.
  const canManageSecurityAlerts = usePermission('alerts.security.manage');
  // Solo comodidad: el enlace de las aplicaciones SSO se ofrece con `sso.clients.manage`; el servidor decide.
  const canManageSsoClients = usePermission('sso.clients.manage');
  // Solo comodidad: la transferencia de la Raíz la ven la Raíz y los Administradores; el servidor decide.
  const canSeeRootTransfer = me !== undefined && me.user.rank <= MAX_RANK_TO_SEE_ROOT_TRANSFER;
  const { logout, pending } = useLogout();
  const sidebarState = useSidebarVisibility(me?.user.id);
  const sidebarVisible: boolean = sidebarState.visible;
  const closeSidebar: () => void = sidebarState.close;
  const showCatalog: boolean = import.meta.env.DEV;
  // El grupo Acceso se oculta entero cuando ninguno de sus enlaces aplica a la persona.
  const showAccessGroup: boolean =
    canManageRoles ||
    canManageInfraAlerts ||
    canManageSecurityAlerts ||
    canSeeRootTransfer ||
    canManageSsoClients ||
    canReadAudit ||
    showCatalog;

  return (
    <AppShell
      skipLinkLabel={t('nav.skipToContent')}
      sidebarHidden={!sidebarVisible}
      sidebarMode={sidebarState.narrow ? 'drawer' : 'inline'}
      onSidebarDismiss={closeSidebar}
      sidebarDrawerLabel={t('nav.label')}
      sidebarCloseLabel={t('nav.hideMenu')}
      header={
        <>
          <div className="flex items-center gap-2">
            <IconButton
              variant="ghost"
              size="md"
              label={sidebarVisible ? t('nav.hideMenu') : t('nav.showMenu')}
              icon={
                sidebarVisible ? (
                  <PanelLeftClose className="size-5" />
                ) : (
                  <PanelLeftOpen className="size-5" />
                )
              }
              aria-expanded={sidebarVisible}
              // En pantallas estrechas el panel no existe en el DOM mientras está cerrado.
              aria-controls={sidebarVisible || !sidebarState.narrow ? SIDEBAR_ID : undefined}
              onClick={sidebarState.toggle}
            />
            <span className="inline-flex items-center gap-2.5 font-heading text-lg font-semibold text-text">
              <BrandMark />
              {t('app.name')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeSwitcher />
            {me !== undefined ? (
              <UserMenu
                name={me.user.displayName}
                details={
                  <RankBadge rank={me.user.rank} label={t(`rank.${String(me.user.rank)}`)} />
                }
                actions={[
                  {
                    id: 'logout',
                    label: t('actions.logout'),
                    icon: <LogOut className="size-4" />,
                    pending,
                    onSelect: () => {
                      void logout();
                    },
                  },
                ]}
              />
            ) : null}
          </div>
        </>
      }
      sidebar={
        <nav aria-label={t('nav.label')} className="flex flex-col gap-5">
          <NavGroup label={t('nav.group.workspace')}>
            <NavLink onNavigate={closeSidebar} to="/" exact icon={House}>
              {t('nav.home')}
            </NavLink>
            <NavLink onNavigate={closeSidebar} to="/users" icon={Users}>
              {t('nav.users')}
            </NavLink>
            <NavLink onNavigate={closeSidebar} to="/groups" icon={UsersRound}>
              {t('nav.groups')}
            </NavLink>
            <NavLink onNavigate={closeSidebar} to="/sessions" icon={Monitor}>
              {t('nav.sessions')}
            </NavLink>
            <NavLink onNavigate={closeSidebar} to="/security" icon={ShieldCheck}>
              {t('nav.security')}
            </NavLink>
          </NavGroup>
          <NavGroup label={t('nav.group.vault')}>
            {/* La vista previa del diseño (/vault, solo en desarrollo) no tiene entrada propia. */}
            <NavLink
              onNavigate={closeSidebar}
              to="/accounts"
              paths={ACCOUNTS_PATHS}
              icon={KeyRound}
            >
              {t('nav.accounts')}
            </NavLink>
            <NavLink onNavigate={closeSidebar} to="/access-requests" icon={Clock}>
              {t('nav.accessRequests')}
            </NavLink>
            {canReadInboundCodes ? (
              <NavLink onNavigate={closeSidebar} to="/inbound" exact icon={Inbox}>
                {t('nav.inbound')}
              </NavLink>
            ) : null}
            {canConfigureInbound ? (
              <>
                <NavLink onNavigate={closeSidebar} to="/inbound/sources" icon={Layers}>
                  {t('nav.inboundSources')}
                </NavLink>
                <NavLink
                  onNavigate={closeSidebar}
                  to="/inbound/view-settings"
                  icon={SlidersHorizontal}
                >
                  {t('nav.inboundViewSettings')}
                </NavLink>
              </>
            ) : null}
            {canViewCredentialHealth ? (
              <NavLink onNavigate={closeSidebar} to="/credential-health" icon={AlertTriangle}>
                {t('nav.credentialHealth')}
              </NavLink>
            ) : null}
            {canManageRotation ? (
              <NavLink onNavigate={closeSidebar} to="/rotation-tasks" icon={RefreshCw}>
                {t('nav.rotationTasks')}
              </NavLink>
            ) : null}
          </NavGroup>
          {showAccessGroup ? (
            <NavGroup label={t('nav.group.access')}>
              {canManageRoles ? (
                <NavLink onNavigate={closeSidebar} to="/roles" icon={UserCog}>
                  {t('nav.roles')}
                </NavLink>
              ) : null}
              {canManageInfraAlerts ? (
                <NavLink onNavigate={closeSidebar} to="/alerts" icon={Bell}>
                  {t('nav.alerts')}
                </NavLink>
              ) : null}
              {canManageSecurityAlerts ? (
                <NavLink onNavigate={closeSidebar} to="/security-alerts" icon={ShieldAlert}>
                  {t('nav.securityAlerts')}
                </NavLink>
              ) : null}
              {canSeeRootTransfer ? (
                <NavLink onNavigate={closeSidebar} to="/root-transfer" icon={ArrowRightLeft}>
                  {t('nav.rootTransfer')}
                </NavLink>
              ) : null}
              {canManageSsoClients ? (
                <NavLink onNavigate={closeSidebar} to="/sso/clients" icon={KeyRound}>
                  {t('nav.ssoClients')}
                </NavLink>
              ) : null}
              {canReadAudit ? (
                <NavLink onNavigate={closeSidebar} to="/audit" icon={ScrollText}>
                  {t('nav.audit')}
                </NavLink>
              ) : null}
              {showCatalog ? (
                <NavLink onNavigate={closeSidebar} to="/catalog" icon={LayoutGrid}>
                  {t('nav.catalog')}
                </NavLink>
              ) : null}
            </NavGroup>
          ) : null}
        </nav>
      }
    >
      <Outlet />
    </AppShell>
  );
}
