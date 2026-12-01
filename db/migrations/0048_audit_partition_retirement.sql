-- 0048: retiro seguro de las particiones antiguas de audit_events, ETAPA 1 (ADR 0024; TODO COD-9).
--
-- La auditoría conserva 6 meses en línea y el resto debe salir a un archivo inmutable (decisión del dueño,
-- 2026-10-28), pero nadie puede borrar filas: lo único permitido es separar y eliminar una partición ENTERA
-- (DDL, no DELETE). Esta migración construye, del lado de la base y sin ninguna ruta para la aplicación,
-- todo lo que hace seguro ese retiro:
--
--   1. `audit_chain_checkpoints`: el punto de control por organización (`seq` y `hash` del último evento retirado).
--      El disparador de encadenado y `audit_verify_chain()` aprenden a arrancar desde él, así una organización
--      nunca reinicia su cadena en 1 ni la verificación diaria dice «rota» por faltar el génesis.
--   2. `audit_partition_lifecycle`: bitácora de solo agregar del ciclo de vida de cada partición (exportada,
--      separada, eliminada). Es lo que las guardas consultan y lo que deja rastro de quién hizo qué.
--   3. Funciones de retiro con TODAS las guardas del ADR 0024: solo se separa la partición más antigua, con más de
--      6 meses completos, con una exportación verificada registrada cuyo contenido sigue siendo idéntico, con un ancla
--      del ADR 0042 que cubra el último evento de cada organización, y nunca si contiene el último evento de
--      alguna organización, y cuyo empalme con el punto de control anterior es exacto. Eliminarla exige además 30 días
--      de espera tras separarla. Mientras tanto `alter table ... attach partition` la devuelve y la función puede
--      volver a separarla (la espera vuelve a contar); los puntos de control que ya dejó siguen siendo ciertos.
--
-- El verificador del ancla (`verify-audit-anchors`) NO usa los puntos de control: los escribe quien administra la base y
-- no prueban que el retiro fue legítimo. Hasta la etapa 2 (que comprueba la exportación en el archivo inmutable) un
-- evento retirado sigue contando como perdido, que es lo seguro.
--
-- Las funciones solo las puede ejecutar el dueño: ni `iam_app` ni el rol de archivado (que no existe todavía) tienen
-- acceso. La exportación al archivo inmutable, el rol `iam_audit_archiver` y la política de lectura que necesita son
-- la ETAPA 2 y esperan la decisión de dónde vive el archivo (ADR 0024, pregunta 4). Sin una exportación registrada,
-- ninguna guarda se cumple: esta migración no puede retirar nada por sí sola.
--
-- Tablas sin organización: `audit_partition_lifecycle` es la tercera tabla de la base sin organización (junto con
-- `oidc_signing_keys` y `platform_audit_events`), por la misma razón: una partición abarca a todas las
-- organizaciones. Se sustituye el aislamiento por filas por dos cosas: `iam_app` no tiene ningún privilegio sobre
-- ella y es de solo agregar (un disparador lo impide incluso al dueño, aunque quien administra la base podría
-- desactivarlo: es la misma protección por capas que `audit_events`, no una garantía contra el dueño).
--
-- Este archivo reemplaza dos funciones protegidas (`audit_events_chain` y `audit_verify_chain`, de la 0006): el
-- cuerpo solo agrega el arranque desde el punto de control; todo lo demás es idéntico.

-- 1. Puntos de control -------------------------------------------------------------------------------------------
create table audit_chain_checkpoints (
  organization_id   uuid not null references organizations (id),
  -- `seq` y `hash` del último evento de la organización que ya salió de la base (el siguiente lo tiene como prev_hash).
  seq               bigint not null check (seq >= 1),
  hash              bytea not null check (octet_length(hash) = 32),
  retired_partition text not null check (retired_partition ~ '^audit_events_(p[0-9]{6}|legacy)$'),
  created_at        timestamptz not null default now(),
  -- También es el índice por organización: toda consulta empieza por ella.
  primary key (organization_id, seq)
);
comment on table audit_chain_checkpoints is
  'Último evento de cada organización que salió de la base con su partición (ADR 0024). Solo se agrega, y solo lo escribe la función de retiro. La cadena en línea arranca desde aquí.';

