/**
 * Invariantes de seguridad
 * - Solo LEE: lista y descarga manifiestos. Usa una credencial propia de solo lectura (`s3:ListBucket` y
 *   `s3:GetObject`), distinta de la que publica y de las de los respaldos, la base y el KMS. Se recibe
 *   explícita y no por la cadena por defecto del SDK, para que nunca se use por error otra credencial.
 * - Nunca registra la credencial ni el detalle del servicio: el error que sale solo trae el nombre del error
 *   del SDK (p. ej. `AccessDenied`), que sirve para operar y no lleva datos.
 * - Cada llamada tiene un tiempo máximo, y la lectura pide como mucho `MAX_MANIFEST_BYTES + 1` bytes con
 *   `Range`: un objeto ajeno y enorme bajo el prefijo no puede agotar la memoria del trabajo, aunque el
 *   servicio no informe su tamaño. Uno mayor que el límite se rechaza (`ArchiveObjectRejectedError`).
 */
import {
  GetObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';

import type { OrganizationId } from '../../../shared/kernel/index.js';
import { ArchiveObjectRejectedError } from '../application/ports/audit-anchor-verification-ports.js';
import type {
  ArchivedObjectVersion,
  AuditAnchorArchive,
} from '../application/ports/audit-anchor-verification-ports.js';
import { AUDIT_ANCHOR_KEY_PREFIX } from '../domain/audit-anchor.js';

/** Un manifiesto mide unos 500 bytes; 16 KiB deja margen sin permitir objetos enormes. */
export const MAX_MANIFEST_BYTES = 16 * 1024;

/** Un listado o una lectura de un objeto pequeño tarda menos de un segundo; 15 s cubre los reintentos del SDK. */
export const AUDIT_ANCHOR_ARCHIVE_REQUEST_TIMEOUT_MS = 15_000;

const UNKNOWN_SDK_ERROR = 'Unknown';

/** Error de lectura sin detalle del servicio; `code` es el nombre del error del SDK. */
export class AuditAnchorArchiveError extends Error {
  override readonly name = 'AuditAnchorArchiveError';

  constructor(readonly code: string) {
    super('Audit anchor archive could not be read');
  }
}

/** Lo único que usa el adaptador del almacenamiento; permite probarlo sin red ni credenciales. */
export interface AuditAnchorArchiveOperations {
  listKeys(input: {
    readonly bucket: string;
    readonly prefix: string;
    readonly abortSignal: AbortSignal;
  }): Promise<readonly string[]>;
  listVersions(input: {
    readonly bucket: string;
    readonly prefix: string;
    readonly abortSignal: AbortSignal;
  }): Promise<readonly ArchivedObjectVersion[]>;
  listPrefixes(input: {
    readonly bucket: string;
    readonly prefix: string;
    readonly abortSignal: AbortSignal;
  }): Promise<readonly string[]>;
  getText(input: {
    readonly bucket: string;
    readonly key: string;
    readonly maxBytes: number;
    readonly abortSignal: AbortSignal;
  }): Promise<string>;
}

export interface S3AuditAnchorArchiveOptions {
  readonly bucket: string;
  /** Extremo compatible con S3, p. ej. `https://s3.<región>.wasabisys.com`. */
  readonly endpoint: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Solo para pruebas; en producción se crea el cliente real del SDK. */
  readonly operations?: AuditAnchorArchiveOperations;
  readonly requestTimeoutMs?: number;
}

export class S3AuditAnchorArchive implements AuditAnchorArchive {
  private readonly bucket: string;
  private readonly operations: AuditAnchorArchiveOperations;
  private readonly requestTimeoutMs: number;

  constructor(options: S3AuditAnchorArchiveOptions) {
    if (options.bucket.length === 0) throw new Error('S3AuditAnchorArchive requires a bucket');
    this.bucket = options.bucket;
    this.requestTimeoutMs = options.requestTimeoutMs ?? AUDIT_ANCHOR_ARCHIVE_REQUEST_TIMEOUT_MS;
    this.operations = options.operations ?? createSdkOperations(options);
  }

  async listObjectKeys(organizationId: OrganizationId): Promise<readonly string[]> {
    try {
      return await this.operations.listKeys({
        bucket: this.bucket,
        // La barra final evita que el prefijo de una organización coincida con el de otra.
        prefix: `${AUDIT_ANCHOR_KEY_PREFIX}/${organizationId}/`,
        abortSignal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      throw toArchiveError(error);
    }
  }

  async listObjectVersions(
    organizationId: OrganizationId,
  ): Promise<readonly ArchivedObjectVersion[]> {
    try {
      return await this.operations.listVersions({
        bucket: this.bucket,
        prefix: `${AUDIT_ANCHOR_KEY_PREFIX}/${organizationId}/`,
        abortSignal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      throw toArchiveError(error);
    }
  }

  async listOrganizationPrefixes(): Promise<readonly string[]> {
    try {
      const prefixes = await this.operations.listPrefixes({
        bucket: this.bucket,
        prefix: `${AUDIT_ANCHOR_KEY_PREFIX}/`,
        abortSignal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      // Cada prefijo llega como `audit-anchors/<organización>/`: se devuelve solo el nombre de la carpeta.
      return prefixes.map((prefix) =>
        prefix.slice(`${AUDIT_ANCHOR_KEY_PREFIX}/`.length).replace(/\/$/, ''),
      );
    } catch (error) {
      throw toArchiveError(error);
    }
  }

  async readObjectBody(objectKey: string): Promise<string> {
    try {
      return await this.operations.getText({
        bucket: this.bucket,
        key: objectKey,
        maxBytes: MAX_MANIFEST_BYTES,
        abortSignal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      throw toArchiveError(error);
    }
  }
}

function toArchiveError(error: unknown): Error {
  // Un objeto rechazado por tamaño sube tal cual: el caso de uso lo trata como hallazgo, no como fallo.
  if (error instanceof ArchiveObjectRejectedError) return error;
  if (error instanceof AuditAnchorArchiveError) return error;
  return new AuditAnchorArchiveError(error instanceof Error ? error.name : UNKNOWN_SDK_ERROR);
}

/** Lo único que usa el adaptador del cliente del SDK; permite probar el mapeo de comandos sin red. */
export interface AuditAnchorArchiveSender {
  send(
    command: ListObjectVersionsCommand,
    options: { readonly abortSignal: AbortSignal },
  ): Promise<{
    readonly Versions?: readonly { readonly Key?: string | undefined }[] | undefined;
    readonly DeleteMarkers?: readonly { readonly Key?: string | undefined }[] | undefined;
    readonly IsTruncated?: boolean | undefined;
    readonly NextKeyMarker?: string | undefined;
    readonly NextVersionIdMarker?: string | undefined;
  }>;
  send(
    command: ListObjectsV2Command,
    options: { readonly abortSignal: AbortSignal },
  ): Promise<{
    readonly Contents?: readonly { readonly Key?: string | undefined }[] | undefined;
    readonly CommonPrefixes?: readonly { readonly Prefix?: string | undefined }[] | undefined;
    readonly IsTruncated?: boolean | undefined;
    readonly NextContinuationToken?: string | undefined;
  }>;
  send(
    command: GetObjectCommand,
    options: { readonly abortSignal: AbortSignal },
  ): Promise<{
    readonly ContentLength?: number | undefined;
    readonly Body?: { transformToString(): Promise<string> } | undefined;
  }>;
}

function createSdkOperations(options: S3AuditAnchorArchiveOptions): AuditAnchorArchiveOperations {
  const client = new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
    forcePathStyle: true,
  });
  return createArchiveOperationsOn(client);
}

export function createArchiveOperationsOn(
  client: AuditAnchorArchiveSender,
): AuditAnchorArchiveOperations {
  return {
    async listKeys(input) {
      const keys: string[] = [];
      let continuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: input.bucket,
            Prefix: input.prefix,
            ...(continuationToken === undefined ? {} : { ContinuationToken: continuationToken }),
          }),
          { abortSignal: input.abortSignal },
        );
        for (const object of page.Contents ?? []) {
          if (object.Key !== undefined) keys.push(object.Key);
        }
        continuationToken = page.IsTruncated === true ? page.NextContinuationToken : undefined;
      } while (continuationToken !== undefined);
      return keys;
    },
    async listVersions(input) {
      const entries: ArchivedObjectVersion[] = [];
      let keyMarker: string | undefined;
      let versionIdMarker: string | undefined;
      do {
        const page = await client.send(
          new ListObjectVersionsCommand({
            Bucket: input.bucket,
            Prefix: input.prefix,
            ...(keyMarker === undefined ? {} : { KeyMarker: keyMarker }),
            ...(versionIdMarker === undefined ? {} : { VersionIdMarker: versionIdMarker }),
          }),
          { abortSignal: input.abortSignal },
        );
        for (const version of page.Versions ?? []) {
          entries.push({ objectKey: requireKey(version.Key), isDeleteMarker: false });
        }
        for (const marker of page.DeleteMarkers ?? []) {
          entries.push({ objectKey: requireKey(marker.Key), isDeleteMarker: true });
        }
        const isTruncated = page.IsTruncated === true;
        // Una página truncada sin marcador es una respuesta rota: terminar aquí dejaría un historial incompleto sin
        // que nadie lo vea, justo lo que este listado debe impedir.
        if (isTruncated && page.NextKeyMarker === undefined) {
          throw new AuditAnchorArchiveError('IncompleteListing');
        }
        keyMarker = isTruncated ? page.NextKeyMarker : undefined;
        versionIdMarker = isTruncated ? page.NextVersionIdMarker : undefined;
      } while (keyMarker !== undefined);
      return entries;
    },
    async listPrefixes(input) {
      const prefixes: string[] = [];
      let continuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: input.bucket,
            Prefix: input.prefix,
            Delimiter: '/',
            ...(continuationToken === undefined ? {} : { ContinuationToken: continuationToken }),
          }),
          { abortSignal: input.abortSignal },
        );
        for (const common of page.CommonPrefixes ?? []) {
          if (common.Prefix !== undefined) prefixes.push(common.Prefix);
        }
        continuationToken = page.IsTruncated === true ? page.NextContinuationToken : undefined;
      } while (continuationToken !== undefined);
      return prefixes;
    },
    async getText(input) {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          // Inclusive: pide un byte de más para distinguir «justo del tamaño máximo» de «mayor».
          Range: `bytes=0-${String(input.maxBytes)}`,
        }),
        { abortSignal: input.abortSignal },
      );
      if (response.ContentLength !== undefined && response.ContentLength > input.maxBytes) {
        throw new ArchiveObjectRejectedError('TOO_LARGE');
      }
      if (response.Body === undefined) throw new ArchiveObjectRejectedError('EMPTY');
      const text = await response.Body.transformToString();
      if (Buffer.byteLength(text, 'utf8') > input.maxBytes)
        throw new ArchiveObjectRejectedError('TOO_LARGE');
      return text;
    },
  };
}

/** Una entrada del historial sin clave es una respuesta malformada: se rechaza en vez de descartarse en silencio. */
function requireKey(key: string | undefined): string {
  if (key === undefined) throw new AuditAnchorArchiveError('MalformedListing');
  return key;
}
