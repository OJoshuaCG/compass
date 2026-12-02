/**
 * Verificación del ancla externa de la auditoría (ADR 0042): compara lo publicado en el bucket inmutable con
 * lo que guarda la base. Todo es puro y no toca ningún almacén: recibe lo leído y devuelve hallazgos.
 *
 * Un hallazgo nunca lleva hashes ni contenido, solo un código estable y el número de manifiesto, para poder
 * mandarlo a un registro o a una alerta sin filtrar datos.
 */
import type { OrganizationId } from '../../../shared/kernel/index.js';
import { sha256Hex } from '../../crypto/index.js';
import { AUDIT_ANCHOR_FORMAT, AUDIT_ANCHOR_KEY_PREFIX } from './audit-anchor.js';

/**
 * Qué se detectó. Todos son graves y hacen fallar el trabajo: una ancla sana no tiene ninguno.
 * - `UNRECOGNIZED_OBJECT`: un objeto bajo el prefijo de la organización cuyo nombre no es un manifiesto.
 * - `UNREADABLE_MANIFEST`: el cuerpo no se pudo leer o no tiene el formato del manifiesto.
 * - `MANIFEST_CONTENT_MISMATCH`: el cuerpo no coincide con su nombre (organización, número o hash).
 * - `DUPLICATE_MANIFEST_NUMBER`: dos objetos con el mismo número y hash distinto (base restaurada o reescrita).
 * - `MANIFEST_NUMBER_GAP`: falta un número entre dos manifiestos consecutivos del bucket.
 * - `MANIFEST_LINK_BROKEN`: el hash anterior de un manifiesto no es el hash del manifiesto previo del bucket.
 * - `LEDGER_ENTRY_NOT_IN_BUCKET`: la base registra un ancla que el bucket no tiene.
 * - `BUCKET_ENTRY_NOT_IN_LEDGER`: el bucket tiene un ancla que la base no registra (base vieja restaurada).
 * - `ANCHORED_EVENT_MISSING` / `ANCHORED_EVENT_HASH_MISMATCH`: el evento anclado ya no existe o cambió.
 * - `CHAIN_BEHIND_ANCHOR`: la cadena actual es más corta que lo anclado (se borraron eventos recientes).
 * - `ANCHOR_STALE`: el manifiesto más reciente es más viejo que el margen del trabajo diario.
 * - `MANIFEST_ORDER_VIOLATION`: un manifiesto ancla una cabeza o una fecha ANTERIOR a la del manifiesto previo.
 * - `MANIFEST_DATE_IN_FUTURE`: la fecha de un manifiesto está más allá del reloj de quien verifica.
 * - `ARCHIVE_TOO_LARGE`: la organización tiene más objetos que los que el trabajo verifica por corrida.
 * - `ARCHIVED_ORGANIZATION_UNKNOWN`: el bucket tiene un prefijo de una organización que la base ya no lista.
 * - `MANIFEST_HAS_MULTIPLE_VERSIONS`: una clave del bucket tiene más de una versión (se volvió a publicar encima).
 * - `MANIFEST_HAS_DELETE_MARKER`: una clave del bucket tiene un marcador de borrado (alguien intentó borrarla; con
 *   Object Lock el borrado no la elimina, pero el intento es justo lo que se quiere ver).
 */
export const ANCHOR_FINDING_CODES = [
  'UNRECOGNIZED_OBJECT',
  'UNREADABLE_MANIFEST',
  'MANIFEST_CONTENT_MISMATCH',
  'DUPLICATE_MANIFEST_NUMBER',
  'MANIFEST_NUMBER_GAP',
  'MANIFEST_LINK_BROKEN',
  'LEDGER_ENTRY_NOT_IN_BUCKET',
  'BUCKET_ENTRY_NOT_IN_LEDGER',
  'ANCHORED_EVENT_MISSING',
  'ANCHORED_EVENT_HASH_MISMATCH',
  'CHAIN_BEHIND_ANCHOR',
  'ANCHOR_STALE',
  'MANIFEST_ORDER_VIOLATION',
  'MANIFEST_DATE_IN_FUTURE',
  'ARCHIVE_TOO_LARGE',
  'ARCHIVED_ORGANIZATION_UNKNOWN',
  'MANIFEST_HAS_MULTIPLE_VERSIONS',
  'MANIFEST_HAS_DELETE_MARKER',
] as const;

