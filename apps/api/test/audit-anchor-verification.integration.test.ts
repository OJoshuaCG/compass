/**
 * SENSIBLE (ruta protegida: auditoría y aislamiento). Esta prueba la debe revisar una persona.
 *
 * Protege la verificación del ancla externa contra PostgreSQL real: los anclajes los genera la propia base
 * (con sus hashes y su encadenamiento) y el bucket se simula en memoria para aplicarle las manipulaciones que
 * el verificador debe detectar. Comprueba además el aislamiento entre organizaciones.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  PgAuditAnchorLedger,
  PgAuditAnchorSource,
  PgAuditEventRepository,
  RecordAuditEvent,
  VerifyAuditAnchors,
} from '../src/modules/audit/index.js';
import type { AuditAnchorArchive } from '../src/modules/audit/index.js';
import { toAuditAnchorManifest } from '../src/modules/audit/domain/audit-anchor.js';
import {
  computeManifestHash,
  parseArchivedManifest,
} from '../src/modules/audit/domain/audit-anchor-verification.js';
import type { AuditAnchor } from '../src/modules/audit/domain/audit-anchor.js';
import { PgTenantScope, PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { UuidV7Generator } from '../src/shared/infrastructure/uuid-v7-generator.js';
import { asOrganizationId } from '../src/shared/kernel/index.js';
import type { OrganizationId } from '../src/shared/kernel/index.js';
import { contextFor } from './support/context.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
let orgA: OrganizationId;
let orgB: OrganizationId;
const requestContext = new AsyncLocalRequestContext();
let uow: PgUnitOfWork;
let audit: RecordAuditEvent;
let ledger: PgAuditAnchorLedger;
let scope: PgTenantScope;
let verifier: VerifyAuditAnchors;

/** Lo que el trabajo de anclaje publicó en el «bucket», por organización: manipulable por la prueba. */
const bucket = new Map<OrganizationId, { objectKey: string; body: string }[]>();

const archive: AuditAnchorArchive = {
  listObjectKeys: (organizationId) =>
    Promise.resolve((bucket.get(organizationId) ?? []).map((object) => object.objectKey)),
  listObjectVersions: (organizationId) =>
    Promise.resolve(
      (bucket.get(organizationId) ?? []).map((object) => ({
        objectKey: object.objectKey,
        isDeleteMarker: false,
      })),
    ),
  listOrganizationPrefixes: () =>
    Promise.resolve(
      [...bucket.entries()]
        .filter(([, objects]) => objects.length > 0)
        .map(([organization]) => organization),
    ),
  readObjectBody: (objectKey) => {
    for (const objects of bucket.values()) {
      const found = objects.find((object) => object.objectKey === objectKey);
      if (found !== undefined) return Promise.resolve(found.body);
    }
    return Promise.reject(new Error('NoSuchKey'));
  },
};

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  orgA = asOrganizationId(await db.seedOrganization('anchor-verify-a'));
  orgB = asOrganizationId(await db.seedOrganization('anchor-verify-b'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
  audit = new RecordAuditEvent({
    repository: new PgAuditEventRepository(uow),
    context: requestContext,
    ids: new UuidV7Generator(),
  });
  ledger = new PgAuditAnchorLedger(uow);
  scope = new PgTenantScope(requestContext, uow);
  verifier = new VerifyAuditAnchors({
    organizations: { listIds: () => Promise.resolve([orgA, orgB]) },
    archive,
    source: new PgAuditAnchorSource(uow),
    scope,
    ids: new UuidV7Generator(),
    clock: { now: () => new Date() },
  });
});

afterAll(async () => {
  await db.close();
});

const inOrg = <T>(organization: OrganizationId, fn: () => Promise<T>): Promise<T> =>
  requestContext.run(contextFor(organization), () => uow.run(fn));

async function recordEvents(organization: OrganizationId, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await inOrg(organization, async () => {
      const result = await audit.record({
        action: 'credential.username_copied',
        actorId: null,
        targetType: null,
        targetId: null,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: `req-${String(index)}`,
        metadata: {},
      });
      if (!result.ok) throw new Error(`record failed: ${result.error.code}`);
    });
  }
}

/** Hace lo que el trabajo de anclaje: registra el ancla en la base y publica el mismo manifiesto en el bucket. */
async function anchor(organization: OrganizationId): Promise<AuditAnchor> {
  const recorded = await scope.runAs(
    { organizationId: organization, actorId: null, requestId: 'req-anchor' },
    () => ledger.record(organization),
  );
  const manifest = toAuditAnchorManifest(recorded);
  bucket.set(organization, [...(bucket.get(organization) ?? []), manifest]);
  return recorded;
}

