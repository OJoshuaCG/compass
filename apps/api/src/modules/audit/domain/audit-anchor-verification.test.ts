/**
 * SENSIBLE (ruta protegida: auditoría). Esta prueba la debe revisar una persona.
 *
 * Protege la verificación del ancla externa (ADR 0042): cada forma de manipular o perder la bitácora o su
 * copia inmutable tiene un código de hallazgo propio, una ancla sana no produce ninguno, y el hash del
 * manifiesto se recalcula para que reescribir la misma clave del bucket no pase inadvertido.
 */
import { describe, expect, it } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import { toAuditAnchorManifest } from './audit-anchor.js';
import type { AuditAnchor } from './audit-anchor.js';
import {
  ANCHOR_FUTURE_TOLERANCE_MS,
  ANCHOR_STALE_AFTER_MS,
  computeManifestHash,
  findAnchorProblems,
  parseArchivedManifest,
  parseArchivedObjectKey,
} from './audit-anchor-verification.js';
import type {
  ArchivedManifest,
  ArchivedObjectKey,
  LocalAnchor,
  OrganizationAnchorEvidence,
} from './audit-anchor-verification.js';

const ORG = asOrganizationId('0198aaaa-0000-7000-8000-000000000001');
const OTHER_ORG = '0198aaaa-0000-7000-8000-000000000002';
const GENESIS = '00'.repeat(32);
const FIRST_ANCHOR_MICROS = 1_796_100_000_000_000n;
const MICROS_PER_DAY = 86_400_000_000n;
const SEQ_PER_ANCHOR = 10n;
const EVENTS_AFTER_LAST_ANCHOR = 5n;

const hexByte = (value: number): string => value.toString(16).padStart(2, '0').repeat(32);

interface ManifestSpec {
  readonly number: bigint;
  readonly prev: string;
  readonly seq?: bigint;
  readonly anchoredHash?: string;
  readonly anchoredAtMicros?: bigint;
}

/** Un manifiesto con su hash recalculado como lo hace la base: es el que una ancla sana publica. */
function manifestOf(spec: ManifestSpec): ArchivedManifest {
  const withoutHash = {
    organizationId: ORG,
    manifestNumber: spec.number,
    anchoredSeq: spec.seq ?? spec.number * SEQ_PER_ANCHOR,
    anchoredHash: spec.anchoredHash ?? hexByte(Number(spec.number)),
    prevManifestHash: spec.prev,
    anchoredAtMicros:
      spec.anchoredAtMicros ?? FIRST_ANCHOR_MICROS + (spec.number - 1n) * MICROS_PER_DAY,
    manifestHash: '',
  };
  return { ...withoutHash, manifestHash: computeManifestHash(withoutHash) };
}

/** Historia sana: cada manifiesto apunta al hash del anterior. */
function healthyChain(count: number): ArchivedManifest[] {
  const chain: ArchivedManifest[] = [];
  for (let index = 1; index <= count; index += 1) {
    chain.push(manifestOf({ number: BigInt(index), prev: chain.at(-1)?.manifestHash ?? GENESIS }));
  }
  return chain;
}

function keyOf(manifest: ArchivedManifest): ArchivedObjectKey {
  const key = parseArchivedObjectKey(
    `audit-anchors/${ORG}/${manifest.manifestNumber.toString().padStart(12, '0')}-${manifest.manifestHash}.json`,
  );
  if (key === null) throw new Error('test fixture produced an invalid key');
  return key;
}

const localOf = (manifest: ArchivedManifest): LocalAnchor => ({
  manifestNumber: manifest.manifestNumber,
  manifestHash: manifest.manifestHash,
  prevManifestHash: manifest.prevManifestHash,
  anchoredSeq: manifest.anchoredSeq,
});

/** Evidencia de una organización sana a partir de lo publicado; el registro local coincide por omisión. */
function evidenceOf(
  bucket: readonly ArchivedManifest[],
  ledger: readonly ArchivedManifest[] = bucket,
): OrganizationAnchorEvidence {
  const last = bucket.at(-1);
  if (last === undefined) throw new Error('test fixture needs at least one manifest');
  return {
    organizationId: ORG,
    now: new Date(Number(last.anchoredAtMicros / 1000n) + 60 * 60 * 1000),
    archivedKeys: bucket.map(keyOf),
    unrecognizedObjectCount: 0,
    archivedManifests: new Map(bucket.map((manifest) => [keyOf(manifest).objectKey, manifest])),
    localAnchors: ledger.map(localOf),
    eventHashes: new Map(
      bucket.map((manifest) => [manifest.anchoredSeq.toString(), manifest.anchoredHash]),
    ),
    headSeq: last.anchoredSeq + EVENTS_AFTER_LAST_ANCHOR,
  };
}