alter table audit_chain_checkpoints enable row level security;
alter table audit_chain_checkpoints force row level security;
create policy audit_chain_checkpoints_tenant_isolation on audit_chain_checkpoints for all
  using (organization_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organization_id = nullif(current_setting('app.org_id', true), '')::uuid);
-- `iam_app` solo lee (el disparador de encadenado y la verificación corren con su rol); escribe únicamente la función
-- de retiro, que corre como dueño.
grant select on audit_chain_checkpoints to iam_app;

create function audit_lifecycle_reject_change() returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  raise exception '% is append-only (% rejected)', tg_table_name, tg_op using errcode = '42501';
end
$$;
create trigger audit_chain_checkpoints_no_update_delete before update or delete on audit_chain_checkpoints
  for each row execute function audit_lifecycle_reject_change();
create trigger audit_chain_checkpoints_no_truncate before truncate on audit_chain_checkpoints
  for each statement execute function audit_lifecycle_reject_change();
revoke update, delete, truncate on audit_chain_checkpoints from iam_app;
revoke update, delete, truncate on audit_chain_checkpoints from public;
revoke update, delete, truncate on audit_chain_checkpoints from current_user;

-- 2. Bitácora del ciclo de vida de las particiones ----------------------------------------------------------------
create table audit_partition_lifecycle (
  id             uuid primary key default uuid_generate_v7(),
  partition_name text not null check (partition_name ~ '^audit_events_(p[0-9]{6}|legacy)$'),
  event          text not null check (event in ('exported', 'detached', 'dropped')),
  details        jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor          text not null check (char_length(actor) between 1 and 200),
  occurred_at    timestamptz not null default now()
);
-- La exportación y la eliminación ocurren una sola vez por partición. Separar puede repetirse: si se vuelve a
-- adjuntar durante la espera y se separa otra vez, cada vez queda su fila y la espera cuenta desde la última.
create unique index audit_partition_lifecycle_once on audit_partition_lifecycle (partition_name, event)
  where event in ('exported', 'dropped');
comment on table audit_partition_lifecycle is
  'Ciclo de vida de cada partición de audit_events: exportada (con la huella y el resumen verificados), separada y eliminada. Sin organización por diseño (una partición abarca a todas). Solo se agrega.';
comment on column audit_partition_lifecycle.details is
  'exported: objectKey, objectSha256, rowCount, organizations (resumen por organización), formatVersion. detached: cuántos puntos de control se crearon. Nunca contenido de eventos.';

create trigger audit_partition_lifecycle_no_update_delete before update or delete on audit_partition_lifecycle
  for each row execute function audit_lifecycle_reject_change();
create trigger audit_partition_lifecycle_no_truncate before truncate on audit_partition_lifecycle
  for each statement execute function audit_lifecycle_reject_change();
revoke all on audit_partition_lifecycle from public;
revoke all on audit_partition_lifecycle from iam_app;
revoke update, delete, truncate on audit_partition_lifecycle from current_user;

-- 3. El encadenado y la verificación arrancan desde el punto de control ---------------------------------------------
-- Igual que en la 0006, salvo el bloque marcado: si la organización no tiene eventos en línea pero sí un punto de
-- control, el siguiente evento continúa desde él en vez de empezar en 1 con el génesis. La función de retiro nunca
-- deja a una organización sin eventos en línea, así que esto es la segunda barrera (ADR 0024, riesgo de cadena 1).
create or replace function audit_events_chain() returns trigger
  language plpgsql
  set search_path = pg_catalog, public
