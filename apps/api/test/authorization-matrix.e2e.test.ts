/**
 * Matriz de autenticación por ruta (TODO D2).
 *
 * Falla si aparece un controlador o una ruta sin clasificar en `EXPECTED_ROUTES`, si la clasificación
 * del manifiesto no coincide con los decoradores reales (`@Public`, `@PartialSession`) o si una ruta
 * que exige sesión responde algo distinto de 401 sin cookie válida. Así, una ruta nueva no puede
 * quedar abierta por descuido: alguien tiene que declararla aquí, a la vista de la revisión.
 *
 * Alcance: solo comprueba la AUTENTICACIÓN a nivel de ruta. La autorización de cada acción la decide
 * el motor de acceso dentro del caso de uso y tiene sus propias pruebas de denegación.
 * Este manifiesto lo escribió el asistente: una persona debe revisarlo línea por línea (CLAUDE.md).
 */
import { randomUUID } from 'node:crypto';

import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { ALLOWS_PARTIAL_SESSION, IS_PUBLIC } from '../src/shared/http/http-decorators.js';
import { APP_ORIGIN, startEnvironment } from './support/e2e.js';
import type { E2eEnvironment } from './support/e2e.js';

type Access = 'public' | 'partial-session' | 'full-session';
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

const GLOBAL_PREFIX = '/api/v1';
const HTTP_UNAUTHENTICATED = 401;

/** Valores del enum `RequestMethod` de Nest, que es lo que guarda `METHOD_METADATA`. */
const METHOD_BY_NEST_CODE: Readonly<Record<number, Method>> = {
  0: 'GET',
  1: 'POST',
  2: 'PUT',
  3: 'DELETE',
  4: 'PATCH',
};