export type AnchorFindingCode = (typeof ANCHOR_FINDING_CODES)[number];

export interface AnchorFinding {
  readonly organizationId: OrganizationId;
  readonly code: AnchorFindingCode;
  /** Número del manifiesto afectado; `null` si el hallazgo no es de un manifiesto concreto. */
  readonly manifestNumber: bigint | null;
}

/**
 * Margen del ancla diaria: el trabajo corre una vez al día (runbook `anchor-audit`) y el runbook ya avisa de
 * más de 26 horas sin una línea nueva. Con más que eso, el último manifiesto está atrasado.
 */
export const ANCHOR_STALE_AFTER_MS = 26 * 60 * 60 * 1000;

const MICROSECONDS_PER_MILLISECOND = 1000n;

/**
 * Cuánto puede adelantarse la fecha de un manifiesto al reloj de quien verifica antes de considerarse del futuro.
 * La fecha la pone el reloj de la base y el reloj de verificación es el de otra máquina: una hora de margen absorbe
 * un desfase real sin dejar pasar una fecha puesta a propósito lejos.
 */
export const ANCHOR_FUTURE_TOLERANCE_MS = 60 * 60 * 1000;

/** Hash «génesis»: el anterior del primer manifiesto de una organización. */
const GENESIS_HASH = '0'.repeat(64);

/** Lo que el nombre del objeto dice del manifiesto (ver `toAuditAnchorManifest`). */
export interface ArchivedObjectKey {
  readonly objectKey: string;
  readonly organizationId: string;
  readonly manifestNumber: bigint;
  readonly manifestHash: string;
}

/** Cuerpo del manifiesto ya validado. Los enteros grandes viajan como texto en el JSON. */
export interface ArchivedManifest {
  readonly organizationId: string;
  readonly manifestNumber: bigint;
  readonly anchoredSeq: bigint;
  readonly anchoredHash: string;
  readonly prevManifestHash: string;
  readonly manifestHash: string;
  readonly anchoredAtMicros: bigint;
}

/** Una fila del registro local `audit_anchors`. */
export interface LocalAnchor {
  readonly manifestNumber: bigint;
  readonly manifestHash: string;
  readonly prevManifestHash: string;
  readonly anchoredSeq: bigint;
}

const KEY_PATTERN = new RegExp(
  `^${AUDIT_ANCHOR_KEY_PREFIX}/(?<organization>[0-9a-f-]{36})/(?<number>\\d{12})-(?<hash>[0-9a-f]{64})\\.json$`,
);
const HEX_HASH_PATTERN = /^[0-9a-f]{64}$/;
const UNSIGNED_INTEGER_PATTERN = /^\d{1,19}$/;
/** Tope de `bigint` en PostgreSQL: un número mayor no es un manifiesto válido y rompería la consulta del evento. */
const MAX_BIGINT = 9_223_372_036_854_775_807n;

/** `null` si el nombre no es el de un manifiesto. */
export function parseArchivedObjectKey(objectKey: string): ArchivedObjectKey | null {
  const groups = KEY_PATTERN.exec(objectKey)?.groups;
  if (groups === undefined) return null;
  const { organization, number, hash } = groups;
  if (organization === undefined || number === undefined || hash === undefined) return null;
  return {
    objectKey,
    organizationId: organization,
    manifestNumber: BigInt(number),
    manifestHash: hash,
  };
}

const textField = (record: Record<string, unknown>, name: string): string | null => {
  const value = record[name];
  return typeof value === 'string' ? value : null;
};

