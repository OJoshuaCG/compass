/**
 * Invariantes de seguridad
 * - Solo lectura: no escribe en la base, en el bucket ni en la auditoría. La credencial del bucket es de solo
 *   lectura y distinta de la que publica.
 * - Una transacción por organización, con su contexto fijado: el aislamiento por filas limita lo que se lee.
 * - El resumen trae solo identificadores opacos, códigos de hallazgo y números de manifiesto; nunca hashes,
 *   claves del bucket ni contenido, para poder enviarlo a un registro o a una alerta sin filtrar datos.
 * - Un error al verificar una organización (bucket inaccesible, base caída) NO se confunde con un hallazgo:
 *   se informa aparte y se sigue con las demás. Solo un cuerpo que se leyó pero no tiene el formato es un hallazgo.
 * - Se verifican TODOS los manifiestos del bucket (cuerpo y evento anclado), no una ventana reciente: quien pudiera
 *   publicar manifiestos nuevos decidiría qué queda fuera de la ventana y ocultaría una reescritura. El costo
 *   es acotado (un manifiesto al día por organización, 2 años de retención) y `MAX_VERIFIED_MANIFESTS` lo
 *   topa: si el bucket lo excede, se informa (`ARCHIVE_TOO_LARGE`) en vez de ignorar el exceso en silencio.
 */
import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { Clock, IdGenerator, OrganizationId } from '../../../shared/kernel/index.js';
import type { TenantScope } from '../../organization/index.js';
import {
  ANCHOR_STALE_AFTER_MS,
  findAnchorProblems,
  parseArchivedManifest,
  parseArchivedObjectKey,
} from '../domain/audit-anchor-verification.js';
import type {
  AnchorFinding,
  ArchivedManifest,
  ArchivedObjectKey,
} from '../domain/audit-anchor-verification.js';
import { ArchiveObjectRejectedError } from './ports/audit-anchor-verification-ports.js';
import type {
  AuditAnchorArchive,
  AuditAnchorLocalSource,
} from './ports/audit-anchor-verification-ports.js';
import type { AnchorOrganizationLister } from './ports/audit-anchor-ports.js';

/**
 * Manifiestos que se verifican por organización en cada corrida. Con un ancla diaria y 2 años de retención hay unos
 * 730; el tope deja margen y evita que objetos basura bajo el prefijo vuelvan interminable la corrida.
 */
export const MAX_VERIFIED_MANIFESTS = 2000;

/** Lecturas simultáneas de manifiestos: acelera la corrida sin saturar al servicio del bucket. */
const READ_CONCURRENCY = 8;

const NIL_ORGANIZATION_ID = asOrganizationId('00000000-0000-0000-0000-000000000000');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface AnchorVerificationFailure {
  readonly organizationId: OrganizationId;
  /** Nombre del error y, si lo hay, su código; nunca el mensaje, que puede traer datos. */
  readonly reason: string;
}

export interface AnchorVerificationSummary {
  readonly organizations: number;
  /** Organizaciones sin hallazgos y con al menos un manifiesto verificado. */
  readonly verified: number;
  /** Organizaciones sin ningún manifiesto ni registro local cuyo primer evento es de hace menos de 26 horas. */
  readonly neverAnchored: number;
  /** Manifiestos publicados cuyo registro local no se confirmó (ADR 0042): se toleran y se cuentan aparte. */
  readonly toleratedOrphans: number;
  readonly findings: readonly AnchorFinding[];
  /** Si no se pudo listar qué organizaciones tienen manifiestos en el bucket: nombre del error, nunca el mensaje. */
  readonly archiveListingFailure: string | null;
  /** Organizaciones que no se pudieron verificar (no implica que haya un problema en el ancla). */
  readonly failedOrganizations: readonly AnchorVerificationFailure[];
}

export class VerifyAuditAnchors {
  constructor(
    private readonly deps: {
      readonly organizations: AnchorOrganizationLister;
      readonly archive: AuditAnchorArchive;
      readonly source: AuditAnchorLocalSource;
      readonly scope: TenantScope;
      readonly ids: IdGenerator;
      readonly clock: Clock;
    },
  ) {}