as $$
declare
  v_prev_hash bytea;
  v_prev_seq  bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('audit_events:' || new.organization_id::text, 0));

  select e.hash, e.seq into v_prev_hash, v_prev_seq
  from public.audit_events e
  where e.organization_id = new.organization_id
  order by e.seq desc
  limit 1;

  if v_prev_seq is null then
    select c.hash, c.seq into v_prev_hash, v_prev_seq
    from public.audit_chain_checkpoints c
    where c.organization_id = new.organization_id
    order by c.seq desc
    limit 1;
  end if;

  new.seq        := coalesce(v_prev_seq, 0) + 1;
  -- Genesis: 32 zero bytes.
  new.prev_hash  := coalesce(v_prev_hash, decode(repeat('00', 32), 'hex'));
  new.created_at := clock_timestamp();
  new.hash       := public.audit_event_hash(
    new.prev_hash, new.organization_id, new.seq, new.id, new.created_at, new.actor_id,
    new.action, new.target_type, new.target_id, new.outcome, new.reason_code, new.ip,
    new.request_id, new.metadata
  );
  return new;
end
$$;

-- Igual que en la 0006, salvo que el primer evento en línea se compara con el punto de control cuyo `seq` es el
-- anterior (si existe) en lugar de exigir `seq = 1` y el génesis.
create or replace function audit_verify_chain() returns bigint
  language sql stable
  set search_path = pg_catalog, public
as $$
  with current_org as (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ), first_online as (
    select min(e.seq) as seq
    from public.audit_events e, current_org o
    where e.organization_id = o.id
  ), start_point as (
    select c.seq, c.hash
    from public.audit_chain_checkpoints c, current_org o, first_online f
    where c.organization_id = o.id and c.seq = f.seq - 1
  )
  select min(t.seq)
  from (
    select
      e.seq, e.prev_hash, e.hash,
      lag(e.hash) over w as expected_prev_hash,
      lag(e.seq)  over w as expected_prev_seq,
      public.audit_event_hash(
        e.prev_hash, e.organization_id, e.seq, e.id, e.created_at, e.actor_id, e.action,
        e.target_type, e.target_id, e.outcome, e.reason_code, e.ip, e.request_id, e.metadata
      ) as recomputed
    from public.audit_events e, current_org o
    where e.organization_id = o.id
    window w as (order by e.seq)
  ) t
  where t.hash is distinct from t.recomputed
     or t.prev_hash is distinct from
          coalesce(t.expected_prev_hash, (select hash from start_point), decode(repeat('00', 32), 'hex'))
     or t.seq is distinct from coalesce(t.expected_prev_seq, (select seq from start_point), 0) + 1
$$;

-- 4. Ayudas internas ---------------------------------------------------------------------------------------------------
-- La función de retiro corre como dueño de la tabla y la tabla fuerza RLS incluso para el dueño: para leer una
-- partición completa recorre las organizaciones y fija `app.org_id` de cada una, igual que los trabajos de
-- mantenimiento. Para listarlas usa la función autorizada por la 0014.
grant execute on function auth.list_organization_ids() to current_user;

-- Fin del rango (`TO`) de una partición adjunta de audit_events, o NULL si el nombre no es una partición adjunta.
create function audit_partition_bound_end(p_partition text) returns timestamptz
  language sql stable
  set search_path = pg_catalog, public
