-- Migración 0049: la base se niega a retirar la última clave de firma OIDC (COD-11, seguimiento de L30 de
-- `odd/tasks/phase-2-oidc-sso.md`; encargo de la persona dueña, chat del 2026-12-01).
--
-- Antes la regla vivía solo en `SigningKeyService.retire`: leía las claves activas y decidía en memoria, así que dos
-- `retire` simultáneos de las dos únicas claves leían «hay dos» y las retiraban a las dos, dejando al emisor sin
-- poder firmar. Ahora la función `auth.retire_oidc_signing_key` bloquea las filas activas (en orden de `kid`, para
-- que dos retiros nunca se esperen en círculo) y cuenta dentro del bloqueo: el segundo retiro espera al primero,
-- vuelve a leer y ve una sola clave activa.
--
-- No cambia la firma, el dueño ni los privilegios de la función: `create or replace` los conserva. Se vuelven a
-- afirmar abajo para que la migración sea legible por sí sola.

create or replace function auth.retire_oidc_signing_key(p_kid text, p_actor text)
  returns boolean
  language plpgsql volatile security definer
  set search_path = pg_catalog
as $$
declare
  v_active_kids text[];
  v_was_retired boolean;
begin
  select array_agg(locked.kid)
    into v_active_kids
    from (
      select kid
        from public.oidc_signing_keys
       where status = 'active'
       order by kid
         for update
    ) as locked;

  if p_kid = any (coalesce(v_active_kids, array[]::text[])) and cardinality(v_active_kids) = 1 then
    -- 55000 = object_not_in_prerequisite_state: el almacén lo traduce a CRYPTO.LAST_SIGNING_KEY.
    raise exception 'The last active signing key cannot be retired' using errcode = '55000';
  end if;

  -- El retiro y su fila de auditoría ocurren en una sola sentencia: si el actor es nulo, la auditoría falla y la
  -- clave sigue activa.
  with retired as (
    update public.oidc_signing_keys
       set status = 'retired', retired_at = now()
     where kid = p_kid and status = 'active'
    returning kid, alg
  ),
  audited as (
    insert into public.platform_audit_events (event_type, subject, details, actor)
    select 'oidc_signing_key.retired', retired.kid, jsonb_build_object('alg', retired.alg), p_actor
    from retired
    returning 1
  )
  select exists (select 1 from audited) into v_was_retired;

  return v_was_retired;
end;
$$;

comment on function auth.retire_oidc_signing_key(text, text) is
  'Retira una clave de firma OIDC y audita el retiro. Devuelve false si no existía o ya estaba retirada. Se niega (SQLSTATE 55000) a retirar la última clave activa: bloquea las activas y cuenta dentro del bloqueo, así que dos retiros simultáneos no pueden dejar cero.';

alter function auth.retire_oidc_signing_key(text, text) owner to iam_auth_reader;
revoke all on function auth.retire_oidc_signing_key(text, text) from public;
grant execute on function auth.retire_oidc_signing_key(text, text) to iam_app;
