-- 0050: permiso para restablecer los factores de una persona que perdió todo (COD-15, AU-13 de
-- `docs/business/authentication.md`; encargo de la persona dueña, chat del 2026-12-01).
--
-- Un permiso nuevo en el catálogo de la base:
--   user.reset_factors -> techo 2  Restablecer los factores (app de autenticación, llaves de acceso y códigos de
--                                  recuperación) de una persona de su subárbol: su responsable o la Raíz. La API exige
--                                  reautenticación reciente, un motivo escrito y deja un evento crítico.
--
-- El disparador de techos (0015) trata como violación un permiso que `permission_rank_ceiling()` no conoce (falla
-- cerrado), así que sin esta migración ningún rol con el permiso nuevo podría asignarse a nadie. No agrega tablas.
--
-- Qué hace:
--  1. Redefine `permission_rank_ceiling()` con UNA línea nueva. `create or replace` conserva dueño, `revoke` y `grant`;
--     las demás líneas son idénticas a las de 0043. `permission-ceiling-sync.test.ts` compara la última definición
--     con `PERMISSION_CEILING`.
--  2. Concede el permiso a los roles de SISTEMA vivos que ya tienen `user.deactivate` (Raíz, Administrador y Líder:
--     los rangos que llegan al techo 2), para que `sync-system-roles` no encuentre nada por cambiar después.
--
-- Qué NO hace, a propósito: no toca roles personalizados (nunca reciben un permiso sin una concesión explícita de una
-- persona), ni roles archivados, ni filas de `user_roles`; no escribe auditoría (`audit_events` es una cadena de hashes
-- por organización a la que solo agrega la aplicación): queda rastro en esta migración y en la columna `version` de cada
-- rol, que sube en uno.
--
-- RLS: `roles` tiene FORCE ROW LEVEL SECURITY y el migrador no es superusuario ni omite RLS, así que sin
-- `app.org_id` un UPDATE tocaría cero filas. Mismo patrón que 0023 y 0043: se levanta FORCE y se restaura dentro de
-- esta misma transacción (el ejecutor aplica cada archivo en una), así que nunca queda apagado.

create or replace function permission_rank_ceiling(permission text)
  returns smallint
  language sql immutable parallel safe
  set search_path = pg_catalog
as $$
  -- NULL para un permiso desconocido: el disparador de 0015 lo trata como violación.
  select case permission
    when 'org.settings' then 0
    when 'role.manage' then 1
    when 'platform.manage' then 1
    when 'vault.inventory.read' then 1
    when 'vault.emergency_access' then 1
    when 'audit.read_all' then 1
    when 'sso.clients.manage' then 1
    when 'user.invite' then 2
    when 'user.invite_link' then 2
    when 'user.update' then 2
    when 'user.change_rank' then 1
    when 'user.transfer' then 2
    when 'user.deactivate' then 2
    when 'user.reset_factors' then 2
    when 'role.assign' then 2
    when 'group.create' then 2
    when 'group.manage_members' then 2
    when 'account.create' then 3
    when 'account.update' then 3
    when 'account.archive' then 2
    when 'credential.create' then 3
    when 'credential.update' then 3
    when 'credential.restore_version' then 3
    when 'credential.reveal_password' then 3
    when 'credential.use_totp' then 3
    when 'credential.export_totp' then 2
    when 'credential.view_health' then 2
    when 'share.manage' then 3
    when 'access_request.approve' then 2
    when 'rotation.manage' then 2
    when 'audit.read_scope' then 2
    when 'inbound.read_codes' then 3
    when 'inbound.configure' then 2
    when 'inbound.reveal_reset' then 1
    when 'inbound.delete_mail' then 2
    when 'alerts.infra.manage' then 0
    when 'alerts.security.manage' then 1
  end::smallint
$$;

-- Idempotente: la última condición hace que una segunda corrida (o un rol ya sincronizado) no cambie nada.
alter table roles no force row level security;

update roles
   set permissions = array_append(permissions, 'user.reset_factors'),
       version = version + 1
 where is_system
   and archived_at is null
   and 'user.deactivate' = any (permissions)
   and not ('user.reset_factors' = any (permissions));

alter table roles force row level security;