const EXPECTED_ROUTES: Readonly<Record<string, Access>> = {
  'GET /health/live': 'public',

  'POST /auth/login': 'public',
  'POST /auth/passkey/options': 'partial-session',
  'POST /auth/passkey/verify': 'partial-session',
  'POST /auth/password/change': 'partial-session',
  'POST /auth/mfa/verify': 'partial-session',
  'POST /auth/mfa/recovery': 'partial-session',
  'POST /auth/mfa/totp/enroll': 'partial-session',
  'POST /auth/mfa/totp/confirm': 'partial-session',
  'POST /auth/logout': 'partial-session',
  'POST /auth/reauth': 'full-session',
  'POST /auth/reauth/passkey/options': 'full-session',
  'POST /auth/reauth/passkey/verify': 'full-session',
  'GET /sso/clients': 'full-session',
  'POST /sso/clients': 'full-session',
  'POST /sso/clients/:id/rotate-secret': 'full-session',
  'POST /sso/clients/:id/disable': 'full-session',
  'POST /auth/sso-reauth': 'full-session',
  'POST /auth/sso-reauth/passkey/verify': 'full-session',

  'GET /me': 'full-session',
  'GET /me/passkeys': 'full-session',
  'POST /me/passkeys/registration/options': 'full-session',
  'POST /me/passkeys/registration/verify': 'full-session',
  'POST /me/passkeys/:id/revoke': 'full-session',
  'GET /me/sessions': 'full-session',
  'POST /me/sessions/:id/revoke': 'full-session',

  'GET /audit/events': 'full-session',
  'GET /rotation-tasks': 'full-session',
  'GET /audit/chain': 'full-session',
  'GET /users': 'full-session',
  'GET /users/managed': 'full-session',
  'POST /users/:id/suspend': 'full-session',
  'POST /users/:id/reactivate': 'full-session',
  'POST /users/:id/deactivate': 'full-session',
  'POST /users/:id/factors/reset': 'full-session',
  'GET /root-transfer': 'full-session',
  'POST /root-transfer': 'full-session',
  'POST /root-transfer/accept': 'full-session',
  'DELETE /root-transfer': 'full-session',
  'GET /groups': 'full-session',
  'POST /groups': 'full-session',
  'GET /groups/:groupId/members': 'full-session',
  'POST /groups/:groupId/members': 'full-session',
  'DELETE /groups/:groupId/members/:userId': 'full-session',
  'POST /users/:id/sessions/revoke': 'full-session',
  'POST /users/:id/rank': 'full-session',
  'POST /users/:id/manager': 'full-session',

  'GET /roles': 'full-session',
  'POST /roles': 'full-session',
  'PATCH /roles/:id': 'full-session',
  'POST /organization/data-key/rotate': 'full-session',
  'POST /roles/:id/archive': 'full-session',
  'GET /permissions': 'full-session',
  'GET /users/:id/roles': 'full-session',
  'POST /users/:id/roles': 'full-session',
  'POST /users/:id/special-permissions': 'full-session',

  'GET /platforms': 'full-session',
  'GET /accounts': 'full-session',
  'GET /accounts/tags': 'full-session',
  'GET /accounts/inventory': 'full-session',
  'GET /accounts/inventory/tags': 'full-session',
  'GET /account-views': 'full-session',
  'POST /account-views': 'full-session',
  'DELETE /account-views/:id': 'full-session',
  'GET /accounts/:id': 'full-session',
  'POST /accounts': 'full-session',
  'PATCH /accounts/:id': 'full-session',
  'POST /accounts/:id/archive': 'full-session',
  'GET /accounts/:accountId/credentials': 'full-session',
  'POST /accounts/:accountId/credentials': 'full-session',
  'GET /credentials/:id/history': 'full-session',
  'GET /accounts/:accountId/health': 'full-session',
  'GET /credential-health/groups/:groupId': 'full-session',
  'GET /credential-health/organization': 'full-session',
  'POST /credentials/:id/password': 'full-session',
  'POST /credentials/:id/versions/:version/restore': 'full-session',
  'POST /credentials/:id/username': 'full-session',
  'POST /credentials/:id/reveal': 'full-session',
  'GET /credentials/:id/totp': 'full-session',
  'GET /inbound/sources': 'full-session',
  'GET /inbound/configurable-views': 'full-session',
  'GET /inbound/templates': 'full-session',
  'POST /inbound/sources': 'full-session',
  'PATCH /inbound/sources/:sourceId': 'full-session',
  'POST /inbound/sources/:sourceId/archive': 'full-session',
  'GET /inbound/views': 'full-session',
  'POST /inbound/views': 'full-session',
  'PATCH /inbound/views/:viewId': 'full-session',
  'POST /inbound/views/:viewId/archive': 'full-session',
  'GET /inbound/sources/:sourceId/connection': 'full-session',
  'PUT /inbound/sources/:sourceId/connection': 'full-session',
  'GET /inbound/views/:viewId/codes': 'full-session',
  'GET /inbound/views/:viewId/history': 'full-session',
  'POST /inbound/views/:viewId/resets/reveal': 'full-session',
  'GET /inbound/receipts/:receiptId/mail-delete': 'full-session',
  'POST /inbound/receipts/:receiptId/mail-delete': 'full-session',
  'GET /inbound/receipts/:receiptId/mail-preview/:kind': 'full-session',
  'POST /inbound/receipts/:receiptId/mail-preview/:kind': 'full-session',
  'POST /inbound/receipts/:receiptId/mail-preview/:kind/read': 'full-session',
  'GET /inbound/views/:viewId/shares': 'full-session',
  'POST /inbound/views/:viewId/shares': 'full-session',
  'POST /inbound/views/:viewId/shares/:shareId/revoke': 'full-session',
  'POST /credentials/:id/totp': 'full-session',
  'POST /credentials/:id/totp/confirm': 'full-session',
  'POST /credentials/:id/totp/unlock': 'full-session',
  'POST /credentials/:id/totp/code': 'full-session',
  'POST /credentials/:id/totp/export': 'full-session',
  'POST /credentials/:id/totp/retire': 'full-session',
  'POST /credentials/import/preview': 'full-session',
  'POST /credentials/import': 'full-session',
  'GET /accounts/:accountId/shares': 'full-session',
  'POST /accounts/:accountId/shares': 'full-session',
  'POST /accounts/:accountId/shares/:shareId/revoke': 'full-session',
  'POST /accounts/:accountId/emergency-access': 'full-session',
  'GET /access-requests/mine': 'full-session',
  'GET /access-requests/pending': 'full-session',
  'POST /access-requests': 'full-session',
  'POST /access-requests/:requestId/approve': 'full-session',
  'POST /access-requests/:requestId/deny': 'full-session',
  'POST /access-requests/:requestId/cancel': 'full-session',

  'GET /invitations': 'full-session',
  'POST /invitations': 'full-session',
  'POST /invitations/:id/resend': 'full-session',
  'POST /invitations/with-link': 'full-session',
  'POST /invitations/:id/resend-with-link': 'full-session',
  'POST /invitations/preview': 'public',
  'POST /invitations/accept': 'public',

  'POST /setup': 'public',
  'GET /integrations/alert-settings': 'full-session',
  'PUT /integrations/alert-settings': 'full-session',
  'GET /integrations/telegram': 'full-session',
  'POST /integrations/telegram': 'full-session',
  'DELETE /integrations/telegram/:integrationId': 'full-session',
  'POST /integrations/telegram/:integrationId/test': 'full-session',
  'GET /integrations/smtp': 'full-session',
  'POST /integrations/smtp': 'full-session',
  'PUT /integrations/smtp/:settingsId': 'full-session',
  'PUT /integrations/smtp/:settingsId/password': 'full-session',
  'POST /integrations/smtp/:settingsId/test': 'full-session',
  'DELETE /integrations/smtp/:settingsId': 'full-session',
  'GET /integrations/security-recipients': 'full-session',
  'POST /integrations/security-recipients/link': 'full-session',
  'PUT /integrations/security-recipients/me/events': 'full-session',
  'DELETE /integrations/security-recipients/:userId': 'full-session',
  'PUT /integrations/telegram/:integrationId': 'full-session',
  'PUT /integrations/telegram/:integrationId/bot-token': 'full-session',
  'POST /integrations/smtp/verify': 'full-session',
};