as $$
  select (regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \(''([^'']+)''\)'))[1]::timestamptz
  from pg_class c
  join pg_inherits i on i.inhrelid = c.oid
  where i.inhparent = 'public.audit_events'::regclass
    and c.oid = to_regclass(format('public.%I', p_partition))
$$;
revoke all on function audit_partition_bound_end(text) from public;

-- Resumen por organización del contenido REAL de una partición: cuántas filas y el primer y el último eslabón. Es lo
-- que la exportación debe reproducir y lo que se vuelve a comprobar antes de separar y antes de eliminar.
create function audit_partition_summary(p_partition text) returns jsonb
  language plpgsql
  security definer
  set search_path = pg_catalog, public
as $$
declare
  v_previous text := current_setting('app.org_id', true);
  v_org      uuid;
  v_row      record;
  v_items    jsonb := '[]'::jsonb;
begin
  if p_partition !~ '^audit_events_(p[0-9]{6}|legacy)$' then
    raise exception 'partition name not allowed' using errcode = '22023';
  end if;
  for v_org in select organization_id from auth.list_organization_ids() loop
    perform set_config('app.org_id', v_org::text, true);
    execute format(
      'select count(*) as row_count,
              min(seq) as first_seq,
              (array_agg(encode(prev_hash, ''hex'') order by seq asc))[1] as first_prev_hash,
              max(seq) as last_seq,
              (array_agg(encode(hash, ''hex'') order by seq desc))[1] as last_hash
         from public.%I where organization_id = $1',
      p_partition) into v_row using v_org;
    if v_row.row_count > 0 then
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'organizationId', v_org,
        'rowCount', v_row.row_count,
        'firstSeq', v_row.first_seq,
        'firstPrevHash', v_row.first_prev_hash,
        'lastSeq', v_row.last_seq,
        'lastHash', v_row.last_hash
      ));
    end if;
  end loop;
  perform set_config('app.org_id', coalesce(v_previous, ''), true);
  return v_items;
end
$$;
revoke all on function audit_partition_summary(text) from public;

-- 5. Registrar la exportación verificada --------------------------------------------------------------------------------
-- La etapa 2 exporta la partición al archivo inmutable, la vuelve a leer y llama a esta función con lo que verificó. `p_now`
-- existe para ensayar «la partición ya cerró»; el envoltorio que se concederá siempre pasa `now()`. La
-- base comprueba que el resumen coincide con el contenido real (no confía en quien exporta) y que un ancla ya cubre el
-- último evento de cada organización.
create function audit_record_partition_export_as_of(
  p_partition      text,
  p_object_key     text,
  p_object_sha256  bytea,
  p_row_count      bigint,
  p_organizations  jsonb,
  p_format_version text,
  p_actor          text,
  p_now            timestamptz
) returns void
  language plpgsql
  security definer
  set search_path = pg_catalog, public
as $$
declare
  v_actual    jsonb;
  v_item      jsonb;
  v_previous  text := current_setting('app.org_id', true);
  v_total     bigint := 0;
begin
  if p_partition !~ '^audit_events_(p[0-9]{6}|legacy)$' then
    raise exception 'partition name not allowed' using errcode = '22023';
  end if;
  if p_now is null then
    raise exception 'p_now must not be null' using errcode = '22023';
  end if;
  if public.audit_partition_bound_end(p_partition) is null then
    raise exception 'not an attached partition of audit_events' using errcode = '55000';
  end if;
  -- Una partición que todavía puede recibir eventos no está completa: exportarla dejaría fuera lo que llegue después.
  if public.audit_partition_bound_end(p_partition) > p_now then
    raise exception 'the partition is still open' using errcode = '55000';
  end if;
  if p_object_sha256 is null or octet_length(p_object_sha256) <> 32 then
    raise exception 'object_sha256 must be 32 bytes' using errcode = '22023';
  end if;
  if p_object_key is null or char_length(p_object_key) not between 1 and 512 then
    raise exception 'object_key must have 1 to 512 characters' using errcode = '22023';
  end if;
  if p_format_version is null or char_length(p_format_version) not between 1 and 64 then
    raise exception 'format_version must have 1 to 64 characters' using errcode = '22023';
  end if;
  if p_actor is null or char_length(p_actor) not between 1 and 200 then
    raise exception 'actor must have 1 to 200 characters' using errcode = '22023';
  end if;

  v_actual := public.audit_partition_summary(p_partition);
  if p_organizations is distinct from v_actual then
    raise exception 'the export summary does not match the partition content' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(v_actual) loop
    v_total := v_total + (v_item ->> 'rowCount')::bigint;
  end loop;
  if p_row_count is distinct from v_total then
    raise exception 'row_count does not match the partition content' using errcode = '22023';
  end if;

  -- Un ancla ya publicada debe cubrir el último evento de cada organización en la partición (regla 5 del ADR 0042).
  for v_item in select value from jsonb_array_elements(v_actual) loop
    perform set_config('app.org_id', v_item ->> 'organizationId', true);
    if not exists (
      select 1 from public.audit_anchors a
      where a.organization_id = (v_item ->> 'organizationId')::uuid
        and a.anchored_seq >= (v_item ->> 'lastSeq')::bigint
    ) then
      raise exception 'no published anchor covers the last event of an organization' using errcode = '55000';
    end if;
  end loop;
  perform set_config('app.org_id', coalesce(v_previous, ''), true);

  insert into public.audit_partition_lifecycle (partition_name, event, details, actor)
  values (
    p_partition, 'exported',
    jsonb_build_object(
      'objectKey', p_object_key,
      'objectSha256', encode(p_object_sha256, 'hex'),
      'rowCount', v_total,
      'organizations', v_actual,
      'formatVersion', p_format_version
    ),
    p_actor
  );
