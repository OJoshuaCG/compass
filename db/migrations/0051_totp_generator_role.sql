-- 0051: permisos del proceso que genera los códigos TOTP (COD-4, ADR 0053 opción B; encargo de la persona dueña,
-- chat del 2026-12-01).
--
-- Hasta ahora la API descifraba la semilla de un factor TOTP cada vez que una persona pedía un código. El ADR 0034
-- exige aislar ese generador antes de producción: un proceso aparte, con su propio rol de base de datos, que es el
-- único que descifra la semilla para EMITIR códigos. Si la API se compromete, ya no tiene en el camino de uso diario
-- ni la semilla ni la llave que la abre (registrar, confirmar y exportar siguen pasando por la API: riesgo residual
-- aceptado, ADR 0053 punto 7).
--
-- Rol `iam_totp_generator` (lo crea el paso `bootstrap`, `db/src/bootstrap.ts`, con una conexión de administración;
-- sin él esta migración falla a propósito, igual que 0025 con el rol del worker de correo):
--  * Sin BYPASSRLS, sin ser dueño de nada, sin DDL y sin ninguna escritura.
--  * `select` solo de las columnas que necesita de `credential_secrets` (para localizar la versión vigente y
--    descifrarla) y de `data_keys` (el material envuelto de la llave de datos; el KMS la abre).
--  * Una política RESTRICTIVA sobre `credential_secrets` lo limita a la versión VIGENTE del campo `totp_uri`: no
--    puede leer contraseñas, usuarios, códigos de recuperación ni versiones anteriores, aunque conozca los ids. Se
--    suma (AND) al aislamiento por organización de 0005, que ya aplica a todos los roles.
--  * Nada más: no ve usuarios, cuentas, credenciales, auditoría ni sesiones. Decide la API, que autoriza y audita
--    antes de pedirle un código.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'iam_totp_generator') then
    raise exception 'missing database role: iam_totp_generator. Run the bootstrap step (db/src/bootstrap.ts) with an admin connection first.';
  end if;
  if exists (select 1 from pg_roles where rolname = 'iam_totp_generator' and (rolbypassrls or rolsuper)) then
    raise exception 'iam_totp_generator must not have BYPASSRLS or SUPERUSER';
  end if;
end
$$;

grant select (organization_id, credential_id, field, version, ciphertext, nonce, dek_version, is_current)
  on credential_secrets to iam_totp_generator;
grant select (organization_id, version, wrapped_dek, kms_key_ref, status) on data_keys to iam_totp_generator;

create policy credential_secrets_totp_generator_only on credential_secrets
  as restrictive for select to iam_totp_generator
  using (field = 'totp_uri' and is_current);