const codesOf = (evidence: OrganizationAnchorEvidence): string[] =>
  findAnchorProblems(evidence).findings.map(
    (finding) =>
      `${finding.code}${finding.manifestNumber === null ? '' : `:${String(finding.manifestNumber)}`}`,
  );

/** Cambia el cuerpo de un objeto sin cambiar su nombre: lo que haría quien reescribe la misma clave. */
function withRewrittenBody(
  evidence: OrganizationAnchorEvidence,
  index: number,
  mutation: Partial<ArchivedManifest>,
): OrganizationAnchorEvidence {
  const key = evidence.archivedKeys[index];
  const body = key === undefined ? undefined : evidence.archivedManifests.get(key.objectKey);
  if (key === undefined || body === undefined || body === null) throw new Error('fixture');
  const archivedManifests = new Map(evidence.archivedManifests);
  archivedManifests.set(key.objectKey, { ...body, ...mutation });
  return { ...evidence, archivedManifests };
}

describe('computeManifestHash', () => {
  it('matches the hash the database assigns (PostgreSQL audit_anchor_hash, migration 0033)', () => {
    // Valor fijo calculado por PostgreSQL 18 con audit_anchor_hash(decode(repeat('00', 32), 'hex'), ORG, 1, 10,
    // decode(repeat('01', 32), 'hex'), to_timestamp(1796100000)). Si cambia la fórmula aquí o allá, esta prueba falla
    // sin necesitar contenedores; la de integración la compara además con anclas que genera la propia base.
    expect(
      computeManifestHash({
        organizationId: ORG,
        manifestNumber: 1n,
        anchoredSeq: 10n,
        anchoredHash: hexByte(1),
        prevManifestHash: GENESIS,
        anchoredAtMicros: 1_796_100_000_000_000n,
        manifestHash: '',
      }),
    ).toBe('6d67653dbaced0b11de1b82482f349f6b7bcd19ebb64096303d115b3526b4a96');
  });

  it('changes when any field changes', () => {
    const base = manifestOf({ number: 3n, prev: hexByte(2) });
    const variants: Partial<ArchivedManifest>[] = [
      { prevManifestHash: hexByte(9) },
      { organizationId: OTHER_ORG },
      { manifestNumber: 4n },
      { anchoredSeq: 31n },
      { anchoredHash: hexByte(9) },
      { anchoredAtMicros: base.anchoredAtMicros + 1n },
    ];

    for (const variant of variants) {
      expect(computeManifestHash({ ...base, ...variant })).not.toBe(base.manifestHash);
    }
  });
});