const findingsOf = async (organization: OrganizationId): Promise<string[]> =>
  (await verifier.execute()).findings
    .filter((finding) => finding.organizationId === organization)
    .map(
      (finding) =>
        `${finding.code}${finding.manifestNumber === null ? '' : `:${String(finding.manifestNumber)}`}`,
    );

describe('anchor verification on PostgreSQL', () => {
  beforeAll(async () => {
    await recordEvents(orgA, 3);
    await anchor(orgA);
    await recordEvents(orgA, 2);
    await anchor(orgA);
    await recordEvents(orgB, 2);
    await anchor(orgB);
  });

  it('verifies the anchors that the database itself produced, for every organization', async () => {
    const summary = await verifier.execute();

    expect(summary).toMatchObject({
      organizations: 2,
      verified: 2,
      findings: [],
      failedOrganizations: [],
    });
  });

  it('keeps verifying after the chain grows past the last anchor', async () => {
    await recordEvents(orgA, 4);

    expect(await findingsOf(orgA)).toEqual([]);
  });

  it('recomputes the same hash the database assigned, for every anchor it produced', () => {
    for (const object of bucket.get(orgA) ?? []) {
      const manifest = parseArchivedManifest(object.body);
      if (manifest === null) throw new Error('fixture');

      expect(computeManifestHash(manifest)).toBe(manifest.manifestHash);
    }
  });

  /** Un manifiesto del bucket consistente (con su hash recalculado) que `anchor-audit` no registró. */
  function consistentManifest(fields: {
    number: bigint;
    prev: string;
    seq: bigint;
    anchoredHash: string;
  }): { objectKey: string; body: string } {
    const withoutHash = {
      organizationId: orgA as string,
      manifestNumber: fields.number,
      anchoredSeq: fields.seq,
      anchoredHash: fields.anchoredHash,
      prevManifestHash: fields.prev,
      anchoredAtMicros: BigInt(Date.now()) * 1000n,
      manifestHash: '',
    };
    const manifestHash = computeManifestHash(withoutHash);
    const body = JSON.stringify({
      format: 'compass.audit-anchor/v1',
      organizationId: orgA,
      manifestNumber: fields.number.toString(),
      anchoredSeq: fields.seq.toString(),
      anchoredHash: fields.anchoredHash,
      prevManifestHash: fields.prev,
      manifestHash,
      anchoredAtMicros: withoutHash.anchoredAtMicros.toString(),
      anchoredAt: new Date().toISOString(),
    });
    return {
      objectKey: `audit-anchors/${orgA}/${fields.number.toString().padStart(12, '0')}-${manifestHash}.json`,
      body,
    };
  }

  it('detects a manifest from the future that the database does not know and whose events are not there (old database restored)', async () => {
    const real = bucket.get(orgA) ?? [];
    const last = parseArchivedManifest(real.at(-1)?.body ?? '');
    if (last === null) throw new Error('fixture');
    // Más allá de la cadena actual, como el de una base que luego se restauró a un punto anterior.
    const forged = consistentManifest({
      number: 3n,
      prev: last.manifestHash,
      seq: 9999n,
      anchoredHash: 'ab'.repeat(32),
    });
    bucket.set(orgA, [...real, forged]);

    try {
      expect(await findingsOf(orgA)).toEqual(
        expect.arrayContaining(['ANCHORED_EVENT_MISSING:3', 'CHAIN_BEHIND_ANCHOR:3']),
      );
    } finally {
      bucket.set(orgA, real);
    }
  });

  it('tolerates a manifest that was published but never confirmed, and counts it', async () => {
    const real = bucket.get(orgA) ?? [];
    const last = parseArchivedManifest(real.at(-1)?.body ?? '');
    if (last === null) throw new Error('fixture');
    const head = await inOrg(orgA, () => new PgAuditAnchorSource(uow).headSeq());
    const headHash = (
      await inOrg(orgA, () => new PgAuditAnchorSource(uow).eventHashesAt([head]))
    ).get(head.toString());
    // Lo que `anchor-audit` habría publicado antes de que fallara la confirmación: el número siguiente, apuntando
    // al último de la base y anclando la cabeza REAL de la cadena.
    const orphan = consistentManifest({
      number: 3n,
      prev: last.manifestHash,
      seq: head,
      anchoredHash: headHash ?? '',
    });
    bucket.set(orgA, [...real, orphan]);

    try {
      const summary = await verifier.execute();

      expect(summary.findings.filter((finding) => finding.organizationId === orgA)).toEqual([]);
      expect(summary.toleratedOrphans).toBe(1);
    } finally {
      bucket.set(orgA, real);
    }
  });

  it('detects the same key rewritten with an anchoredHash that matches the rewritten chain', async () => {
    const real = bucket.get(orgA) ?? [];
    const first = real[0];
    if (first === undefined) throw new Error('fixture');
    const altered = JSON.parse(first.body) as Record<string, string>;
    altered.anchoredHash = 'ee'.repeat(32);
    // Misma clave, cuerpo distinto: lo que Object Lock (con versionado) no impide.
    bucket.set(orgA, [{ ...first, body: JSON.stringify(altered) }, ...real.slice(1)]);

    try {
      expect(await findingsOf(orgA)).toContain('MANIFEST_CONTENT_MISMATCH:1');
    } finally {
      bucket.set(orgA, real);
    }
  });

  it('still checks the anchored event of a sibling manifest, so a forged one cannot hide behind the sibling tolerance', async () => {
    const real = bucket.get(orgA) ?? [];
    const first = parseArchivedManifest(real[0]?.body ?? '');
    if (first === null) throw new Error('fixture');
    // Un manifiesto consistente (hash recalculado, otro nombre) que ancla un hash que la cadena no tiene en ese `seq`.
    const rival = consistentManifest({
      number: 1n,
      prev: first.prevManifestHash,
      seq: first.anchoredSeq,
      anchoredHash: 'ee'.repeat(32),
    });
    bucket.set(orgA, [...real, rival]);

    try {
      // Repite el número, apunta al mismo anterior y ancla la misma cabeza: es un hermano tolerado, no un duplicado;
      // pero el hash que ancla no es el del evento, y eso sí se ve.
      expect(await findingsOf(orgA)).toEqual(['ANCHORED_EVENT_HASH_MISMATCH:1']);
    } finally {
      bucket.set(orgA, real);
    }
  });

  it('detects the newest anchor missing from the bucket', async () => {
    const real = bucket.get(orgA) ?? [];
    bucket.set(orgA, real.slice(0, -1));

    try {
      expect(await findingsOf(orgA)).toContain('LEDGER_ENTRY_NOT_IN_BUCKET:2');
    } finally {
      bucket.set(orgA, real);
    }
  });

  it('does not let one organization mask or contaminate another', async () => {
    const realB = bucket.get(orgB) ?? [];
    bucket.set(orgB, []);

    try {
      const summary = await verifier.execute();
      const ofA = summary.findings.filter((finding) => finding.organizationId === orgA);
      const ofB = summary.findings.filter((finding) => finding.organizationId === orgB);

      expect(ofA).toEqual([]);
      expect(ofB.map((finding) => finding.code)).toContain('LEDGER_ENTRY_NOT_IN_BUCKET');
    } finally {
      bucket.set(orgB, realB);
    }
  });

  it('reads only the rows of the organization in context', async () => {
    const source = new PgAuditAnchorSource(uow);

    const ofA = await inOrg(orgA, () => source.listRecentAnchors(10));
    const ofB = await inOrg(orgB, () => source.listRecentAnchors(10));
    const headA = await inOrg(orgA, () => source.headSeq());
    const headB = await inOrg(orgB, () => source.headSeq());

    expect(ofA.map((row) => row.manifestNumber)).toEqual([2n, 1n]);
    expect(ofB.map((row) => row.manifestNumber)).toEqual([1n]);
    expect(headA).toBe(9n);
    expect(headB).toBe(2n);
    // El `seq` 1 existe en las dos organizaciones con hashes distintos: cada una ve el suyo.
    const hashesA = await inOrg(orgA, () => source.eventHashesAt([1n, 9n]));
    const hashesB = await inOrg(orgB, () => source.eventHashesAt([1n, 9n]));
    expect(hashesA.get('1')).toBeDefined();
    expect(hashesB.get('1')).toBeDefined();
    expect(hashesA.get('1')).not.toBe(hashesB.get('1'));
    // El evento 9 solo existe en la organización A.
    expect(hashesA.get('9')).toBeDefined();
    expect(hashesB.has('9')).toBe(false);
  });

  // SENSIBLE (revisión humana): los puntos de control los escribe quien administra la base; si el verificador los
  // tomara como evidencia, un dueño comprometido ocultaría el borrado de historial o un hash alterado.
  it('does not treat a checkpoint as evidence that an anchored event still exists', async () => {
    const source = new PgAuditAnchorSource(uow);
    const realHash = (await inOrg(orgB, () => source.eventHashesAt([1n]))).get('1');
    await db.admin.query(
      `insert into audit_chain_checkpoints (organization_id, seq, hash, retired_partition)
       values ($1, 1000, decode($2, 'hex'), 'audit_events_legacy')`,
      [orgB, 'ab'.repeat(32)],
    );

    const hashes = await inOrg(orgB, () => source.eventHashesAt([1000n, 1n]));

    // El seq 1000 no tiene evento: sigue contando como perdido aunque haya un punto de control con ese seq.
    expect(hashes.has('1000')).toBe(false);
    expect(hashes.get('1')).toBe(realHash);
  });
});