/** `null` si el cuerpo no es JSON, no es de este formato o algún campo no tiene la forma esperada. */
export function parseArchivedManifest(body: string): ArchivedManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.format !== AUDIT_ANCHOR_FORMAT) return null;

  const organizationId = textField(record, 'organizationId');
  const manifestNumber = textField(record, 'manifestNumber');
  const anchoredSeq = textField(record, 'anchoredSeq');
  const anchoredHash = textField(record, 'anchoredHash');
  const prevManifestHash = textField(record, 'prevManifestHash');
  const manifestHash = textField(record, 'manifestHash');
  const anchoredAtMicros = textField(record, 'anchoredAtMicros');
  if (
    organizationId === null ||
    manifestNumber === null ||
    anchoredSeq === null ||
    anchoredHash === null ||
    prevManifestHash === null ||
    manifestHash === null ||
    anchoredAtMicros === null
  ) {
    return null;
  }
  const integersOk = [manifestNumber, anchoredSeq, anchoredAtMicros].every(
    (value) => UNSIGNED_INTEGER_PATTERN.test(value) && BigInt(value) <= MAX_BIGINT,
  );
  const hashesOk = [anchoredHash, prevManifestHash, manifestHash].every((value) =>
    HEX_HASH_PATTERN.test(value),
  );
  if (!integersOk || !hashesOk) return null;
  return {
    organizationId,
    manifestNumber: BigInt(manifestNumber),
    anchoredSeq: BigInt(anchoredSeq),
    anchoredHash,
    prevManifestHash,
    manifestHash,
    anchoredAtMicros: BigInt(anchoredAtMicros),
  };
}

/**
 * Recalcula el hash del manifiesto igual que la base (`audit_anchor_hash`, migración 0033):
 * sha256 del texto UTF-8 de `jsonb_build_array(hash anterior, organización, número, `seq`, hash anclado,
 * microsegundos)`. El texto `jsonb` de una lista separa los elementos con «, »; los hashes y el identificador
 * son hexadecimal y guiones, sin nada que escapar. El hash lo calcula la fachada de criptografía (`sha256Hex`):
 * este módulo no importa `node:crypto`. Existe porque el nombre del objeto lleva el hash: sin
 * recalcularlo, quien pudiera volver a publicar la MISMA clave con otro `anchoredHash` pasaría inadvertido.
 */
export function computeManifestHash(manifest: ArchivedManifest): string {
  const text = `["${manifest.prevManifestHash}", "${manifest.organizationId}", ${manifest.manifestNumber.toString()}, ${manifest.anchoredSeq.toString()}, "${manifest.anchoredHash}", ${manifest.anchoredAtMicros.toString()}]`;
  return sha256Hex(text);
}

export interface OrganizationAnchorEvidence {
  readonly organizationId: OrganizationId;
  readonly now: Date;
  /** Nombres de objeto reconocidos bajo el prefijo de la organización (todos, no solo la ventana leída). */
  readonly archivedKeys: readonly ArchivedObjectKey[];
  /** Nombres que no son de un manifiesto. */
  readonly unrecognizedObjectCount: number;
  /** Cuerpo leído de cada objeto de la ventana; `null` si no se pudo leer o no tiene el formato. */
  readonly archivedManifests: ReadonlyMap<string, ArchivedManifest | null>;
  /** Anclas recientes del registro local. */
  readonly localAnchors: readonly LocalAnchor[];
  /** Hash del evento en cada `seq` anclado (clave: el `seq` como texto); `null` si el evento no existe. */
  readonly eventHashes: ReadonlyMap<string, string | null>;
  /** `seq` del último evento de la cadena actual; 0 si no hay eventos. */
  readonly headSeq: bigint;
  /** `true` si el bucket tiene más objetos que los que se verifican por corrida (el exceso no se leyó). */
  readonly archiveTooLarge?: boolean;
  /** Versiones y marcadores de borrado del bucket bajo el prefijo de la organización; vacío si no se pidieron. */
  readonly objectVersions?: readonly {
    readonly objectKey: string;
    readonly isDeleteMarker: boolean;
  }[];
}

const byNumberThenHash = (a: ArchivedObjectKey, b: ArchivedObjectKey): number => {
  if (a.manifestNumber !== b.manifestNumber) return a.manifestNumber < b.manifestNumber ? -1 : 1;
  return a.manifestHash < b.manifestHash ? -1 : a.manifestHash > b.manifestHash ? 1 : 0;
};