describe('findAnchorProblems', () => {
  it('reports nothing for a healthy anchor history', () => {
    expect(codesOf(evidenceOf(healthyChain(3)))).toEqual([]);
  });

  it('reports nothing when the organization had no events at the first anchor', () => {
    const empty = manifestOf({ number: 1n, prev: GENESIS, seq: 0n, anchoredHash: GENESIS });

    expect(codesOf({ ...evidenceOf([empty]), headSeq: 0n, eventHashes: new Map() })).toEqual([]);
  });

  it('detects a rewritten body under the SAME key even when it matches the rewritten chain', () => {
    // Quien reescribe la cadena y vuelve a publicar la misma clave con el `anchoredHash` nuevo: el nombre, los
    // encadenamientos, el registro local y el evento de la base coinciden con el cuerpo falsificado. Solo el hash
    // recalculado lo delata.
    const evidence = evidenceOf(healthyChain(3));
    const forged = withRewrittenBody(evidence, 2, { anchoredHash: hexByte(0xee) });
    const eventHashes = new Map(forged.eventHashes);
    eventHashes.set('30', hexByte(0xee));

    expect(codesOf({ ...forged, eventHashes })).toEqual(['MANIFEST_CONTENT_MISMATCH:3']);
  });

  it('detects a rewritten body even when only the date moves, to hide a stale anchor', () => {
    const evidence = evidenceOf(healthyChain(3));
    const forged = withRewrittenBody(evidence, 2, {
      anchoredAtMicros: FIRST_ANCHOR_MICROS + 400n * MICROS_PER_DAY,
    });

    expect(codesOf(forged)).toEqual(['MANIFEST_CONTENT_MISMATCH:3']);
  });

  it('detects an anchored event that no longer exists', () => {
    const evidence = evidenceOf(healthyChain(3));
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('20', null);

    expect(codesOf({ ...evidence, eventHashes })).toEqual(['ANCHORED_EVENT_MISSING:2']);
  });

  it('detects an anchored event whose hash changed', () => {
    const evidence = evidenceOf(healthyChain(3));
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('30', hexByte(0xee));

    expect(codesOf({ ...evidence, eventHashes })).toEqual(['ANCHORED_EVENT_HASH_MISMATCH:3']);
  });

  it('detects a chain that is shorter than what was anchored (recent events deleted)', () => {
    expect(codesOf({ ...evidenceOf(healthyChain(3)), headSeq: 25n })).toContain(
      'CHAIN_BEHIND_ANCHOR:3',
    );
  });

  it('accepts a chain that grew since the last anchor', () => {
    expect(codesOf({ ...evidenceOf(healthyChain(3)), headSeq: 1_000_000n })).toEqual([]);
  });

  it('detects a restored old database: the bucket has anchors the ledger does not', () => {
    const chain = healthyChain(4);

    // El registro local se quedó en el 2, el bucket llega al 4: dos o más por delante no es un huérfano.
    expect(codesOf(evidenceOf(chain, chain.slice(0, 2)))).toContain('BUCKET_ENTRY_NOT_IN_LEDGER:4');
  });

  it('detects an emptied ledger: every manifest in the bucket is foreign to the database', () => {
    const chain = healthyChain(3);

    expect(codesOf(evidenceOf(chain, []))).toEqual([
      'BUCKET_ENTRY_NOT_IN_LEDGER:1',
      'BUCKET_ENTRY_NOT_IN_LEDGER:2',
      'BUCKET_ENTRY_NOT_IN_LEDGER:3',
    ]);
  });

  it('detects a ledger entry that the bucket does not have', () => {
    const chain = healthyChain(3);
    const evidence = evidenceOf(chain);
    const archivedKeys = evidence.archivedKeys.filter((key) => key.manifestNumber !== 3n);

    expect(codesOf({ ...evidence, archivedKeys })).toContain('LEDGER_ENTRY_NOT_IN_BUCKET:3');
  });

  it('detects a ledger entry whose hash differs from the one in the bucket', () => {
    const evidence = evidenceOf(healthyChain(3));
    const localAnchors = evidence.localAnchors.map((anchor) =>
      anchor.manifestNumber === 2n ? { ...anchor, manifestHash: hexByte(0xdd) } : anchor,
    );

    expect(codesOf({ ...evidence, localAnchors })).toEqual(
      expect.arrayContaining(['LEDGER_ENTRY_NOT_IN_BUCKET:2', 'BUCKET_ENTRY_NOT_IN_LEDGER:2']),
    );
  });

  it('only compares the stretch the ledger covers, so a trimmed ledger window is not an alarm', () => {
    const chain = healthyChain(5);

    expect(codesOf(evidenceOf(chain, chain.slice(2)))).toEqual([]);
  });

  it('detects two objects with the same manifest number that are not a benign orphan', () => {
    const chain = healthyChain(3);
    // Otro manifiesto número 2, consistente, pero que ancla una cabeza MÁS NUEVA que la de la base.
    const rival = manifestOf({
      number: 2n,
      prev: chain[0]?.manifestHash ?? GENESIS,
      seq: 29n,
      anchoredHash: hexByte(0x77),
    });
    const evidence = evidenceOf([...chain, rival], chain);

    expect(codesOf(evidence)).toContain('DUPLICATE_MANIFEST_NUMBER:2');
  });

  it('detects a gap in the manifest numbers', () => {
    const chain = healthyChain(4);
    const evidence = evidenceOf(chain);
    const archivedKeys = evidence.archivedKeys.filter((key) => key.manifestNumber !== 3n);

    expect(codesOf({ ...evidence, archivedKeys })).toContain('MANIFEST_NUMBER_GAP:4');
  });

  it('detects a manifest that does not point to the previous manifest', () => {
    const [first, second] = healthyChain(2);
    if (first === undefined || second === undefined) throw new Error('fixture');
    // Un tercero consistente consigo mismo, pero que apunta a otro manifiesto anterior.
    const third = manifestOf({ number: 3n, prev: hexByte(0xaa) });

    expect(codesOf(evidenceOf([first, second, third]))).toEqual(['MANIFEST_LINK_BROKEN:3']);
  });

  it('detects a body that does not match its name', () => {
    const evidence = evidenceOf(healthyChain(3));
    const mutations: Partial<ArchivedManifest>[] = [
      { manifestHash: hexByte(0xbb) },
      { manifestNumber: 9n },
      { organizationId: OTHER_ORG },
    ];

    for (const mutation of mutations) {
      expect(codesOf(withRewrittenBody(evidence, 1, mutation))).toContain(
        'MANIFEST_CONTENT_MISMATCH:2',
      );
    }
  });

  it('detects a name that belongs to another organization even if the body looks fine', () => {
    const evidence = evidenceOf(healthyChain(2));
    const key = evidence.archivedKeys[1];
    if (key === undefined) throw new Error('fixture');
    const foreign: ArchivedObjectKey = { ...key, organizationId: OTHER_ORG };
    const archivedKeys = [evidence.archivedKeys[0], foreign].filter(
      (item): item is ArchivedObjectKey => item !== undefined,
    );

    expect(codesOf({ ...evidence, archivedKeys })).toContain('MANIFEST_CONTENT_MISMATCH:2');
  });

  it('detects an object whose body could not be parsed', () => {
    const evidence = evidenceOf(healthyChain(3));
    const key = evidence.archivedKeys[0];
    if (key === undefined) throw new Error('fixture');
    const archivedManifests = new Map(evidence.archivedManifests);
    archivedManifests.set(key.objectKey, null);

    expect(codesOf({ ...evidence, archivedManifests })).toContain('UNREADABLE_MANIFEST:1');
  });

  it('detects objects under the organization prefix that are not manifests', () => {
    expect(codesOf({ ...evidenceOf(healthyChain(3)), unrecognizedObjectCount: 2 })).toEqual([
      'UNRECOGNIZED_OBJECT',
      'UNRECOGNIZED_OBJECT',
    ]);
  });

  it('detects a latest manifest older than the daily margin, and accepts one just inside it', () => {
    const evidence = evidenceOf(healthyChain(3));
    const last = evidence.archivedKeys.at(-1);
    const manifest =
      last === undefined ? undefined : evidence.archivedManifests.get(last.objectKey);
    if (manifest === undefined || manifest === null) throw new Error('fixture');
    const anchoredAtMs = Number(manifest.anchoredAtMicros / 1000n);

    expect(
      codesOf({ ...evidence, now: new Date(anchoredAtMs + ANCHOR_STALE_AFTER_MS + 1) }),
    ).toContain('ANCHOR_STALE:3');
    expect(codesOf({ ...evidence, now: new Date(anchoredAtMs + ANCHOR_STALE_AFTER_MS) })).toEqual(
      [],
    );
  });

  it('never puts hashes or object keys in a finding', () => {
    const evidence = evidenceOf(healthyChain(3));
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('30', hexByte(0xee));

    const serialized = JSON.stringify(
      findAnchorProblems({ ...evidence, eventHashes }).findings.map((finding) => ({
        ...finding,
        manifestNumber: String(finding.manifestNumber),
      })),
    );

    expect(serialized).not.toMatch(/[0-9a-f]{64}/);
    expect(serialized).not.toContain('audit-anchors');
  });
});

