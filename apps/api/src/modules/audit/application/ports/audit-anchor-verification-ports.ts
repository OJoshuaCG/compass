import type { OrganizationId } from '../../../../shared/kernel/index.js';
import type { LocalAnchor } from '../../domain/audit-anchor-verification.js';

/**
 * El adaptador lo lanza cuando el objeto existe pero no se acepta leerlo (por ejemplo, es mayor que un
 * manifiesto). Es un hallazgo de ese manifiesto (`UNREADABLE_MANIFEST`), no un fallo de la verificación: un
 * objeto ajeno bajo el prefijo no debe dejar ciega a toda la organización.
 */
export class ArchiveObjectRejectedError extends Error {
  override readonly name = 'ArchiveObjectRejectedError';

  constructor(readonly reason: 'TOO_LARGE' | 'EMPTY') {
    super('Archive object was rejected');
  }
}

/** Una entrada del historial de versiones del bucket: una versión de un objeto, o un marcador de borrado. */
export interface ArchivedObjectVersion {
  readonly objectKey: string;
  readonly isDeleteMarker: boolean;
}

/**
 * Lectura del bucket inmutable (ADR 0042). Usa una credencial propia de SOLO LECTURA, distinta de la que
 * publica (que solo escribe): quien verifica no puede escribir ni borrar manifiestos.
 */
export interface AuditAnchorArchive {
  /** Nombres de todos los objetos bajo el prefijo de la organización. */
  listObjectKeys(organizationId: OrganizationId): Promise<readonly string[]>;
  /**
   * Todas las versiones y marcadores de borrado bajo el prefijo de la organización (`ListObjectVersions`; pide
   * `s3:ListBucketVersions` a la credencial de lectura). Una clave sana tiene exactamente una versión y ningún
   * marcador de borrado.
   */
  listObjectVersions(organizationId: OrganizationId): Promise<readonly ArchivedObjectVersion[]>;
  /** Cuerpo de un objeto, como texto. Lanza si no se puede leer. */
  readObjectBody(objectKey: string): Promise<string>;
  /** Nombres de carpeta de organización bajo el prefijo del ancla: las organizaciones que tienen manifiestos. */
  listOrganizationPrefixes(): Promise<readonly string[]>;
}

/**
 * Lo que la verificación lee de la base para UNA organización. Corre en la transacción en curso, con
 * `app.org_id` fijado: el aislamiento por filas limita todo a esa organización.
 */
export interface AuditAnchorLocalSource {
  /** Las `limit` anclas más recientes del registro local. Con la base de datos al día, son todas. */
  listRecentAnchors(limit: number): Promise<readonly LocalAnchor[]>;
  /** Fecha del primer evento de la cadena, o `null` si no hay eventos. */
  firstEventAt(): Promise<Date | null>;
  /** Hash (hexadecimal) de los eventos con esos `seq`, por lote; un `seq` sin evento no aparece en el resultado. */
  eventHashesAt(seqs: readonly bigint[]): Promise<ReadonlyMap<string, string>>;
  /** `seq` del último evento de la cadena; 0 si no hay eventos. */
  headSeq(): Promise<bigint>;
}