end
$$;
revoke all on function audit_record_partition_export_as_of(text, text, bytea, bigint, jsonb, text, text, timestamptz)
  from public;

create function audit_record_partition_export(
  p_partition      text,
  p_object_key     text,
  p_object_sha256  bytea,
  p_row_count      bigint,
  p_organizations  jsonb,
  p_format_version text,
  p_actor          text
) returns void
  language sql
  security definer
  set search_path = pg_catalog, public
as $$
  select public.audit_record_partition_export_as_of(
    p_partition, p_object_key, p_object_sha256, p_row_count, p_organizations, p_format_version, p_actor, now())
$$;
revoke all on function audit_record_partition_export(text, text, bytea, bigint, jsonb, text, text) from public;

-- 6. Separar la partición ---------------------------------------------------------------------------------------------------
-- `p_now` existe para poder ensayar el margen de 6 meses; el envoltorio que se concederá a quien archive siempre pasa
-- `now()`. Esta variante la ejecuta solo el dueño.
create function audit_detach_partition_as_of(p_partition text, p_now timestamptz, p_actor text) returns jsonb
  language plpgsql
  security definer
  set search_path = pg_catalog, public
as $$
declare
  -- Meses completos en línea (decisión del dueño, 2026-10-28): se retira el mes entero cuando todo él los supera.
  c_online_months constant int := 6;
  v_previous  text := current_setting('app.org_id', true);
  v_bound_end timestamptz;
  v_oldest_end timestamptz;
  v_exported  jsonb;
  v_actual    jsonb;
  v_item      jsonb;
  v_org       uuid;
  v_last_seq  bigint;
  v_first_seq bigint;
  v_newest    bigint;
  v_checkpoint_seq  bigint;
  v_checkpoint_hash bytea;
  v_previous_lock   text := current_setting('lock_timeout');
  v_count     int := 0;
