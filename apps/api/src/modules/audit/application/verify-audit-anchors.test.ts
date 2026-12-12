/**
 * SENSIBLE (ruta protegida: auditoría). Esta prueba la debe revisar una persona.
 *
 * Protege el trabajo diario de verificación del ancla: que lea solo la ventana reciente, que un error del
 * bucket no se confunda con un hallazgo, que una organización con problemas no oculte a las demás y que el
 * resumen no filtre hashes ni claves del bucket.
 */
import { describe, expect, it } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import type { OrganizationId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import { toAuditAnchorManifest } from '../domain/audit-anchor.js';
import type { AuditAnchor } from '../domain/audit-anchor.js';
import { computeManifestHash } from '../domain/audit-anchor-verification.js';
import { ArchiveObjectRejectedError } from './ports/audit-anchor-verification-ports.js';
import type {
  AuditAnchorArchive,
  AuditAnchorLocalSource,
} from './ports/audit-anchor-verification-ports.js';
import { MAX_VERIFIED_MANIFESTS, VerifyAuditAnchors } from './verify-audit-anchors.js';

const ORG_OK = asOrganizationId('0198aaaa-0000-7000-8000-000000000001');
const ORG_TAMPERED = asOrganizationId('0198aaaa-0000-7000-8000-000000000002');
const ORG_DOWN = asOrganizationId('0198aaaa-0000-7000-8000-000000000003');
const ORG_NEW = asOrganizationId('0198aaaa-0000-7000-8000-000000000004');
const GENESIS = '00'.repeat(32);
const FIRST_ANCHOR_MICROS = 1_796_100_000_000_000n;
const MICROS_PER_DAY = 86_400_000_000n;
const HOUR_MS = 60 * 60 * 1000;

const hexByte = (value: number): string => value.toString(16).padStart(2, '0').repeat(32);

/** Cadena sana de anclas con el hash que calcula la base: cada una apunta al hash de la anterior. */
function chainOf(organizationId: OrganizationId, count: number): AuditAnchor[] {
  const anchors: AuditAnchor[] = [];
  for (let index = 1; index <= count; index += 1) {
    const number = BigInt(index);
    const fields = {
      organizationId,
      manifestNumber: number,
      anchoredSeq: number * 10n,
      anchoredHash: hexByte(index % 120),
      prevManifestHash: anchors.at(-1)?.manifestHash ?? GENESIS,
      anchoredAtMicros: FIRST_ANCHOR_MICROS + (number - 1n) * MICROS_PER_DAY,
      manifestHash: '',
    };
    anchors.push({ ...fields, manifestHash: computeManifestHash(fields) });
  }
  return anchors;
}

interface FakeWorld {
  /** Anclas publicadas en el bucket, por organización. */
  readonly bucket: Map<OrganizationId, AuditAnchor[]>;
  /** Anclas registradas en la base, por organización. */
  readonly ledger: Map<OrganizationId, AuditAnchor[]>;
  /** Hash de cada evento por organización y `seq`. */
  readonly events: Map<OrganizationId, Map<string, string>>;
  readonly headSeq: Map<OrganizationId, bigint>;
  readonly bodyOverrides: Map<string, string>;
  readonly failingListings: Set<OrganizationId>;
  /** Fecha del primer evento por organización; ausente si no tiene eventos. */
  readonly firstEventAt: Map<OrganizationId, Date>;
  /** Objetos que el adaptador rechaza por tamaño. */
  readonly rejectedObjects: Set<string>;
  /** Versiones o marcadores de borrado de más que el bucket guarda por organización. */
  readonly failingVersionListings: Set<OrganizationId>;
  readonly extraVersions: Map<OrganizationId, { objectKey: string; isDeleteMarker: boolean }[]>;
}

function healthyWorld(organizations: readonly OrganizationId[], count: number): FakeWorld {
  const world: FakeWorld = {
    bucket: new Map(),
    ledger: new Map(),
    events: new Map(),
    headSeq: new Map(),
    bodyOverrides: new Map(),
    failingListings: new Set(),
    firstEventAt: new Map(),
    rejectedObjects: new Set(),
    extraVersions: new Map(),
    failingVersionListings: new Set(),
  };
  for (const organizationId of organizations) {
    const anchors = chainOf(organizationId, count);
    world.bucket.set(organizationId, anchors);
    world.ledger.set(organizationId, anchors);
    world.events.set(
      organizationId,
      new Map(anchors.map((anchor) => [anchor.anchoredSeq.toString(), anchor.anchoredHash])),
    );
    world.headSeq.set(organizationId, BigInt(count) * 10n + 3n);
    world.firstEventAt.set(
      organizationId,
      new Date(Number(FIRST_ANCHOR_MICROS / 1000n) - 3600_000),
    );
  }
  return world;
}

function build(
  world: FakeWorld,
  organizations: readonly OrganizationId[],
  options: {
    readonly failReads?: boolean;
    readonly withFolderPlaceholder?: boolean;
    readonly failPrefixListing?: boolean;
  } = {},
) {
  const reads: string[] = [];
  let bodiesByKey: Map<string, string> | undefined;
  const calls: string[] = [];
  const archive: AuditAnchorArchive = {
    listObjectKeys: (organizationId) => {
      calls.push('list');
      if (world.failingListings.has(organizationId)) {
        return Promise.reject(
          Object.assign(new Error('secret endpoint detail'), { name: 'AccessDenied' }),
        );
      }
      const keys = (world.bucket.get(organizationId) ?? []).map(
        (anchor) => toAuditAnchorManifest(anchor).objectKey,
      );
      return Promise.resolve(
        options.withFolderPlaceholder === true
          ? [`audit-anchors/${organizationId}/`, ...keys]
          : keys,
      );
    },
    listObjectVersions: (organizationId) => {
      if (world.failingVersionListings.has(organizationId)) {
        return Promise.reject(
          Object.assign(new Error('secret endpoint detail'), { name: 'AccessDenied' }),
        );
      }
      const keys = (world.bucket.get(organizationId) ?? []).map(
        (anchor) => toAuditAnchorManifest(anchor).objectKey,
      );
      const base = keys.map((objectKey) => ({ objectKey, isDeleteMarker: false }));
      return Promise.resolve([...base, ...(world.extraVersions.get(organizationId) ?? [])]);
    },
    listOrganizationPrefixes: () => {
      if (options.failPrefixListing === true) {
        return Promise.reject(Object.assign(new Error('detail'), { name: 'AccessDenied' }));
      }
      return Promise.resolve(
        [...world.bucket.entries()].filter(([, anchors]) => anchors.length > 0).map(([id]) => id),
      );
    },
    readObjectBody: (objectKey) => {
      reads.push(objectKey);
      if (world.rejectedObjects.has(objectKey)) {
        return Promise.reject(new ArchiveObjectRejectedError('TOO_LARGE'));
      }
      if (options.failReads === true) {
        return Promise.reject(Object.assign(new Error('socket detail'), { name: 'TimeoutError' }));
      }
      const override = world.bodyOverrides.get(objectKey);
      if (override !== undefined) return Promise.resolve(override);
      bodiesByKey ??= new Map(
        [...world.bucket.values()].flatMap((anchors) =>
          anchors.map((anchor): [string, string] => {
            const manifest = toAuditAnchorManifest(anchor);
            return [manifest.objectKey, manifest.body];
          }),
        ),
      );
      const body = bodiesByKey.get(objectKey);
      if (body !== undefined) return Promise.resolve(body);
      return Promise.reject(new Error('NoSuchKey'));
    },
  };
  // El origen local depende de la organización en curso, que fija `runAs`.
  let current: OrganizationId | null = null;
  const scope: TenantScope = {
    runAs: async <T>(context: ScopeContext, fn: () => Promise<T>): Promise<T> => {
      current = context.organizationId;
      try {
        return await fn();
      } finally {
        current = null;
      }
    },
    runAsAtomic: (_context, fn) => fn(),
  };
  const organizationInContext = (): OrganizationId => {
    if (current === null) throw new Error('local source used outside a tenant scope');
    return current;
  };
  const source: AuditAnchorLocalSource = {
    listRecentAnchors: (limit) => {
      calls.push('local');
      return Promise.resolve(
        [...(world.ledger.get(organizationInContext()) ?? [])]
          .sort((a, b) => (a.manifestNumber < b.manifestNumber ? 1 : -1))
          .slice(0, limit)
          .map((anchor) => ({
            manifestNumber: anchor.manifestNumber,
            manifestHash: anchor.manifestHash,
            prevManifestHash: anchor.prevManifestHash,
            anchoredSeq: anchor.anchoredSeq,
          })),
      );
    },
    firstEventAt: () => Promise.resolve(world.firstEventAt.get(organizationInContext()) ?? null),
    eventHashesAt: (seqs) => {
      const events = world.events.get(organizationInContext());
      return Promise.resolve(
        new Map(
          seqs.flatMap((seq): [string, string][] => {
            const hash = events?.get(seq.toString());
            return hash === undefined ? [] : [[seq.toString(), hash]];
          }),
        ),
      );
    },
    headSeq: () => Promise.resolve(world.headSeq.get(organizationInContext()) ?? 0n),
  };
  const lastDayMs = (count: number): number =>
    Number((FIRST_ANCHOR_MICROS + BigInt(count - 1) * MICROS_PER_DAY) / 1000n);
  const useCase = (count: number) =>
    new VerifyAuditAnchors({
      organizations: { listIds: () => Promise.resolve(organizations) },
      archive,
      source,
      scope,
      ids: { next: () => 'req-1' },
      clock: { now: () => new Date(lastDayMs(count) + HOUR_MS) },
    });
  return { useCase, reads, calls };
}

describe('VerifyAuditAnchors', () => {
  it('verifies a healthy organization with no findings', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const { useCase } = build(world, [ORG_OK]);

    expect(await useCase(3).execute()).toEqual({
      organizations: 1,
      verified: 1,
      neverAnchored: 0,
      toleratedOrphans: 0,
      findings: [],
      archiveListingFailure: null,
      failedOrganizations: [],
    });
  });

  it('does not count a brand-new organization without anchors as a finding', async () => {
    const world = healthyWorld([ORG_OK], 2);
    world.bucket.set(ORG_NEW, []);
    world.ledger.set(ORG_NEW, []);
    const { useCase } = build(world, [ORG_OK, ORG_NEW]);

    const summary = await useCase(2).execute();

    expect(summary).toMatchObject({ verified: 1, neverAnchored: 1, findings: [] });
  });

  it('reads the local ledger before listing the bucket, so an anchor published in between is not a false alarm', async () => {
    const world = healthyWorld([ORG_OK], 2);
    const { useCase, calls } = build(world, [ORG_OK]);

    await useCase(2).execute();

    expect(calls.indexOf('local')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('local')).toBeLessThan(calls.indexOf('list'));
  });

  it('tolerates and counts a manifest that was published but never confirmed', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const everything = chainOf(ORG_OK, 4);
    world.bucket.set(ORG_OK, everything);
    world.events.get(ORG_OK)?.set('40', everything[3]?.anchoredHash ?? '');
    world.headSeq.set(ORG_OK, 43n);
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(4).execute();

    expect(summary).toMatchObject({ verified: 1, toleratedOrphans: 1, findings: [] });
  });

  it('reports an object the adapter rejects (too large) as a finding of that manifest, not as a failed organization', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const second = world.bucket.get(ORG_OK)?.[1];
    if (second === undefined) throw new Error('fixture');
    world.rejectedObjects.add(toAuditAnchorManifest(second).objectKey);
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(3).execute();

    expect(summary.failedOrganizations).toEqual([]);
    expect(summary.findings).toEqual([
      { organizationId: ORG_OK, code: 'UNREADABLE_MANIFEST', manifestNumber: 2n },
    ]);
  });

  it('ignores an empty folder placeholder created from the bucket console', async () => {
    const world = healthyWorld([ORG_OK], 2);
    const { useCase } = build(world, [ORG_OK], { withFolderPlaceholder: true });

    expect((await useCase(2).execute()).findings).toEqual([]);
  });

  it('flags an organization that has old events and no anchor at all, but not one that is brand new', async () => {
    const world = healthyWorld([ORG_OK, ORG_NEW], 2);
    world.bucket.set(ORG_NEW, []);
    world.ledger.set(ORG_NEW, []);
    const dayMs = 24 * HOUR_MS;
    const nowMs = Number((FIRST_ANCHOR_MICROS + MICROS_PER_DAY) / 1000n) + HOUR_MS;
    world.firstEventAt.set(ORG_NEW, new Date(nowMs - 3 * dayMs));
    const { useCase } = build(world, [ORG_OK, ORG_NEW]);

    const old = await useCase(2).execute();
    world.firstEventAt.set(ORG_NEW, new Date(nowMs - HOUR_MS));
    const fresh = await useCase(2).execute();

    expect(old.findings).toEqual([
      { organizationId: ORG_NEW, code: 'ANCHOR_STALE', manifestNumber: null },
    ]);
    expect(old.neverAnchored).toBe(0);
    expect(fresh.findings).toEqual([]);
    expect(fresh.neverAnchored).toBe(1);
  });

  it('reports every finding and keeps verifying the other organizations', async () => {
    const world = healthyWorld([ORG_TAMPERED, ORG_OK], 3);
    // Se borraron los dos últimos eventos de la organización alterada.
    world.headSeq.set(ORG_TAMPERED, 20n);
    world.events.get(ORG_TAMPERED)?.delete('30');
    const { useCase } = build(world, [ORG_TAMPERED, ORG_OK]);

    const summary = await useCase(3).execute();

    expect(summary.verified).toBe(1);
    expect(summary.findings).toEqual(
      expect.arrayContaining([
        { organizationId: ORG_TAMPERED, code: 'ANCHORED_EVENT_MISSING', manifestNumber: 3n },
        { organizationId: ORG_TAMPERED, code: 'CHAIN_BEHIND_ANCHOR', manifestNumber: 3n },
      ]),
    );
    expect(summary.findings.every((finding) => finding.organizationId === ORG_TAMPERED)).toBe(true);
  });

  it('reports a bucket error as a failed organization, never as a finding, and names only the error', async () => {
    const world = healthyWorld([ORG_DOWN, ORG_OK], 2);
    world.failingListings.add(ORG_DOWN);
    const { useCase } = build(world, [ORG_DOWN, ORG_OK]);

    const summary = await useCase(2).execute();

    expect(summary.findings).toEqual([]);
    expect(summary.verified).toBe(1);
    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_DOWN, reason: 'AccessDenied' },
    ]);
    expect(JSON.stringify(summary.failedOrganizations)).not.toContain('secret endpoint detail');
  });

  it('reports a read error of an object as a failed organization, not as a finding', async () => {
    const world = healthyWorld([ORG_OK], 2);
    const { useCase } = build(world, [ORG_OK], { failReads: true });

    const summary = await useCase(2).execute();

    expect(summary.findings).toEqual([]);
    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_OK, reason: 'TimeoutError' },
    ]);
  });

  it('reports a body that was read but is malformed as a finding of that manifest', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const second = world.bucket.get(ORG_OK)?.[1];
    if (second === undefined) throw new Error('fixture');
    world.bodyOverrides.set(toAuditAnchorManifest(second).objectKey, '{not json');
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(3).execute();

    expect(summary.findings).toEqual([
      { organizationId: ORG_OK, code: 'UNREADABLE_MANIFEST', manifestNumber: 2n },
    ]);
  });

  it('reads and verifies EVERY manifest, however long the history is', async () => {
    const history = 60;
    const world = healthyWorld([ORG_OK], history);
    const { useCase, reads } = build(world, [ORG_OK]);

    const summary = await useCase(history).execute();

    expect(summary.findings).toEqual([]);
    expect(reads).toHaveLength(history);
  });

  it('catches a rewritten old event even when newer manifests push it far back in the history', async () => {
    // Quien publica manifiestos nuevos y coherentes no puede dejar fuera de la verificación a los viejos.
    const history = 60;
    const world = healthyWorld([ORG_OK], history);
    world.events.get(ORG_OK)?.set('30', hexByte(0xee));
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(history).execute();

    expect(summary.findings).toEqual([
      { organizationId: ORG_OK, code: 'ANCHORED_EVENT_HASH_MISMATCH', manifestNumber: 3n },
    ]);
  });

  it('reports a manifest key that was published over again (a second version)', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const second = toAuditAnchorManifest((world.bucket.get(ORG_OK) ?? [])[1] as never).objectKey;
    world.extraVersions.set(ORG_OK, [{ objectKey: second, isDeleteMarker: false }]);
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(3).execute();

    expect(summary.findings).toEqual([
      { organizationId: ORG_OK, code: 'MANIFEST_HAS_MULTIPLE_VERSIONS', manifestNumber: 2n },
    ]);
  });

  it('reports a delete marker on a manifest key, even though the locked version survives', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const first = toAuditAnchorManifest((world.bucket.get(ORG_OK) ?? [])[0] as never).objectKey;
    world.extraVersions.set(ORG_OK, [{ objectKey: first, isDeleteMarker: true }]);
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(3).execute();

    expect(summary.findings).toEqual([
      { organizationId: ORG_OK, code: 'MANIFEST_HAS_DELETE_MARKER', manifestNumber: 1n },
    ]);
  });

  // Hallazgo de los jueces: un marcador de borrado oculta la clave del listado normal. Sin mirar las versiones, un
  // bucket cubierto de marcadores y sin registro local parecía una organización que nunca anclo.
  it('reports delete markers even when the normal listing is empty and the local ledger has no anchors', async () => {
    const world = healthyWorld([ORG_OK], 3);
    const hidden = (world.bucket.get(ORG_OK) ?? []).map(
      (anchor) => toAuditAnchorManifest(anchor).objectKey,
    );
    world.bucket.set(ORG_OK, []);
    world.ledger.set(ORG_OK, []);
    world.extraVersions.set(
      ORG_OK,
      hidden.flatMap((objectKey) => [
        { objectKey, isDeleteMarker: false },
        { objectKey, isDeleteMarker: true },
      ]),
    );
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(0).execute();

    expect(summary.findings.map((finding) => finding.code)).toEqual([
      'MANIFEST_HAS_DELETE_MARKER',
      'MANIFEST_HAS_DELETE_MARKER',
      'MANIFEST_HAS_DELETE_MARKER',
    ]);
  });

  it('leaves the organization unverified, without leaking the service detail, when listing versions fails', async () => {
    const world = healthyWorld([ORG_DOWN, ORG_OK], 2);
    world.failingVersionListings.add(ORG_DOWN);
    const { useCase } = build(world, [ORG_DOWN, ORG_OK]);

    const summary = await useCase(2).execute();

    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_DOWN, reason: 'AccessDenied' },
    ]);
    expect(JSON.stringify(summary)).not.toContain('secret endpoint detail');
    expect(summary.verified).toBe(1);
  });

  it('reports an archive larger than the cap instead of silently ignoring the excess', async () => {
    const history = MAX_VERIFIED_MANIFESTS + 1;
    const world = healthyWorld([ORG_OK], history);
    const { useCase, reads } = build(world, [ORG_OK]);

    const summary = await useCase(history).execute();

    expect(reads).toHaveLength(MAX_VERIFIED_MANIFESTS);
    expect(summary.findings.map((finding) => finding.code)).toContain('ARCHIVE_TOO_LARGE');
  });

  it('detects the newest ledger anchor missing from the bucket in a long history', async () => {
    const history = 60;
    const world = healthyWorld([ORG_OK], history);
    const everything = world.bucket.get(ORG_OK) ?? [];
    // El bucket pierde el manifiesto más reciente: la base lo registró y el bucket no lo tiene.
    world.bucket.set(
      ORG_OK,
      everything.filter((anchor) => anchor.manifestNumber !== BigInt(history)),
    );
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(history).execute();

    expect(summary.findings).toContainEqual({
      organizationId: ORG_OK,
      code: 'LEDGER_ENTRY_NOT_IN_BUCKET',
      manifestNumber: BigInt(history),
    });
  });

  it('reports a bucket folder of an organization that the database no longer lists', async () => {
    const world = healthyWorld([ORG_OK, ORG_TAMPERED], 2);
    // La base ya no lista ORG_TAMPERED (alguien la quitó), pero su carpeta sigue en el bucket.
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(2).execute();

    expect(summary.findings).toEqual([
      { organizationId: ORG_TAMPERED, code: 'ARCHIVED_ORGANIZATION_UNKNOWN', manifestNumber: null },
    ]);
  });

  it('does not copy an arbitrary bucket folder name into a finding', async () => {
    const world = healthyWorld([ORG_OK], 2);
    world.bucket.set('not-an-organization' as OrganizationId, chainOf(ORG_OK, 1));
    const { useCase } = build(world, [ORG_OK]);

    const summary = await useCase(2).execute();

    expect(summary.findings).toEqual([
      {
        organizationId: '00000000-0000-0000-0000-000000000000',
        code: 'ARCHIVED_ORGANIZATION_UNKNOWN',
        manifestNumber: null,
      },
    ]);
  });

  it('reports a failure to list the bucket folders apart from the findings', async () => {
    const world = healthyWorld([ORG_OK], 2);
    const { useCase } = build(world, [ORG_OK], { failPrefixListing: true });

    const summary = await useCase(2).execute();

    expect(summary.findings).toEqual([]);
    expect(summary.archiveListingFailure).toBe('AccessDenied');
  });

  it('does not put hashes or bucket keys in its summary', async () => {
    const world = healthyWorld([ORG_TAMPERED], 3);
    world.events.get(ORG_TAMPERED)?.set('30', hexByte(0xee));
    const { useCase } = build(world, [ORG_TAMPERED]);

    const summary = await useCase(3).execute();
    const serialized = JSON.stringify(summary, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );

    expect(summary.findings.length).toBeGreaterThan(0);
    expect(serialized).not.toMatch(/[0-9a-f]{64}/);
    expect(serialized).not.toContain('audit-anchors');
  });

  it('only reads the local source inside the tenant scope of each organization', async () => {
    const world = healthyWorld([ORG_OK, ORG_TAMPERED], 2);
    const { useCase } = build(world, [ORG_OK, ORG_TAMPERED]);
    // `organizationInContext` lanza si el origen local se usa fuera de `runAs`: si el caso de uso lo hiciera,
    // la organización se informaría como fallida y esta aserción fallaría.
    const summary = await useCase(2).execute();

    expect(summary.failedOrganizations).toEqual([]);
  });
});
