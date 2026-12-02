-- 0053: borrar el chat vinculado de quien deja de poder recibir avisos de seguridad (COD-26; ADR 0047).
--
-- El identificador de chat de Telegram es un dato personal y solo debe existir mientras la persona puede recibir
-- los avisos. Hoy lo borra la baja propia, pero quien se desactiva (o baja de Administrador) ya no puede darse de
-- baja ni la lista la muestra. Este disparador cierra el hueco en la base, para que ningún camino de desactivación
-- o de cambio de rango lo olvide: al pasar `users.status` a `deactivated` o `invited` (la recuperación de la Raíz
-- la deja `invited` hasta que vuelva a entrar: el chat se vinculó con una sesión que pudo estar comprometida) o
-- `users.rank` por debajo de Administrador (rango 1), su fila de `alert_recipients` queda `unlinked` sin chat, sin huella y sin caducidad.
--
-- Decisiones:
--  * Corre con los privilegios de quien actualiza `users` (la API) y bajo su aislamiento por filas: solo toca la
--    fila de esa persona en esa organización. No hay SECURITY DEFINER.
--  * Una suspensión NO borra el chat: es temporal y el envío ya ignora a quien no está activo.
--  * Quien conserva el rango pero pierde el permiso por un cambio de roles no se detecta aquí (el permiso no se
--    calcula en SQL); el envío lo comprueba con el motor de acceso y la persona puede darse de baja ella misma.
--  * La baja queda cubierta por la auditoría de la desactivación o del cambio de rango; no escribe un evento propio.
create function alert_recipients_release_chat() returns trigger
language plpgsql
as $$
begin
  update alert_recipients
     set status = 'unlinked',
         chat_id = null,
         link_code_hash = null,
         link_expires_at = null,
         linked_at = null
   where organization_id = new.organization_id
     and user_id = new.id
     and status <> 'unlinked';
  return new;
end;
$$;

create trigger users_release_alert_chat
  after update of status, rank on users
  for each row
  when (new.status in ('deactivated', 'invited') or new.rank > 1)
  execute function alert_recipients_release_chat();