begin
  if p_now is null then
    raise exception 'p_now must not be null' using errcode = '22023';
  end if;
  if p_partition !~ '^audit_events_(p[0-9]{6}|legacy)$' then
    raise exception 'partition name not allowed' using errcode = '22023';
  end if;
  if p_actor is null or char_length(p_actor) not between 1 and 200 then
    raise exception 'actor must have 1 to 200 characters' using errcode = '22023';
  end if;
  v_bound_end := public.audit_partition_bound_end(p_partition);
  if v_bound_end is null then
    raise exception 'not an attached partition of audit_events' using errcode = '55000';
  end if;

  -- Solo la más antigua: retirar una del medio dejaría un hueco en la cadena en línea.
  select min(public.audit_partition_bound_end(c.relname)) into v_oldest_end
  from pg_inherits i join pg_class c on c.oid = i.inhrelid
  where i.inhparent = 'public.audit_events'::regclass;
  if v_bound_end <> v_oldest_end then
    raise exception 'only the oldest partition can be detached' using errcode = '55000';
  end if;

  -- El margen se cuenta en UTC, igual que las cotas de las particiones: no depende de la zona horaria de la sesión.
  if v_bound_end > ((p_now at time zone 'UTC') - make_interval(months => c_online_months)) at time zone 'UTC' then
    raise exception 'the partition is still inside the online window' using errcode = '55000';
  end if;

  select l.details into v_exported
  from public.audit_partition_lifecycle l
  where l.partition_name = p_partition and l.event = 'exported';
  if v_exported is null then
    raise exception 'there is no verified export of this partition' using errcode = '55000';
  end if;

  -- El contenido sigue siendo exactamente el que se exportó.
  v_actual := public.audit_partition_summary(p_partition);
  if v_actual is distinct from (v_exported -> 'organizations') then
    raise exception 'the partition content changed after it was exported' using errcode = '55000';
  end if;

  for v_item in select value from jsonb_array_elements(v_actual) loop
    v_org := (v_item ->> 'organizationId')::uuid;
    v_last_seq := (v_item ->> 'lastSeq')::bigint;
    perform set_config('app.org_id', v_org::text, true);
    -- Un ancla publicada cubre el último evento retirado de la organización.
    if not exists (
      select 1 from public.audit_anchors a
      where a.organization_id = v_org and a.anchored_seq >= v_last_seq
    ) then
      raise exception 'no published anchor covers the last event of an organization' using errcode = '55000';
    end if;
    -- El primer eslabón de la partición empalma con el punto de control anterior (o con el génesis si no hay) y no
    -- faltan filas dentro de ella: lo contrario es una cadena rota que, tras separar, ya no se vería desde la base.
    v_first_seq := (v_item ->> 'firstSeq')::bigint;
    select c.seq, c.hash into v_checkpoint_seq, v_checkpoint_hash
    from public.audit_chain_checkpoints c
    where c.organization_id = v_org and c.seq < v_first_seq
    order by c.seq desc
    limit 1;
    if v_first_seq <> coalesce(v_checkpoint_seq, 0) + 1
       or (v_item ->> 'firstPrevHash') <> encode(coalesce(v_checkpoint_hash, decode(repeat('00', 32), 'hex')), 'hex')
       or (v_item ->> 'rowCount')::bigint <> v_last_seq - v_first_seq + 1 then
      raise exception 'the partition does not continue the retired chain of an organization' using errcode = '55000';
    end if;
    -- Nunca el último evento de una organización: su cadena en línea quedaría vacía.
    select max(e.seq) into v_newest from public.audit_events e where e.organization_id = v_org;
    if v_newest <= v_last_seq then
      raise exception 'the partition holds the newest event of an organization' using errcode = '55000';
    end if;
  end loop;

  -- Un punto de control por organización con el último evento que sale; la cadena en línea arranca desde él.
  for v_item in select value from jsonb_array_elements(v_actual) loop
    perform set_config('app.org_id', v_item ->> 'organizationId', true);
    -- Si la partición ya se separó, se volvió a adjuntar y se separa otra vez, su punto de control ya existe: se
    -- conserva (es de solo agregar) siempre que diga lo mismo.
    if exists (
      select 1 from public.audit_chain_checkpoints c
      where c.organization_id = (v_item ->> 'organizationId')::uuid
        and c.seq = (v_item ->> 'lastSeq')::bigint
        and c.hash is distinct from decode(v_item ->> 'lastHash', 'hex')
    ) then
      raise exception 'an existing checkpoint contradicts the partition content' using errcode = '55000';
    end if;
    insert into public.audit_chain_checkpoints (organization_id, seq, hash, retired_partition)
    values (
      (v_item ->> 'organizationId')::uuid,
      (v_item ->> 'lastSeq')::bigint,
      decode(v_item ->> 'lastHash', 'hex'),
      p_partition
    )
    on conflict (organization_id, seq) do nothing;
    v_count := v_count + 1;
  end loop;
  perform set_config('app.org_id', coalesce(v_previous, ''), true);

  -- Separar toma un bloqueo exclusivo breve sobre audit_events: si no se obtiene pronto, falla en vez de detener la
  -- escritura de auditoría de todo el sistema (que falla cerrada).
  set local lock_timeout = '5s';
  execute format('alter table public.audit_events detach partition public.%I', p_partition);
  perform set_config('lock_timeout', v_previous_lock, true);

  insert into public.audit_partition_lifecycle (partition_name, event, details, actor)
  values (
    p_partition, 'detached',
    jsonb_build_object('checkpoints', v_count, 'asOf', p_now),
    p_actor
  );
  return jsonb_build_object('partition', p_partition, 'checkpoints', v_count);
