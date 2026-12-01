/**
 * SENSIBLE (ruta protegida: auditoría y credenciales). Esta prueba la debe revisar una persona.
 *
 * Protege que el lector del bucket nunca deje salir la credencial ni el detalle del servicio, que no lea más
 * de lo que cabe en un manifiesto y que un objeto rechazado se distinga de un fallo de la red.
 */
import type { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import { asOrganizationId } from '../../../shared/kernel/index.js';
import { ArchiveObjectRejectedError } from '../application/ports/audit-anchor-verification-ports.js';
import {
  AuditAnchorArchiveError,
  MAX_MANIFEST_BYTES,
  S3AuditAnchorArchive,
  createArchiveOperationsOn,
} from './s3-audit-anchor-archive.js';
import type {
  AuditAnchorArchiveOperations,
  AuditAnchorArchiveSender,
} from './s3-audit-anchor-archive.js';

const BUCKET = 'compass-audit-anchors';
const ORG = asOrganizationId('0198aaaa-0000-7000-8000-000000000001');
const CREDENTIALS = {
  endpoint: 'https://s3.example.test',
  region: 'test-region-1',
  accessKeyId: 'test-read-key',
  secretAccessKey: 'test-read-secret',
};

type Sent = ListObjectsV2Command | GetObjectCommand;

/** Cliente falso: responde por tipo de comando y guarda lo que recibió. */
function fakeSender(handlers: {
  list?: (command: ListObjectsV2Command) => ReturnType<AuditAnchorArchiveSender['send']>;
  get?: (command: GetObjectCommand) => ReturnType<AuditAnchorArchiveSender['send']>;
}): { sender: AuditAnchorArchiveSender; sent: Sent[] } {
  const sent: Sent[] = [];
  const send = (command: Sent) => {
    sent.push(command);
    const name = command.constructor.name;
    const handler = name === 'ListObjectsV2Command' ? handlers.list : handlers.get;
    if (handler === undefined) return Promise.reject(new Error(`unexpected ${name}`));
    return (handler as (c: Sent) => unknown)(command);
  };
  return { sender: { send } as unknown as AuditAnchorArchiveSender, sent };
}

describe('createArchiveOperationsOn', () => {
  it('lists every page under the prefix, following the continuation token', async () => {
    const pages = [
      { Contents: [{ Key: 'a' }, { Key: 'b' }], IsTruncated: true, NextContinuationToken: 'next' },
      { Contents: [{ Key: 'c' }], IsTruncated: false },
    ];
    const { sender, sent } = fakeSender({
      list: () => Promise.resolve(pages.shift() as never),
    });

    const keys = await createArchiveOperationsOn(sender).listKeys({
      bucket: BUCKET,
      prefix: 'audit-anchors/org/',
      abortSignal: new AbortController().signal,
    });

    expect(keys).toEqual(['a', 'b', 'c']);
    expect(sent.map((command) => command.input)).toEqual([
      { Bucket: BUCKET, Prefix: 'audit-anchors/org/' },
      { Bucket: BUCKET, Prefix: 'audit-anchors/org/', ContinuationToken: 'next' },
    ]);
  });

  it('lists the organization folders under the anchor prefix with a delimiter, following the continuation token', async () => {
    const pages = [
      {
        CommonPrefixes: [{ Prefix: 'audit-anchors/org-a/' }],
        IsTruncated: true,
        NextContinuationToken: 'next',
      },
      { CommonPrefixes: [{ Prefix: 'audit-anchors/org-b/' }], IsTruncated: false },
    ];
    const { sender, sent } = fakeSender({ list: () => Promise.resolve(pages.shift() as never) });

    const prefixes = await createArchiveOperationsOn(sender).listPrefixes({
      bucket: BUCKET,
      prefix: 'audit-anchors/',
      abortSignal: new AbortController().signal,
    });

    expect(prefixes).toEqual(['audit-anchors/org-a/', 'audit-anchors/org-b/']);
    expect(sent.map((command) => command.input)).toEqual([
      { Bucket: BUCKET, Prefix: 'audit-anchors/', Delimiter: '/' },
      { Bucket: BUCKET, Prefix: 'audit-anchors/', Delimiter: '/', ContinuationToken: 'next' },
    ]);
  });

  it('reads an object as text', async () => {
    const { sender, sent } = fakeSender({
      get: () =>
        Promise.resolve({
          ContentLength: 14,
          Body: { transformToString: () => Promise.resolve('{"format":"x"}') },
        } as never),
    });

    const text = await createArchiveOperationsOn(sender).getText({
      bucket: BUCKET,
      key: 'k',
      maxBytes: MAX_MANIFEST_BYTES,
      abortSignal: new AbortController().signal,
    });

    expect(text).toBe('{"format":"x"}');
    // Pide como mucho un byte más que el máximo: la memoria queda acotada aunque el servicio no informe el tamaño.
    expect(sent[0]?.input).toEqual({
      Bucket: BUCKET,
      Key: 'k',
      Range: `bytes=0-${String(MAX_MANIFEST_BYTES)}`,
    });
  });

  it('refuses an object larger than the limit without reading its body', async () => {
    let bodyRead = false;
    const { sender } = fakeSender({
      get: () =>
        Promise.resolve({
          ContentLength: MAX_MANIFEST_BYTES + 1,
          Body: {
            transformToString: () => {
              bodyRead = true;
              return Promise.resolve('x');
            },
          },
        } as never),
    });

    await expect(
      createArchiveOperationsOn(sender).getText({
        bucket: BUCKET,
        key: 'k',
        maxBytes: MAX_MANIFEST_BYTES,
        abortSignal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ArchiveObjectRejectedError);
    expect(bodyRead).toBe(false);
  });

  it('refuses a body larger than the limit even when the size header was missing', async () => {
    const { sender } = fakeSender({
      get: () =>
        Promise.resolve({
          Body: { transformToString: () => Promise.resolve('x'.repeat(MAX_MANIFEST_BYTES + 1)) },
        } as never),
    });

    await expect(
      createArchiveOperationsOn(sender).getText({
        bucket: BUCKET,
        key: 'k',
        maxBytes: MAX_MANIFEST_BYTES,
        abortSignal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(ArchiveObjectRejectedError);
  });

  it('accepts a body of exactly the maximum size', async () => {
    const { sender } = fakeSender({
      get: () =>
        Promise.resolve({
          Body: { transformToString: () => Promise.resolve('x'.repeat(MAX_MANIFEST_BYTES)) },
        } as never),
    });

    const text = await createArchiveOperationsOn(sender).getText({
      bucket: BUCKET,
      key: 'k',
      maxBytes: MAX_MANIFEST_BYTES,
      abortSignal: new AbortController().signal,
    });

    expect(text).toHaveLength(MAX_MANIFEST_BYTES);
  });
});

describe('S3AuditAnchorArchive', () => {
  function archiveOver(operations: AuditAnchorArchiveOperations) {
    return new S3AuditAnchorArchive({ ...CREDENTIALS, bucket: BUCKET, operations });
  }

  it('lists under the organization prefix with a trailing slash, so another organization never matches', async () => {
    const calls: { prefix: string; hasTimeout: boolean }[] = [];
    const archive = archiveOver({
      listKeys: (input) => {
        calls.push({ prefix: input.prefix, hasTimeout: input.abortSignal instanceof AbortSignal });
        return Promise.resolve([]);
      },
      listPrefixes: () => Promise.resolve([]),
      getText: () => Promise.resolve(''),
    });

    await archive.listObjectKeys(ORG);

    expect(calls).toEqual([{ prefix: `audit-anchors/${ORG}/`, hasTimeout: true }]);
  });

  it('returns the organization folder names, without the anchor prefix or the trailing slash', async () => {
    const archive = archiveOver({
      listKeys: () => Promise.resolve([]),
      listPrefixes: () => Promise.resolve(['audit-anchors/org-a/', 'audit-anchors/org-b/']),
      getText: () => Promise.resolve(''),
    });

    await expect(archive.listOrganizationPrefixes()).resolves.toEqual(['org-a', 'org-b']);
  });

  it('turns any failure into an error that names only the SDK error, never the service detail or the credentials', async () => {
    const archive = archiveOver({
      listKeys: () =>
        Promise.reject(
          Object.assign(
            new Error(`denied for ${CREDENTIALS.accessKeyId} at ${CREDENTIALS.endpoint}`),
            {
              name: 'AccessDenied',
            },
          ),
        ),
      listPrefixes: () => Promise.reject(new Error('no')),
      getText: () => Promise.reject(new Error('socket hang up')),
    });

    const listing = await archive.listObjectKeys(ORG).catch((error: unknown) => error);
    const reading = await archive.readObjectBody('k').catch((error: unknown) => error);

    expect(listing).toBeInstanceOf(AuditAnchorArchiveError);
    expect(listing).toMatchObject({ code: 'AccessDenied' });
    expect(reading).toMatchObject({ code: 'Error' });
    for (const error of [listing, reading]) {
      const text = JSON.stringify({
        message: (error as Error).message,
        code: (error as { code: string }).code,
      });
      expect(text).not.toContain(CREDENTIALS.accessKeyId);
      expect(text).not.toContain(CREDENTIALS.secretAccessKey);
      expect(text).not.toContain(CREDENTIALS.endpoint);
    }
  });

  it('lets a rejected object through as such, so it is not mistaken for a network failure', async () => {
    const archive = archiveOver({
      listKeys: () => Promise.resolve([]),
      listPrefixes: () => Promise.resolve([]),
      getText: () => Promise.reject(new ArchiveObjectRejectedError('TOO_LARGE')),
    });

    await expect(archive.readObjectBody('k')).rejects.toBeInstanceOf(ArchiveObjectRejectedError);
  });

  it('requires a bucket', () => {
    expect(() => new S3AuditAnchorArchive({ ...CREDENTIALS, bucket: '' })).toThrow(/bucket/);
  });
});