describe('findAnchorProblems: versions and delete markers of the bucket', () => {
  const version = (objectKey: string) => ({ objectKey, isDeleteMarker: false });
  const marker = (objectKey: string) => ({ objectKey, isDeleteMarker: true });

  it('reports nothing when every key has exactly one version and no delete marker', () => {
    const chain = healthyChain(3);

    expect(
      codesOf({
        ...evidenceOf(chain),
        objectVersions: chain.map((m) => version(keyOf(m).objectKey)),
      }),
    ).toEqual([]);
  });

  it('reports a second version and a delete marker with the number of the manifest', () => {
    const chain = healthyChain(3);
    const [first, second] = [
      keyOf(chain[0] as never).objectKey,
      keyOf(chain[1] as never).objectKey,
    ];

    expect(
      codesOf({
        ...evidenceOf(chain),
        objectVersions: [
          ...chain.map((m) => version(keyOf(m).objectKey)),
          version(first),
          marker(second),
        ],
      }),
    ).toEqual(['MANIFEST_HAS_MULTIPLE_VERSIONS:1', 'MANIFEST_HAS_DELETE_MARKER:2']);
  });

  it('counts the delete marker apart from the versions: a key with one version and a marker is only the marker', () => {
    const chain = healthyChain(2);
    const first = keyOf(chain[0] as never).objectKey;

    expect(
      codesOf({
        ...evidenceOf(chain),
        objectVersions: [
          version(first),
          marker(first),
          version(keyOf(chain[1] as never).objectKey),
        ],
      }),
    ).toEqual(['MANIFEST_HAS_DELETE_MARKER:1']);
  });

  it('reports a key that is not a manifest without a number, and ignores the folder placeholder', () => {
    const chain = healthyChain(1);

    expect(
      codesOf({
        ...evidenceOf(chain),
        objectVersions: [
          version(keyOf(chain[0] as never).objectKey),
          version(`audit-anchors/${ORG}/`),
          version(`audit-anchors/${ORG}/otra-cosa.txt`),
          version(`audit-anchors/${ORG}/otra-cosa.txt`),
        ],
      }),
    ).toEqual(['MANIFEST_HAS_MULTIPLE_VERSIONS']);
  });
});

