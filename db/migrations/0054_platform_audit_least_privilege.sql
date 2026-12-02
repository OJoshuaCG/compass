-- 0054: mínimo privilegio sobre `platform_audit_events` (PRB-6, hallazgo de los jueces ciegos de la 0047).
--
-- La 0047 le dio a `iam_auth_reader` `select` sobre toda la tabla y `insert` a nivel de tabla. Las dos funciones
-- `auth.add_oidc_signing_key` y `auth.retire_oidc_signing_key` solo insertan (`insert ... select from added/retired`,
-- sin `returning` sobre esta tabla): leer la auditoría de plataforma no hace falta y una función futura o una
-- escalada a ese rol podría leerla entera. El `insert` a nivel de tabla además permitía fijar `id` y `occurred_at`,
-- que la 0047 documenta como no falsificables por el cliente.
--
-- Queda solo `insert` de las columnas de contenido (`event_type`, `subject`, `details`, `actor`); `id` y
-- `occurred_at` se llenan por omisión. No cambia ninguna función ni ninguna política de inserción.
drop policy platform_audit_events_reader_select on platform_audit_events;
revoke select on platform_audit_events from iam_auth_reader;
revoke insert on platform_audit_events from iam_auth_reader;
grant insert (event_type, subject, details, actor) on platform_audit_events to iam_auth_reader;