export interface AnchorVerificationResult {
  readonly findings: AnchorFinding[];
  /**
   * Manifiestos publicados cuyo registro local no se confirmó (ADR 0042: el trabajo de anclaje publica ANTES de
   * confirmar). No son un hallazgo: se cuentan aparte. Ver `findAnchorProblems`.
   */
  readonly toleratedOrphans: number;
}

/**
 * Compara el bucket, el registro local y la cadena actual de una organización.
 *
 * Un manifiesto huérfano legítimo existe porque `anchor-audit` publica el manifiesto y DESPUÉS confirma el
 * registro local: si la confirmación falla, el bucket (con Object Lock, que no deja borrarlo) queda con un
 * manifiesto que la base no tiene. Se tolera, sin contarlo como hallazgo, solo si su estructura lo demuestra:
 * - es el siguiente al último de la base y apunta al hash de ese último; o
 * - repite el número de un manifiesto de la base, apunta al mismo manifiesto anterior y ancla una cabeza
 *   igual o más antigua.
 * En ambos casos el cuerpo debe ser coherente con su nombre y con su propio hash recalculado, y el evento
 * anclado se sigue comprobando: una base restaurada a un punto anterior no se puede hacer pasar por huérfano
 * porque sus eventos ya no coinciden (`ANCHORED_EVENT_*`, `CHAIN_BEHIND_ANCHOR`).
 */
