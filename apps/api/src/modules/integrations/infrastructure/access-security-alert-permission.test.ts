/**
 * SENSIBLE (ruta protegida: autorización). Esta prueba la debe revisar una persona.
 * El permiso de recibir avisos de seguridad se decide con el motor de acceso: roles vigentes recortados por el
 * techo de rango de la persona.
 */
import { describe, expect, it } from 'vitest';

import type { Permission } from '@iam/contracts';

import type { Rank, UserId } from '../../../shared/kernel/index.js';
import { AccessSecurityAlertPermission } from './access-security-alert-permission.js';

const USER_ID = 'user-1' as UserId;
const ADMINISTRATOR = 1 as Rank;
const OPERATOR = 3 as Rank;

const checkWith = (...roles: Permission[][]) =>
  new AccessSecurityAlertPermission({ rolePermissionsOf: () => Promise.resolve(roles) });

describe('AccessSecurityAlertPermission', () => {
  it('conserva el permiso quien lo tiene en alguno de sus roles y su rango lo permite', async () => {
    const check = checkWith(['audit.read_scope'], ['alerts.security.manage']);

    expect(await check.holdsPermission(USER_ID, ADMINISTRATOR)).toBe(true);
  });

  it('lo pierde quien ya no lo tiene en ningún rol', async () => {
    const check = checkWith(['audit.read_scope'], []);

    expect(await check.holdsPermission(USER_ID, ADMINISTRATOR)).toBe(false);
  });

  it('lo pierde quien lo tiene en un rol pero su rango quedó por debajo del techo', async () => {
    const check = checkWith(['alerts.security.manage']);

    expect(await check.holdsPermission(USER_ID, OPERATOR)).toBe(false);
  });
});