end
$$;
revoke all on function audit_detach_partition_as_of(text, timestamptz, text) from public;

create function audit_detach_partition(p_partition text, p_actor text) returns jsonb
  language sql
  security definer
  set search_path = pg_catalog, public
as $$
  select public.audit_detach_partition_as_of(p_partition, now(), p_actor)
$$;
revoke all on function audit_detach_partition(text, text) from public;

-- 7. Eliminar la partición ya separada -------------------------------------------------------------------------------------
-- Es lo único que destruye datos. Exige que lleve separada al menos 30 días (mientras tanto, `alter table ... attach
-- partition` la devuelve) y que su contenido siga siendo el exportado.
create function audit_drop_detached_partition_as_of(p_partition text, p_now timestamptz, p_actor text) returns void
  language plpgsql
  security definer
  set search_path = pg_catalog, public
as $$
declare
  c_waiting_days constant int := 30;
  v_detached_at timestamptz;
  v_exported    jsonb;
begin
  if p_partition !~ '^audit_events_(p[0-9]{6}|legacy)$' then
    raise exception 'partition name not allowed' using errcode = '22023';
  end if;
  if p_now is null then
    raise exception 'p_now must not be null' using errcode = '22023';
  end if;
  if p_actor is null or char_length(p_actor) not between 1 and 200 then
    raise exception 'actor must have 1 to 200 characters' using errcode = '22023';
  end if;
  if public.audit_partition_bound_end(p_partition) is not null then
    raise exception 'the partition is still attached to audit_events' using errcode = '55000';
  end if;
  if to_regclass(format('public.%I', p_partition)) is null then
    raise exception 'the partition does not exist' using errcode = '55000';
  end if;

  -- La última separación: si se volvió a adjuntar y a separar, la espera cuenta desde esa.
  select max(l.occurred_at) into v_detached_at
  from public.audit_partition_lifecycle l
  where l.partition_name = p_partition and l.event = 'detached';
  if v_detached_at is null then
    raise exception 'the partition was not detached by the retirement function' using errcode = '55000';
  end if;
  if v_detached_at > ((p_now at time zone 'UTC') - make_interval(days => c_waiting_days)) at time zone 'UTC' then
    raise exception 'the waiting period after detaching has not ended' using errcode = '55000';
  end if;

  select l.details into v_exported
  from public.audit_partition_lifecycle l
  where l.partition_name = p_partition and l.event = 'exported';
  if v_exported is null
     or public.audit_partition_summary(p_partition) is distinct from (v_exported -> 'organizations') then
    raise exception 'the partition content differs from the verified export' using errcode = '55000';
  end if;

  execute format('drop table public.%I', p_partition);

  insert into public.audit_partition_lifecycle (partition_name, event, details, actor)
  values (p_partition, 'dropped', '{}'::jsonb, p_actor);
end
$$;
revoke all on function audit_drop_detached_partition_as_of(text, timestamptz, text) from public;

create function audit_drop_detached_partition(p_partition text, p_actor text) returns void
  language sql
  security definer
  set search_path = pg_catalog, public
as $$
  select public.audit_drop_detached_partition_as_of(p_partition, now(), p_actor)
$$;
revoke all on function audit_drop_detached_partition(text, text) from public;