  async execute(): Promise<AnchorVerificationSummary> {
    const organizationIds = await this.deps.organizations.listIds();
    const findings: AnchorFinding[] = [];
    const failedOrganizations: AnchorVerificationFailure[] = [];
    let verified = 0;
    let neverAnchored = 0;
    let toleratedOrphans = 0;

    for (const organizationId of organizationIds) {
      try {
        const outcome = await this.verifyOrganization(organizationId);
        findings.push(...outcome.findings);
        toleratedOrphans += outcome.toleratedOrphans;
        if (outcome.neverAnchored) neverAnchored += 1;
        else if (outcome.findings.length === 0) verified += 1;
      } catch (error) {
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }

    // El universo de organizaciones sale de la base: si alguien quitara una de ella, su carpeta del bucket (que no se
    // puede borrar) sería lo único que quedara. Se compara con lo que el bucket tiene.
    let archiveListingFailure: string | null = null;
    try {
      const known = new Set<string>(organizationIds);
      for (const prefix of await this.deps.archive.listOrganizationPrefixes()) {
        if (known.has(prefix)) continue;
        findings.push({
          organizationId: UUID_PATTERN.test(prefix)
            ? asOrganizationId(prefix)
            : NIL_ORGANIZATION_ID,
          code: 'ARCHIVED_ORGANIZATION_UNKNOWN',
          manifestNumber: null,
        });
      }
    } catch (error) {
      archiveListingFailure = describeFailure(error);
    }

    return {
      organizations: organizationIds.length,
      verified,
      neverAnchored,
      toleratedOrphans,
      findings,
      archiveListingFailure,
      failedOrganizations,
    };
  }

  /**
   * El orden importa: el registro local se lee ANTES que el bucket. `anchor-audit` publica y DESPUÉS confirma,
   * así que toda ancla que el registro ya tenía está en el bucket; la que se publique entre las dos lecturas
   * aparece como «siguiente huérfano» y se tolera, en lugar de dar una falsa alarma. La cabeza de la cadena y
   * los eventos se leen al final: la cadena solo crece, así que una lectura tardía nunca queda por detrás.
   */
  private async verifyOrganization(
    organizationId: OrganizationId,
  ): Promise<{ findings: AnchorFinding[]; neverAnchored: boolean; toleratedOrphans: number }> {
    const { archive, source, scope, ids, clock } = this.deps;
    const inScope = <T>(fn: () => Promise<T>): Promise<T> =>
      scope.runAs({ organizationId, actorId: null, requestId: ids.next() }, fn);

    const localAnchors = await inScope(() => source.listRecentAnchors(MAX_VERIFIED_MANIFESTS));

    const objectKeys = await archive.listObjectKeys(organizationId);
    const objectVersions = await archive.listObjectVersions(organizationId);
    const archivedKeys: ArchivedObjectKey[] = [];
    let unrecognizedObjectCount = 0;
    for (const objectKey of objectKeys) {
      // Una «carpeta» vacía que crea la consola del bucket no es un objeto ajeno.
      if (objectKey.endsWith('/')) continue;
      const parsed = parseArchivedObjectKey(objectKey);
      if (parsed === null) unrecognizedObjectCount += 1;
      else archivedKeys.push(parsed);
    }

    // Se leen todos los manifiestos, los más recientes primero, hasta el tope.
    const archiveTooLarge = archivedKeys.length > MAX_VERIFIED_MANIFESTS;
    const toRead = [...archivedKeys]
      .sort((a, b) =>
        a.manifestNumber === b.manifestNumber ? 0 : a.manifestNumber < b.manifestNumber ? 1 : -1,
      )
      .slice(0, MAX_VERIFIED_MANIFESTS);
    const archivedManifests = new Map<string, ArchivedManifest | null>();
    for (let start = 0; start < toRead.length; start += READ_CONCURRENCY) {
      const batch = toRead.slice(start, start + READ_CONCURRENCY);
      const bodies = await Promise.all(batch.map((key) => readManifest(archive, key.objectKey)));
      batch.forEach((key, index) => {
        archivedManifests.set(key.objectKey, bodies[index] ?? null);
      });
    }

    const current = await inScope(async () => {
      const seqs = new Set<bigint>();
      for (const manifest of archivedManifests.values()) {
        if (manifest !== null && manifest.anchoredSeq !== 0n) seqs.add(manifest.anchoredSeq);
      }
      const found = await source.eventHashesAt([...seqs]);
      const eventHashes = new Map<string, string | null>(
        [...seqs].map((seq) => [seq.toString(), found.get(seq.toString()) ?? null]),
      );
      return {
        eventHashes,
        headSeq: await source.headSeq(),
        firstEventAt: await source.firstEventAt(),
      };
    });

    const now = clock.now();
    if (
      archivedKeys.length === 0 &&
      unrecognizedObjectCount === 0 &&
      localAnchors.length === 0 &&
      // Un marcador de borrado oculta la clave del listado normal: sin mirar las versiones, un bucket cubierto de
      // marcadores parecería una organización que nunca anclo.
      objectVersions.length === 0
    ) {
      // Sin ningún ancla: una organización recién creada todavía no tiene por qué tenerla, pero una con
      // eventos de hace más de un ciclo y sin ancla es justo la degradación silenciosa que se quiere ver.
      const hasStaleEvents =
        current.firstEventAt !== null &&
        now.getTime() - current.firstEventAt.getTime() > ANCHOR_STALE_AFTER_MS;
      return hasStaleEvents
        ? {
            findings: [{ organizationId, code: 'ANCHOR_STALE', manifestNumber: null }],
            neverAnchored: false,
            toleratedOrphans: 0,
          }
        : { findings: [], neverAnchored: true, toleratedOrphans: 0 };
    }

    const result = findAnchorProblems({
      organizationId,
      now,
      archivedKeys,
      unrecognizedObjectCount,
      archivedManifests,
      localAnchors,
      eventHashes: current.eventHashes,
      headSeq: current.headSeq,
      archiveTooLarge,
      objectVersions,
    });
    return { ...result, neverAnchored: false };
  }
}

/**
 * Un objeto que se leyó pero no se acepta (mayor que un manifiesto) es un hallazgo de ese manifiesto. Un error de
 * lectura (red, permisos) sube: es un fallo de la organización, no una manipulación.
 */
async function readManifest(
  archive: AuditAnchorArchive,
  objectKey: string,
): Promise<ArchivedManifest | null> {
  try {
    return parseArchivedManifest(await archive.readObjectBody(objectKey));
  } catch (error) {
    if (error instanceof ArchiveObjectRejectedError) return null;
    throw error;
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? `${error.name} (${code})` : error.name;
  }
  return 'UnknownError';
}
