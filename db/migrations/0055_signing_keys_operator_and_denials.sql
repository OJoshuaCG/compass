-- 0055: la API ya no puede rotar ni retirar claves de firma OIDC, y las negaciones de plataforma se auditan
-- (COD-27, antes DEC-16 a y c; decisión de la persona dueña, chat del 2026-12-04).
--
-- Hasta ahora `iam_app` (la API) podía ejecutar `auth.add_oidc_signing_key` y `auth.retire_oidc_signing_key` con
-- cualquier `p_actor`: un fallo de la API permitía rotar o retirar claves dejando en la auditoría un operador
-- inventado. La API solo necesita crear la PRIMERA clave al arrancar, así que:
--  * `auth.add_initial_oidc_signing_key` (4 argumentos) es lo único que `iam_app` puede ejecutar para escribir: el
--    actor queda fijo en `system:api-process` y se niega si ya hay una clave activa.
--  * Las funciones con `p_actor` (alta, retiro y registro de negaciones) pasan a `iam_migrator`, el rol que ya usa
--    operaciones para sus comandos (`MIGRATION_DATABASE_URL`, como `audit-partitions`). Es un rol más, no uno nuevo:
--    en un sistema interno basta con que el comando use el rol de operaciones y no el de la aplicación.
--
-- Negaciones: retirar la última clave activa o una clave inexistente o ya retirada deja una fila
-- `oidc_signing_key.retire_denied`. Se escribe con una función aparte porque la negación de la última clave es una
-- excepción que revierte su propia transacción: la fila no podría vivir dentro de `auth.retire_oidc_signing_key`.

alter table platform_audit_events drop constraint platform_audit_events_event_type_check;
alter table platform_audit_events add constraint platform_audit_events_event_type_check
  check (event_type in ('oidc_signing_key.added', 'oidc_signing_key.retired', 'oidc_signing_key.retire_denied'));
comment on column platform_audit_events.event_type is
  'Qué ocurrió. Cada tipo nuevo exige una migración que amplíe el CHECK. `retire_denied` lleva en `details.reason` el motivo: last_active_key o not_active_or_unknown.';

-- Parámetros: la clave ya cifrada, igual que `auth.add_oidc_signing_key`; no recibe actor.
-- Efectos: inserta la clave y su fila de auditoría con actor fijo `system:api-process`, ambas o ninguna. Se niega
-- (SQLSTATE 55000) si ya hay una clave activa: rotar le toca al operador.
create function auth.add_initial_oidc_signing_key(
  p_kid text,
  p_alg text,
  p_public_jwk jsonb,
  p_private_jwk_ciphertext bytea
)
  returns void
  language plpgsql volatile security definer
  set search_path = pg_catalog
as $$
begin
  if exists (select 1 from public.oidc_signing_keys where status = 'active') then
    raise exception 'An active signing key already exists' using errcode = '55000';
  end if;
  insert into public.oidc_signing_keys (kid, alg, public_jwk, private_jwk_ciphertext)
  values (p_kid, p_alg, p_public_jwk, p_private_jwk_ciphertext);
  insert into public.platform_audit_events (event_type, subject, details, actor)
  values ('oidc_signing_key.added', p_kid, jsonb_build_object('alg', p_alg), 'system:api-process');
end
$$;

-- Parámetros: p_kid la clave sobre la que se negó el retiro (se recorta a 128 caracteres), p_reason el motivo y
-- p_actor quien lo intentó. Solo inserta la fila de auditoría.
create function auth.record_oidc_signing_key_denial(p_kid text, p_reason text, p_actor text)
  returns void
  language plpgsql volatile security definer
  set search_path = pg_catalog
as $$
begin
  -- 22023 = invalid_parameter_value: solo los dos motivos que documenta la columna `event_type`.
  if p_reason is null or p_reason not in ('last_active_key', 'not_active_or_unknown') then
    raise exception 'Unknown denial reason' using errcode = '22023';
  end if;
  insert into public.platform_audit_events (event_type, subject, details, actor)
  values (
    'oidc_signing_key.retire_denied',
    left(p_kid, 128),
    jsonb_build_object('reason', p_reason),
    p_actor
  );
end
$$;

alter function auth.add_initial_oidc_signing_key(text, text, jsonb, bytea) owner to iam_auth_reader;
alter function auth.record_oidc_signing_key_denial(text, text, text) owner to iam_auth_reader;

revoke all on function auth.add_initial_oidc_signing_key(text, text, jsonb, bytea) from public;
revoke all on function auth.record_oidc_signing_key_denial(text, text, text) from public;

-- La API: lee las claves activas y crea la inicial. Nada más.
revoke execute on function auth.add_oidc_signing_key(text, text, jsonb, bytea, text) from iam_app;
revoke execute on function auth.retire_oidc_signing_key(text, text) from iam_app;
grant execute on function auth.add_initial_oidc_signing_key(text, text, jsonb, bytea) to iam_app;

-- El comando de operación (`signing-keys`).
grant execute on function auth.list_oidc_signing_keys() to iam_migrator;
grant execute on function auth.add_oidc_signing_key(text, text, jsonb, bytea, text) to iam_migrator;
grant execute on function auth.retire_oidc_signing_key(text, text) to iam_migrator;
grant execute on function auth.record_oidc_signing_key_denial(text, text, text) to iam_migrator;