describe('findAnchorProblems: manifests published but never confirmed (ADR 0042)', () => {
  it('tolerates the next manifest when it points to the newest one of the ledger, and counts it', () => {
    const chain = healthyChain(3);
    const orphan = manifestOf({ number: 4n, prev: chain[2]?.manifestHash ?? GENESIS });

    const result = findAnchorProblems(evidenceOf([...chain, orphan], chain));

    expect(result.findings).toEqual([]);
    expect(result.toleratedOrphans).toBe(1);
  });

  it('does not tolerate the next manifest when it points elsewhere', () => {
    const chain = healthyChain(3);
    const stranger = manifestOf({ number: 4n, prev: hexByte(0xaa) });

    expect(codesOf(evidenceOf([...chain, stranger], chain))).toContain(
      'BUCKET_ENTRY_NOT_IN_LEDGER:4',
    );
  });

  it('still checks the anchored event of a tolerated orphan, so a restored database cannot pass as one', () => {
    const chain = healthyChain(3);
    const orphan = manifestOf({
      number: 4n,
      prev: chain[2]?.manifestHash ?? GENESIS,
      seq: 9999n,
      anchoredHash: hexByte(0xab),
    });
    const base = evidenceOf([...chain, orphan], chain);
    // El evento 9999 no existe en la cadena de la base.
    const eventHashes = new Map(base.eventHashes);
    eventHashes.delete('9999');
    const evidence = { ...base, eventHashes };

    expect(codesOf({ ...evidence, headSeq: 40n })).toEqual(
      expect.arrayContaining(['ANCHORED_EVENT_MISSING:4', 'CHAIN_BEHIND_ANCHOR:4']),
    );
  });

  it('tolerates a sibling with the same number, the same previous manifest and an older or equal head', () => {
    const chain = healthyChain(3);
    const sibling = manifestOf({
      number: 3n,
      prev: chain[1]?.manifestHash ?? GENESIS,
      seq: 28n,
      anchoredHash: hexByte(0x66),
    });
    const evidence = evidenceOf([...chain, sibling], chain);
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('28', hexByte(0x66));

    const result = findAnchorProblems({ ...evidence, eventHashes });

    expect(result.findings).toEqual([]);
    expect(result.toleratedOrphans).toBe(1);
  });

  it('does not tolerate a sibling that anchors a newer head than the ledger has', () => {
    const chain = healthyChain(3);
    const sibling = manifestOf({
      number: 3n,
      prev: chain[1]?.manifestHash ?? GENESIS,
      seq: 31n,
      anchoredHash: hexByte(0x66),
    });
    const evidence = evidenceOf([...chain, sibling], chain);
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('31', hexByte(0x66));

    expect(codesOf({ ...evidence, eventHashes })).toContain('DUPLICATE_MANIFEST_NUMBER:3');
  });

  it('does not tolerate a sibling that points to a different previous manifest', () => {
    const chain = healthyChain(3);
    const sibling = manifestOf({
      number: 3n,
      prev: hexByte(0xaa),
      seq: 28n,
      anchoredHash: hexByte(0x66),
    });
    const evidence = evidenceOf([...chain, sibling], chain);
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('28', hexByte(0x66));

    expect(codesOf({ ...evidence, eventHashes })).toContain('DUPLICATE_MANIFEST_NUMBER:3');
  });

  it('does not tolerate an orphan whose own hash does not match its body', () => {
    const chain = healthyChain(3);
    const orphan = manifestOf({ number: 4n, prev: chain[2]?.manifestHash ?? GENESIS });
    const evidence = withRewrittenBody(evidenceOf([...chain, orphan], chain), 3, {
      anchoredHash: hexByte(0xee),
    });

    expect(codesOf(evidence)).toContain('MANIFEST_CONTENT_MISMATCH:4');
    expect(findAnchorProblems(evidence).toleratedOrphans).toBe(0);
  });
});