export function findAnchorProblems(evidence: OrganizationAnchorEvidence): AnchorVerificationResult {
  const { organizationId } = evidence;
  const findings: AnchorFinding[] = [];
  const report = (code: AnchorFindingCode, manifestNumber: bigint | null): void => {
    findings.push({ organizationId, code, manifestNumber });
  };

  for (let index = 0; index < evidence.unrecognizedObjectCount; index += 1) {
    report('UNRECOGNIZED_OBJECT', null);
  }

  if (evidence.archiveTooLarge === true) report('ARCHIVE_TOO_LARGE', null);

  // El Object Lock impide borrar o reemplazar una versión, pero no impide AGREGAR otra versión ni un marcador de
  // borrado sobre la misma clave: ninguna de las dos cosas la hace una publicación sana.
  const versionsByKey = new Map<string, { versions: number; hasDeleteMarker: boolean }>();
  for (const entry of evidence.objectVersions ?? []) {
    // Una «carpeta» que crea la consola del bucket no es un manifiesto.
    if (entry.objectKey.endsWith('/')) continue;
    const seen = versionsByKey.get(entry.objectKey) ?? { versions: 0, hasDeleteMarker: false };
    if (entry.isDeleteMarker) seen.hasDeleteMarker = true;
    else seen.versions += 1;
    versionsByKey.set(entry.objectKey, seen);
  }
  for (const [objectKey, seen] of [...versionsByKey.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const manifestNumber = parseArchivedObjectKey(objectKey)?.manifestNumber ?? null;
    if (seen.versions > 1) report('MANIFEST_HAS_MULTIPLE_VERSIONS', manifestNumber);
    if (seen.hasDeleteMarker) report('MANIFEST_HAS_DELETE_MARKER', manifestNumber);
  }

  const keys = [...evidence.archivedKeys].sort(byNumberThenHash);

  // Cada cuerpo se puede leer, coincide con su nombre y su hash recalculado es el del nombre.
  const consistent = new Map<string, ArchivedManifest>();
  for (const key of keys) {
    if (!evidence.archivedManifests.has(key.objectKey)) continue;
    const manifest = evidence.archivedManifests.get(key.objectKey) ?? null;
    if (manifest === null) {
      report('UNREADABLE_MANIFEST', key.manifestNumber);
      continue;
    }
    const matchesName =
      manifest.organizationId === organizationId &&
      key.organizationId === organizationId &&
      manifest.manifestNumber === key.manifestNumber &&
      manifest.manifestHash === key.manifestHash &&
      computeManifestHash(manifest) === manifest.manifestHash;
    if (matchesName) consistent.set(key.objectKey, manifest);
    else report('MANIFEST_CONTENT_MISMATCH', key.manifestNumber);
  }

  // Huérfanos legítimos (ver arriba): `sibling` repite un número de la base; `next` es el siguiente al último.
  const ledgerByNumber = new Map(
    evidence.localAnchors.map((anchor) => [anchor.manifestNumber, anchor]),
  );
  const ledgerNewest = evidence.localAnchors.reduce<LocalAnchor | null>(
    (newest, anchor) =>
      newest === null || anchor.manifestNumber > newest.manifestNumber ? anchor : newest,
    null,
  );
  const tolerated = new Map<string, 'sibling' | 'next'>();
  for (const key of keys) {
    const manifest = consistent.get(key.objectKey);
    if (manifest === undefined) continue;
    const inLedger = ledgerByNumber.get(key.manifestNumber);
    if (inLedger !== undefined) {
      // Solo es un hermano si el manifiesto que la base registra SÍ está en el bucket: si no, este objeto es el
      // único con ese número y es una discrepancia, no un huérfano.
      const ledgerEntryIsArchived = keys.some(
        (other) =>
          other.manifestNumber === key.manifestNumber &&
          other.manifestHash === inLedger.manifestHash,
      );
      const isSibling =
        ledgerEntryIsArchived &&
        inLedger.manifestHash !== key.manifestHash &&
        manifest.prevManifestHash === inLedger.prevManifestHash &&
        manifest.anchoredSeq <= inLedger.anchoredSeq;
      if (isSibling) tolerated.set(key.objectKey, 'sibling');
    } else if (
      ledgerNewest !== null &&
      key.manifestNumber === ledgerNewest.manifestNumber + 1n &&
      manifest.prevManifestHash === ledgerNewest.manifestHash
    ) {
      tolerated.set(key.objectKey, 'next');
    } else if (
      // La primera ancla de una organización que no llegó a confirmarse: sin registro local, es el número 1 que
      // apunta al génesis y el ÚNICO objeto del bucket. Con más objetos ya sería una tabla vaciada.
      ledgerNewest === null &&
      key.manifestNumber === 1n &&
      manifest.prevManifestHash === GENESIS_HASH &&
      keys.length === 1
    ) {
      tolerated.set(key.objectKey, 'next');
    }
  }

  // Lo que se compara entre sí: sin los hermanos tolerados, que repiten un número.
  const comparable = keys.filter((key) => tolerated.get(key.objectKey) !== 'sibling');
  const numbers = [...new Set(comparable.map((key) => key.manifestNumber))];

  // Dos objetos con el mismo número y hash distinto: dos historias del mismo manifiesto.
  // Varios intentos fallidos seguidos del mismo número («next») apuntan al mismo manifiesto anterior: no se
  // acusan entre sí.
  for (const number of numbers) {
    const hashes = new Set(
      comparable
        .filter((key) => key.manifestNumber === number && tolerated.get(key.objectKey) !== 'next')
        .map((key) => key.manifestHash),
    );
    if (hashes.size > 1) report('DUPLICATE_MANIFEST_NUMBER', number);
  }

  // Números consecutivos: el trabajo diario no se salta ninguno.
  for (let index = 1; index < numbers.length; index += 1) {
    const previous = numbers[index - 1];
    const current = numbers[index];
    if (previous !== undefined && current !== undefined && current !== previous + 1n) {
      report('MANIFEST_NUMBER_GAP', current);
    }
  }

  // Encadenamiento entre manifiestos consecutivos que se leyeron.
  const readable = new Map<bigint, ArchivedManifest>();
  for (const key of comparable) {
    const manifest = consistent.get(key.objectKey);
    if (manifest !== undefined) readable.set(key.manifestNumber, manifest);
  }
  for (const [number, manifest] of readable) {
    const previous = readable.get(number - 1n);
    if (previous !== undefined && manifest.prevManifestHash !== previous.manifestHash) {
      report('MANIFEST_LINK_BROKEN', number);
    }
  }

  // La cabeza anclada y la fecha no retroceden de un manifiesto al siguiente: un manifiesto con `seq` 0, o con una
  // fecha anterior, entre otros reales no es de la historia de la cadena.
  const orderedNumbers = [...readable.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (let index = 1; index < orderedNumbers.length; index += 1) {
    const previousNumber = orderedNumbers[index - 1];
    const currentNumber = orderedNumbers[index];
    const previous = previousNumber === undefined ? undefined : readable.get(previousNumber);
    const current = currentNumber === undefined ? undefined : readable.get(currentNumber);
    if (previous === undefined || current === undefined || currentNumber === undefined) continue;
    if (
      current.anchoredSeq < previous.anchoredSeq ||
      current.anchoredAtMicros < previous.anchoredAtMicros
    ) {
      report('MANIFEST_ORDER_VIOLATION', currentNumber);
    }
  }
  // Y ninguna fecha está en el futuro: una fecha lejana taparía `ANCHOR_STALE` en el más reciente.
  const latestAllowedMs = evidence.now.getTime() + ANCHOR_FUTURE_TOLERANCE_MS;
  for (const manifest of consistent.values()) {
    const anchoredAtMs = Number(manifest.anchoredAtMicros / MICROSECONDS_PER_MILLISECOND);
    if (anchoredAtMs > latestAllowedMs) report('MANIFEST_DATE_IN_FUTURE', manifest.manifestNumber);
  }

  // Bucket contra registro local, en ambos sentidos y solo sobre el tramo que el registro local cubre.
  const archivedHashes = new Map<bigint, Set<string>>();
  for (const key of keys) {
    const hashes = archivedHashes.get(key.manifestNumber) ?? new Set<string>();
    hashes.add(key.manifestHash);
    archivedHashes.set(key.manifestNumber, hashes);
  }
  for (const anchor of evidence.localAnchors) {
    if (archivedHashes.get(anchor.manifestNumber)?.has(anchor.manifestHash) !== true) {
      report('LEDGER_ENTRY_NOT_IN_BUCKET', anchor.manifestNumber);
    }
  }
  // Sin ninguna ancla local, todo manifiesto del bucket es ajeno a la base (por ejemplo, tabla vaciada).
  const oldestLocal = evidence.localAnchors.reduce<bigint>(
    (lowest, anchor) => (anchor.manifestNumber < lowest ? anchor.manifestNumber : lowest),
    evidence.localAnchors[0]?.manifestNumber ?? 0n,
  );
  for (const key of comparable) {
    if (tolerated.has(key.objectKey)) continue;
    const local = ledgerByNumber.get(key.manifestNumber);
    if (key.manifestNumber >= oldestLocal && local?.manifestHash !== key.manifestHash) {
      report('BUCKET_ENTRY_NOT_IN_LEDGER', key.manifestNumber);
    }
  }

  // El evento anclado sigue existiendo con ese hash (también el de un huérfano tolerado).
  for (const manifest of consistent.values()) {
    if (manifest.anchoredSeq === 0n) continue;
    const eventHash = evidence.eventHashes.get(manifest.anchoredSeq.toString());
    if (eventHash === undefined || eventHash === null) {
      report('ANCHORED_EVENT_MISSING', manifest.manifestNumber);
    } else if (eventHash !== manifest.anchoredHash) {
      report('ANCHORED_EVENT_HASH_MISMATCH', manifest.manifestNumber);
    }
  }

  // La cadena no retrocede respecto de ningún ancla y el más reciente no está atrasado.
  for (const manifest of consistent.values()) {
    if (manifest.anchoredSeq > evidence.headSeq)
      report('CHAIN_BEHIND_ANCHOR', manifest.manifestNumber);
  }
  const newestNumber = [...readable.keys()].reduce<bigint | null>(
    (highest, number) => (highest === null || number > highest ? number : highest),
    null,
  );
  const newest = newestNumber === null ? undefined : readable.get(newestNumber);
  if (newestNumber !== null && newest !== undefined) {
    const anchoredAtMs = Number(newest.anchoredAtMicros / MICROSECONDS_PER_MILLISECOND);
    if (evidence.now.getTime() - anchoredAtMs > ANCHOR_STALE_AFTER_MS) {
      report('ANCHOR_STALE', newestNumber);
    }
  }

  return { findings, toleratedOrphans: tolerated.size };
}