interface DiscoveredRoute {
  readonly key: string;
  readonly method: Method;
  readonly path: string;
  readonly access: Access;
}

function joinPath(...segments: readonly string[]): string {
  const joined = segments
    .map((segment) => segment.replaceAll(/^\/+|\/+$/g, ''))
    .filter((segment) => segment !== '')
    .join('/');
  return `/${joined}`;
}

function readFlag(metadataKey: string, handler: object, controller: object): boolean {
  const onHandler: unknown = Reflect.getMetadata(metadataKey, handler);
  const onController: unknown = Reflect.getMetadata(metadataKey, controller);
  return onHandler === true || onController === true;
}

function discoverRoutes(env: E2eEnvironment): DiscoveredRoute[] {
  const modules = env.app.get(ModulesContainer, { strict: false });
  const routes: DiscoveredRoute[] = [];

  for (const nestModule of modules.values()) {
    for (const wrapper of nestModule.controllers.values()) {
      const controller = wrapper.metatype;
      if (controller === null || typeof controller !== 'function') continue;
      const controllerPath: unknown = Reflect.getMetadata(PATH_METADATA, controller);
      if (typeof controllerPath !== 'string') continue;

      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const nestMethod: unknown = Reflect.getMetadata(METHOD_METADATA, handler);
        const methodPath: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        if (typeof nestMethod !== 'number' || typeof methodPath !== 'string') continue;

        const method = METHOD_BY_NEST_CODE[nestMethod];
        if (method === undefined) {
          throw new Error(`Unsupported HTTP method code ${String(nestMethod)} in ${name}`);
        }
        const path = joinPath(controllerPath, methodPath);
        let access: Access = 'full-session';
        if (readFlag(IS_PUBLIC, handler, controller)) access = 'public';
        else if (readFlag(ALLOWS_PARTIAL_SESSION, handler, controller)) access = 'partial-session';
        routes.push({ key: `${method} ${path}`, method, path, access });
      }
    }
  }
  return routes;
}

let env: E2eEnvironment;
let routes: DiscoveredRoute[];

/** Rutas según lo que DECLARA el manifiesto (no según los decoradores), para que un decorador perdido no esconda la ruta de la prueba. */
function routesDeclared(...accesses: readonly Access[]): DiscoveredRoute[] {
  return routes.filter((route) => {
    const declared = EXPECTED_ROUTES[route.key];
    return declared !== undefined && accesses.includes(declared);
  });
}

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  routes = discoverRoutes(env);
});

afterAll(async () => {
  await env.close();
});

describe('route authentication matrix', () => {
  it('finds every route the API exposes', () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it('has every route classified in the manifest, and no stale entries', () => {
    const discovered = routes.map((route) => route.key).sort();
    const declared = Object.keys(EXPECTED_ROUTES).sort();

    expect(discovered).toEqual(declared);
  });

  it('matches the manifest with the real decorators', () => {
    for (const route of routes) {
      expect(route.access, route.key).toBe(EXPECTED_ROUTES[route.key]);
    }
  });

  it('answers 401 without a session cookie on every route that is not public', async () => {
    for (const route of routesDeclared('full-session', 'partial-session')) {
      const response = await env.app.inject({
        method: route.method,
        url: `${GLOBAL_PREFIX}${route.path.replaceAll(':id', randomUUID())}`,
        remoteAddress: '203.0.113.50',
        headers:
          route.method === 'GET'
            ? {}
            : { 'x-requested-with': 'test', origin: APP_ORIGIN, 'idempotency-key': randomUUID() },
        ...(route.method === 'GET' ? {} : { payload: {} }),
      });

      expect(response.statusCode, route.key).toBe(HTTP_UNAUTHENTICATED);
    }
  });

  it('answers 401 with a forged session cookie on every route that is not public', async () => {
    for (const route of routesDeclared('full-session', 'partial-session')) {
      const response = await env.app.inject({
        method: route.method,
        url: `${GLOBAL_PREFIX}${route.path.replaceAll(':id', randomUUID())}`,
        remoteAddress: '203.0.113.51',
        headers: {
          cookie: '__Host-session=forged-token-that-was-never-issued',
          ...(route.method === 'GET'
            ? {}
            : { 'x-requested-with': 'test', origin: APP_ORIGIN, 'idempotency-key': randomUUID() }),
        },
        ...(route.method === 'GET' ? {} : { payload: {} }),
      });

      expect(response.statusCode, route.key).toBe(HTTP_UNAUTHENTICATED);
    }
  });

  it('does not reject public routes for lack of a session', async () => {
    for (const route of routesDeclared('public')) {
      const response = await env.app.inject({
        method: route.method,
        url: `${GLOBAL_PREFIX}${route.path}`,
        remoteAddress: '203.0.113.52',
        headers:
          route.method === 'GET'
            ? {}
            : { 'x-requested-with': 'test', origin: APP_ORIGIN, 'idempotency-key': randomUUID() },
        ...(route.method === 'GET' ? {} : { payload: {} }),
      });

      expect(response.statusCode, route.key).not.toBe(HTTP_UNAUTHENTICATED);
    }
  });
});