describe('findAnchorProblems: order, dates, first anchors and repeated failures', () => {
  it('detects a manifest that anchors an older head than the previous one (a fake slipped in between real ones)', () => {
    const [first, second] = healthyChain(2);
    if (first === undefined || second === undefined) throw new Error('fixture');
    const third = manifestOf({
      number: 3n,
      prev: second.manifestHash,
      seq: 5n,
      anchoredHash: hexByte(3),
    });

    expect(codesOf({ ...evidenceOf([first, second, third]), headSeq: 100n })).toEqual([
      'MANIFEST_ORDER_VIOLATION:3',
    ]);
  });

  it('detects a manifest with head 0 after real ones', () => {
    const [first, second] = healthyChain(2);
    if (first === undefined || second === undefined) throw new Error('fixture');
    const third = manifestOf({
      number: 3n,
      prev: second.manifestHash,
      seq: 0n,
      anchoredHash: GENESIS,
    });

    expect(codesOf({ ...evidenceOf([first, second, third]), headSeq: 100n })).toEqual([
      'MANIFEST_ORDER_VIOLATION:3',
    ]);
  });

  it('detects a manifest dated before the previous one', () => {
    const [first, second] = healthyChain(2);
    if (first === undefined || second === undefined) throw new Error('fixture');
    const third = manifestOf({
      number: 3n,
      prev: second.manifestHash,
      anchoredAtMicros: first.anchoredAtMicros - 1n,
    });

    expect(codesOf(evidenceOf([first, second, third]))).toContain('MANIFEST_ORDER_VIOLATION:3');
  });

  it('detects a manifest dated in the future, which would otherwise hide a stale anchor', () => {
    const [first, second] = healthyChain(2);
    if (first === undefined || second === undefined) throw new Error('fixture');
    const forever = manifestOf({
      number: 3n,
      prev: second.manifestHash,
      anchoredAtMicros: FIRST_ANCHOR_MICROS + 4000n * MICROS_PER_DAY,
    });

    // El reloj de quien verifica es el de un día normal, justo después del segundo manifiesto.
    const now = new Date(Number(second.anchoredAtMicros / 1000n) + 60 * 60 * 1000);

    expect(codesOf({ ...evidenceOf([first, second, forever]), now })).toContain(
      'MANIFEST_DATE_IN_FUTURE:3',
    );
  });

  it('accepts a date slightly ahead of the verifier clock, within the tolerance', () => {
    const evidence = evidenceOf(healthyChain(3));
    const last = evidence.archivedKeys.at(-1);
    const manifest =
      last === undefined ? undefined : evidence.archivedManifests.get(last.objectKey);
    if (manifest === undefined || manifest === null) throw new Error('fixture');
    const anchoredAtMs = Number(manifest.anchoredAtMicros / 1000n);

    expect(
      codesOf({ ...evidence, now: new Date(anchoredAtMs - ANCHOR_FUTURE_TOLERANCE_MS) }),
    ).toEqual([]);
    expect(
      codesOf({ ...evidence, now: new Date(anchoredAtMs - ANCHOR_FUTURE_TOLERANCE_MS - 1) }),
    ).toContain('MANIFEST_DATE_IN_FUTURE:3');
  });

  it('tolerates the very first anchor of an organization when its confirmation failed', () => {
    const first = manifestOf({ number: 1n, prev: GENESIS });

    const result = findAnchorProblems(evidenceOf([first], []));

    expect(result.findings).toEqual([]);
    expect(result.toleratedOrphans).toBe(1);
  });

  it('does not tolerate a first anchor that does not point to the genesis', () => {
    const odd = manifestOf({ number: 1n, prev: hexByte(0xaa) });

    expect(codesOf(evidenceOf([odd], []))).toContain('BUCKET_ENTRY_NOT_IN_LEDGER:1');
  });

  it('tolerates several failed attempts at the same next number, without accusing them of being duplicates', () => {
    const chain = healthyChain(3);
    const previous = chain[2]?.manifestHash ?? GENESIS;
    const attemptOne = manifestOf({
      number: 4n,
      prev: previous,
      seq: 35n,
      anchoredHash: hexByte(0x41),
    });
    const attemptTwo = manifestOf({
      number: 4n,
      prev: previous,
      seq: 36n,
      anchoredHash: hexByte(0x42),
    });
    const evidence = evidenceOf([...chain, attemptOne, attemptTwo], chain);
    const eventHashes = new Map(evidence.eventHashes);
    eventHashes.set('35', hexByte(0x41));
    eventHashes.set('36', hexByte(0x42));

    const result = findAnchorProblems({ ...evidence, eventHashes, headSeq: 40n });

    expect(result.findings).toEqual([]);
    expect(result.toleratedOrphans).toBe(2);
  });

  it('reports an archive larger than what a run verifies', () => {
    expect(codesOf({ ...evidenceOf(healthyChain(3)), archiveTooLarge: true })).toEqual([
      'ARCHIVE_TOO_LARGE',
    ]);
  });
});

