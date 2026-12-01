/**
 * Servidor del proceso generador de códigos TOTP (COD-4, ADR 0053). Escucha en un socket Unix local, nunca en
 * la red, y responde una sola cosa: el código vigente de una credencial.
 *
 * Invariantes de seguridad
 * - No decide permisos ni audita: la API ya autorizó y audita antes de pedir el código. El control de acceso
 *   de este canal es el del socket (permisos del archivo); no hay firma en la petición (decisión de la persona
 *   dueña, ADR 0053).
 * - Responde solo `{ code }` o `{ error }`. Nunca devuelve ni registra la semilla, el URI, la petición ni el texto
 *   de un error interno.
 * - Acota la petición: método y ruta únicos, cuerpo de a lo más `TOTP_GENERATOR_MAX_BODY_BYTES`, ids válidos e
 *   instante a no más de `TOTP_GENERATOR_MAX_CLOCK_SKEW_MS` del reloj propio.
 * - La organización sale de la petición pero fija el contexto de la transacción: el rol de base de datos solo ve
 *   las filas de esa organización (RLS) y solo el factor TOTP vigente (migración 0051).
 */
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';

import type { Clock } from '../../../shared/kernel/index.js';
import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { TenantScope } from '../../organization/index.js';
import type { TotpCodeSource } from '../application/ports/totp-code-source.js';
import {
  TOTP_GENERATOR_CODE_PATH,
  TOTP_GENERATOR_ERRORS,
  TOTP_GENERATOR_MAX_BODY_BYTES,
  TOTP_GENERATOR_MAX_CLOCK_SKEW_MS,
  totpGeneratorRequestSchema,
} from './totp-generator-protocol.js';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_UNAVAILABLE = 503;

/** Solo conteos para observar el servicio; nunca datos de la petición. */
export type TotpGeneratorOutcome =
  'issued' | 'rejected' | 'not_found' | 'unavailable' | 'bad_route';

export interface TotpGeneratorServerDeps {
  readonly scope: TenantScope;
  readonly codes: TotpCodeSource;
  readonly clock: Clock;
  readonly observe?: (outcome: TotpGeneratorOutcome) => void;
}

function respond(response: ServerResponse, status: number, body: object): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  response.end(text);
}

class BodyTooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > TOTP_GENERATOR_MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createTotpGeneratorListener(deps: TotpGeneratorServerDeps): RequestListener {
  const observe = deps.observe ?? (() => undefined);

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'POST' || request.url !== TOTP_GENERATOR_CODE_PATH) {
      observe('bad_route');
      respond(response, HTTP_METHOD_NOT_ALLOWED, { error: TOTP_GENERATOR_ERRORS.route });
      return;
    }
    let raw: string;
    try {
      raw = await readBody(request);
    } catch (error) {
      if (error instanceof BodyTooLarge) {
        observe('rejected');
        respond(response, HTTP_PAYLOAD_TOO_LARGE, { error: TOTP_GENERATOR_ERRORS.badRequest });
        return;
      }
      throw error;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      observe('rejected');
      respond(response, HTTP_BAD_REQUEST, { error: TOTP_GENERATOR_ERRORS.badRequest });
      return;
    }
    const parsed = totpGeneratorRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      observe('rejected');
      respond(response, HTTP_BAD_REQUEST, { error: TOTP_GENERATOR_ERRORS.badRequest });
      return;
    }
    const at = new Date(parsed.data.at);
    const skew = Math.abs(at.getTime() - deps.clock.now().getTime());
    if (skew > TOTP_GENERATOR_MAX_CLOCK_SKEW_MS) {
      observe('rejected');
      respond(response, HTTP_BAD_REQUEST, { error: TOTP_GENERATOR_ERRORS.badRequest });
      return;
    }

    const organizationId = asOrganizationId(parsed.data.organizationId);
    const result = await deps.scope.runAs(
      { organizationId, actorId: null, requestId: 'totp-generator' },
      () => deps.codes.codeAt({ organizationId, credentialId: parsed.data.credentialId, at }),
    );
    if (result.ok) {
      observe('issued');
      respond(response, HTTP_OK, { code: result.value });
      return;
    }
    if (result.error.code === 'NOT_FOUND') {
      observe('not_found');
      respond(response, HTTP_NOT_FOUND, { error: TOTP_GENERATOR_ERRORS.credentialNotFound });
      return;
    }
    observe('unavailable');
    respond(response, HTTP_UNAVAILABLE, { error: TOTP_GENERATOR_ERRORS.unavailable });
  }

  return (request, response) => {
    handle(request, response).catch(() => {
      // Cualquier fallo inesperado (base de datos, KMS) es «no disponible»: sin detalle y sin registrar la
      // petición. Si ya se empezó a responder no hay nada más que hacer.
      observe('unavailable');
      if (!response.headersSent)
        respond(response, HTTP_UNAVAILABLE, { error: TOTP_GENERATOR_ERRORS.unavailable });
      else response.end();
    });
  };
}
