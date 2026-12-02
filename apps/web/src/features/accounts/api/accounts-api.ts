import {
  accountListItemSchema,
  accountSchema,
  accountTagsResponseSchema,
  credentialSchema,
  emergencyAccessResponseSchema,
  platformSchema,
  savedAccountViewSchema,
  type CreateAccountRequest,
  type CreateSavedAccountViewRequest,
  type UpdateAccountRequest,
} from '@iam/contracts';
import { z } from 'zod';

import { apiClient, createListFetcher, noContentSchema, type ApiClient } from '../../../shared/api';

/** Fábrica de claves de las cuentas (docs/frontend.md §7.3). */
export const accountsKeys = {
  all: ['accounts'] as const,
  /** Prefijo de los listados: una mutación los invalida de una vez. */
  lists: () => [...accountsKeys.all, 'list'] as const,
  mine: () => [...accountsKeys.lists(), 'mine'] as const,
  /** Inventario de la organización: solo metadatos, sin nivel propio ni acceso. */
  inventory: () => [...accountsKeys.lists(), 'inventory'] as const,
  platforms: () => [...accountsKeys.all, 'platforms'] as const,
  /** Etiquetas en uso: cambian con cada alta, edición o archivo, igual que los listados. */
  tags: () => [...accountsKeys.all, 'tags'] as const,
  /** Etiquetas en uso en todo el inventario (exige `vault.inventory.read`). */
  inventoryTags: () => [...accountsKeys.all, 'inventory-tags'] as const,
  /** Vistas guardadas de la persona: no cuelgan de `lists()` porque no se recargan con las cuentas. */
  savedViews: () => [...accountsKeys.all, 'saved-views'] as const,
  /** Credenciales de una cuenta para la lista en árbol: solo metadatos, nunca usuario ni contraseña. */
  credentials: (accountId: string) => [...accountsKeys.all, 'credentials', accountId] as const,
};

/**
 * `GET /accounts?cursor=&limit=&q=&filter=&tag=`: las cuentas a las que quien consulta accede, cada una con
 * `myLevel` y el semáforo de antigüedad de su contraseña.
 */
export const fetchAccountsPage = createListFetcher(apiClient, '/accounts', accountListItemSchema);

/**
 * `GET /accounts/inventory?cursor=&limit=&q=&tag=` (exige `vault.inventory.read`): solo metadatos de
 * todas las cuentas activas de la organización. Sin `filter`: el servidor lo rechaza porque los
 * filtros rápidos revelarían el estado de secretos a los que no se tiene acceso.
 */
export const fetchInventoryPage = createListFetcher(
  apiClient,
  '/accounts/inventory',
  accountListItemSchema,
);

/**
 * `GET /accounts/tags`: etiquetas distintas en uso, ya ordenadas. Salen solo de cuentas con acceso
 * efectivo: nunca revelan etiquetas de cuentas ajenas.
 */
export async function fetchAccountTags(signal?: AbortSignal, client: ApiClient = apiClient) {
  const response = await client.get('/accounts/tags', accountTagsResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

/** `GET /accounts/inventory/tags` (exige `vault.inventory.read`): etiquetas en uso en todo el inventario. */
export async function fetchInventoryTags(signal?: AbortSignal, client: ApiClient = apiClient) {
  const response = await client.get('/accounts/inventory/tags', accountTagsResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

const platformsResponseSchema = z.object({ data: z.array(platformSchema) });

/** `GET /platforms`: el catálogo completo (global y de la organización) en una sola respuesta, sin paginar. */
export async function fetchPlatforms(signal?: AbortSignal, client: ApiClient = apiClient) {
  const response = await client.get('/platforms', platformsResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

/** `POST /accounts` (201, exige `account.create`): idempotente; 422 plataforma o grupo inválidos. */
export function createAccount(body: CreateAccountRequest, client: ApiClient = apiClient) {
  return client.post('/accounts', accountSchema, { body });
}

/**
 * `PATCH /accounts/:id` (200, exige `account.update` y nivel EDIT): reemplazo parcial. El servidor
 * marca la ruta como idempotente y rechaza la petición sin `Idempotency-Key`.
 */
export function updateAccount(
  id: string,
  body: UpdateAccountRequest,
  client: ApiClient = apiClient,
) {
  return client.patch(`/accounts/${id}`, accountSchema, {
    body,
    idempotencyKey: crypto.randomUUID(),
  });
}

/**
 * `POST /accounts/:id/emergency-access` (200, exige `vault.emergency_access`, reautenticación y un motivo escrito):
 * concede VIEW a la cuenta por una hora. Responde cuándo vence. No es idempotente: cada petición deja su evento.
 */
export function requestEmergencyAccess(id: string, reason: string, client: ApiClient = apiClient) {
  return client.post(`/accounts/${id}/emergency-access`, emergencyAccessResponseSchema, {
    body: { reason },
  });
}

/** `POST /accounts/:id/archive` (204, exige `account.archive` y nivel MANAGE). */
export function archiveAccount(id: string, client: ApiClient = apiClient) {
  return client.post(`/accounts/${id}/archive`, noContentSchema);
}

const savedViewsResponseSchema = z.object({ data: z.array(savedAccountViewSchema) });

/** `GET /account-views`: las vistas guardadas de quien consulta (máximo `MAX_SAVED_VIEWS`), sin paginar. */
export async function fetchSavedViews(signal?: AbortSignal, client: ApiClient = apiClient) {
  const response = await client.get('/account-views', savedViewsResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

/** `POST /account-views` (201): 409 nombre repetido, 422 límite alcanzado o datos inválidos. */
export function createSavedView(
  body: CreateSavedAccountViewRequest,
  client: ApiClient = apiClient,
) {
  return client.post('/account-views', savedAccountViewSchema, { body });
}

/** `DELETE /account-views/:id` (204): solo vistas propias; 404 si ya no existe. */
export function deleteSavedView(id: string, client: ApiClient = apiClient) {
  return client.delete(`/account-views/${id}`, noContentSchema);
}

const credentialsResponseSchema = z.object({ data: z.array(credentialSchema) });

/**
 * `GET /accounts/:id/credentials`: metadatos de las credenciales de una cuenta (etiqueta, tipo,
 * fechas). Es el mismo listado de la pantalla de la cuenta; aquí solo alimenta el árbol de Cuentas.
 */
export async function fetchAccountCredentials(
  accountId: string,
  signal?: AbortSignal,
  client: ApiClient = apiClient,
) {
  const response = await client.get(
    `/accounts/${accountId}/credentials`,
    credentialsResponseSchema,
    {
      ...(signal === undefined ? {} : { signal }),
    },
  );
  return response.data;
}
