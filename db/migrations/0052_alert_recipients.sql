-- 0052: destinatarios de los avisos de seguridad por Telegram (COD-25; ADR 0047).
--
-- Cada persona con permiso de administrar el canal de seguridad vincula su PROPIO chat de Telegram: abre el bot
-- y le manda un código de un solo uso. Nadie puede apuntar los avisos a un chat que su dueña no confirmó.
-- Una fila por persona y organización; `event_codes` es lo que quiere recibir (todos a la vez, sin escalamiento).
--
-- Decisiones:
--  * El identificador de chat es un dato personal: solo existe mientras la persona está vinculada. Al darse de
--    baja (o al quitarla otra persona) se borra del registro, pero la fila se conserva para que la auditoría
--    siga apuntando a algo que existe. Por eso no hay DELETE.
--  * Del código de vinculación solo se guarda su huella (SHA-256): quien lea la base no puede vincular un chat.
--    Caduca y se consume al usarse.
--  * Un chat solo puede estar vinculado a una persona por organización.
--  * Qué eventos acepta `event_codes` lo valida la base con la misma lista cerrada del dominio; agregar un evento
--    nuevo exige una migración.
create table alert_recipients (
  id               uuid primary key default uuid_generate_v7(),
  organization_id  uuid not null references organizations (id),
  user_id          uuid not null,
  -- pending: esperando que la persona mande el código al bot; linked: chat confirmado; unlinked: se dio de baja.
  status           text not null check (status in ('pending', 'linked', 'unlinked')),
  chat_id          text check (chat_id is null or chat_id ~ '^-?[0-9]{1,20}$'),
  link_code_hash   bytea check (link_code_hash is null or octet_length(link_code_hash) = 32),
  link_expires_at  timestamptz,
  event_codes      text[] not null default array[
    'emergency_access_granted', 'totp_exported', 'root_transfer', 'emergency_code_used', 'reveal_limit_exceeded'
  ] check (
    event_codes <@ array[
      'emergency_access_granted', 'totp_exported', 'root_transfer', 'emergency_code_used', 'reveal_limit_exceeded'
    ]
  ),
  linked_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, user_id),
  constraint alert_recipients_chat_matches_status check ((status = 'linked') = (chat_id is not null)),
  -- La huella y la caducidad existen juntas y solo mientras se espera el código: un código usado no queda en la fila.
  constraint alert_recipients_code_matches_status check (
    (status = 'pending') = (link_code_hash is not null)
    and (status = 'pending') = (link_expires_at is not null)
  ),
  foreign key (organization_id, user_id) references users (organization_id, id)
);
comment on table alert_recipients is
  'Personas que reciben los avisos de seguridad por Telegram, cada una con su propio chat confirmado (ADR 0047).';
comment on column alert_recipients.chat_id is 'Dato personal: existe solo mientras status = linked y nunca se registra.';
comment on column alert_recipients.link_code_hash is 'SHA-256 del código de vinculación de un solo uso; nulo salvo en pending.';
comment on column alert_recipients.event_codes is 'Eventos críticos que esta persona quiere recibir; subconjunto de la lista cerrada.';

-- Un chat, una persona por organización. Sirve también de índice por organización.
create unique index alert_recipients_one_user_per_chat
  on alert_recipients (organization_id, chat_id) where status = 'linked';
-- Búsqueda del código que llega al bot: por organización y huella, solo entre los pendientes.
create index alert_recipients_pending_code
  on alert_recipients (organization_id, link_code_hash) where status = 'pending';
create trigger alert_recipients_touch before update on alert_recipients
  for each row execute function touch_updated_at();

alter table alert_recipients enable row level security;
alter table alert_recipients force row level security;
create policy alert_recipients_tenant_isolation on alert_recipients for all
  using (organization_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organization_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Sin DELETE ni TRUNCATE. Sin `organization_id` ni `user_id` en el UPDATE: la fila no cambia de dueña.
grant select, insert, update (status, chat_id, link_code_hash, link_expires_at, event_codes, linked_at, updated_at)
  on alert_recipients to iam_app;