describe('parseArchivedObjectKey', () => {
  it('reads the organization, the number and the hash from a manifest name', () => {
    const key = `audit-anchors/${ORG}/000000000012-${hexByte(0x99)}.json`;

    expect(parseArchivedObjectKey(key)).toEqual({
      objectKey: key,
      organizationId: ORG,
      manifestNumber: 12n,
      manifestHash: hexByte(0x99),
    });
  });

  it.each([
    'audit-anchors/not-an-org/000000000001-' + 'aa'.repeat(32) + '.json',
    `audit-anchors/${ORG}/1-${'aa'.repeat(32)}.json`,
    `audit-anchors/${ORG}/000000000001-${'AA'.repeat(32)}.json`,
    `audit-anchors/${ORG}/000000000001-${'aa'.repeat(32)}.json.bak`,
    `other-prefix/${ORG}/000000000001-${'aa'.repeat(32)}.json`,
    `audit-anchors/${ORG}/nested/000000000001-${'aa'.repeat(32)}.json`,
  ])('rejects %s', (key) => {
    expect(parseArchivedObjectKey(key)).toBeNull();
  });
});

describe('parseArchivedManifest', () => {
  const anchor: AuditAnchor = {
    organizationId: ORG,
    manifestNumber: 1n,
    anchoredSeq: 10n,
    anchoredHash: hexByte(1),
    prevManifestHash: GENESIS,
    manifestHash: hexByte(0x81),
    anchoredAtMicros: FIRST_ANCHOR_MICROS,
  };
  const valid = toAuditAnchorManifest(anchor).body;

  it('reads a published manifest', () => {
    expect(parseArchivedManifest(valid)).toMatchObject({
      organizationId: ORG,
      manifestNumber: 1n,
      anchoredSeq: 10n,
    });
  });

  it('accepts the largest bigint and rejects one more, which PostgreSQL could not store', () => {
    const body = (value: string) => JSON.stringify({ ...JSON.parse(valid), anchoredSeq: value });

    expect(parseArchivedManifest(body('9223372036854775807'))?.anchoredSeq).toBe(
      9223372036854775807n,
    );
    expect(parseArchivedManifest(body('9223372036854775808'))).toBeNull();
    expect(parseArchivedManifest(body('9999999999999999999'))).toBeNull();
  });

  it.each([
    ['not json', '{'],
    ['an array', '[]'],
    ['another format', valid.replace('compass.audit-anchor/v1', 'compass.audit-anchor/v2')],
    ['a missing field', JSON.stringify({ ...JSON.parse(valid), anchoredSeq: undefined })],
    ['a non-hex hash', JSON.stringify({ ...JSON.parse(valid), manifestHash: 'zz'.repeat(32) })],
    ['a signed number', JSON.stringify({ ...JSON.parse(valid), manifestNumber: '-1' })],
    ['a number instead of text', JSON.stringify({ ...JSON.parse(valid), anchoredSeq: 10 })],
  ])('rejects %s', (_label, body) => {
    expect(parseArchivedManifest(body)).toBeNull();
  });
});
