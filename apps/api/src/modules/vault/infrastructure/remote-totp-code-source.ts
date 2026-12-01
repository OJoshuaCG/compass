/**
 * Cliente de la API para el proceso generador de códigos TOTP (COD-4, ADR 0053), por un socket Unix local.
 *
 * Invariantes de seguridad
 * - FALLA CERRADA: si el generador no responde a tiempo, responde algo inesperado o no existe el socket, devuelve
 *   `CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE`. Nunca genera el código por su cuenta: eso volvería a descifrar
 *   semillas en la API. Es disponibilidad perdida a propósito.
 * - Solo viaja una referencia (organización, credencial, instante); solo vuelve el código. Una respuesta que no
 *   tenga exactamente la forma esperada se trata como «no disponible».
 */
import { request } from 'node:http';

import { DomainError, err, ok } from '../../../shared/kernel/index.js';
import type { OrganizationId, Result } from '../../../shared/kernel/index.js';
import type { TotpCodeSource } from '../application/ports/totp-code-source.js';
import {
  TOTP_GENERATOR_CODE_PATH,
  TOTP_GENERATOR_ERRORS,
  totpGeneratorFailureSchema,
  totpGeneratorSuccessSchema,
} from './totp-generator-protocol.js';

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
/** Tope de la respuesta: el código mide 6 a 8 dígitos. Una respuesta más grande no es del generador. */
const MAX_RESPONSE_BYTES = 1024;

const unavailable = (): Result<never, DomainError> =>
  err(
    new DomainError('CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE', 'The code generator is not available'),
  );

interface RawResponse {
  readonly status: number;
  readonly body: string;
}

export class RemoteTotpCodeSource implements TotpCodeSource {
  constructor(
    private readonly options: { readonly socketPath: string; readonly timeoutMs: number },
  ) {}

  async codeAt(input: {
    readonly organizationId: OrganizationId;
    readonly credentialId: string;
    readonly at: Date;
  }): Promise<Result<string, DomainError>> {
    let raw: RawResponse;
    try {
      raw = await this.post(
        JSON.stringify({
          organizationId: input.organizationId,
          credentialId: input.credentialId,
          at: input.at.toISOString(),
        }),
      );
    } catch {
      return unavailable();
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.body);
    } catch {
      return unavailable();
    }
    if (raw.status === HTTP_OK) {
      const success = totpGeneratorSuccessSchema.safeParse(body);
      return success.success ? ok(success.data.code) : unavailable();
    }
    if (raw.status === HTTP_NOT_FOUND) {
      const failure = totpGeneratorFailureSchema.safeParse(body);
      if (failure.success && failure.data.error === TOTP_GENERATOR_ERRORS.credentialNotFound) {
        return err(new DomainError('NOT_FOUND', 'Credential not found'));
      }
    }
    return unavailable();
  }

  private post(payload: string): Promise<RawResponse> {
    return new Promise<RawResponse>((resolve, reject) => {
      const outgoing = request(
        {
          socketPath: this.options.socketPath,
          path: TOTP_GENERATOR_CODE_PATH,
          method: 'POST',
          timeout: this.options.timeoutMs,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          let size = 0;
          incoming.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              incoming.destroy();
              reject(new Error('response too large'));
              return;
            }
            chunks.push(chunk);
          });
          incoming.on('end', () => {
            resolve({
              status: incoming.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
          incoming.on('error', reject);
        },
      );
      outgoing.on('timeout', () => {
        outgoing.destroy(new Error('timeout'));
      });
      outgoing.on('error', reject);
      outgoing.end(payload);
    });
  }
}
