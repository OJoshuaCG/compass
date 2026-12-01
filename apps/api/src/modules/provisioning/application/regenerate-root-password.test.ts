/**
 * SENSIBLE (ruta protegida: identidad). Esta prueba la debe revisar una persona.
 * Regenerar la contraseña inicial de la Raíz solo debe poder hacerse mientras la Raíz nunca completó su alta.
 */
import { createHash, randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  RegenerateRootPassword,
  RootPasswordRegenerationRejectedError,
} from './regenerate-root-password.js';
import type {
  RootPasswordRegenerationPlan,
  RootPasswordRegenerationStore,
} from './regenerate-root-password.js';
import type { RootIdentity } from './recover-root.js';

const ROOT: RootIdentity = {
  organizationId: 'org-1',
  rootUserId: 'root-1',
  email: 'root@org.test',
  displayName: 'Ada Lovelace',
};

// Un hash que no contiene la contraseña: si el doble la incrustara en claro, la prueba de fuga no
// podría distinguir un hash de una filtración.
function fakeHash(plain: string): string {
  return `fake-hash:${createHash('sha256').update(plain).digest('hex')}`;
}

function setup(options: {
  root?: RootIdentity | null;
  isEligible?: boolean;
  rejectionAuditThrows?: boolean;
}) {
  const plans: RootPasswordRegenerationPlan[] = [];
  const rejections: string[] = [];
  const store: RootPasswordRegenerationStore = {
    findRoot: () => Promise.resolve(options.root === undefined ? ROOT : options.root),
    regenerate: (plan) => {
      plans.push(plan);
      return Promise.resolve(options.isEligible !== false);
    },
    recordRejection: (root) => {
      if (options.rejectionAuditThrows === true) return Promise.reject(new Error('db down'));
      rejections.push(root.rootUserId);
      return Promise.resolve();
    },
  };
  const useCase = new RegenerateRootPassword({
    store,
    hasher: {
      hash: (plain) => Promise.resolve(fakeHash(plain)),
      verify: () => Promise.resolve(true),
    },
    strength: { score: () => 4 },
    randomBytes: (length) => randomBytes(length),
    now: () => new Date('2026-12-01T12:00:00Z'),
  });
  return { useCase, plans, rejections };
}

describe('RegenerateRootPassword', () => {
  it('entrega una contraseña nueva de un solo uso y guarda solo su hash', async () => {
    const { useCase, plans } = setup({});
    const result = await useCase.execute({ organizationSlug: 'org' });

    expect(result.rootEmail).toBe(ROOT.email);
    expect(result.initialPassword).toMatch(/^([a-zA-Z2-9]{6}-){3}[a-zA-Z2-9]{6}$/);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.newPasswordHash).toBe(fakeHash(result.initialPassword));
    expect(plans[0]?.newPasswordHash).not.toContain(result.initialPassword);
    expect(plans[0]?.regeneratedAt).toEqual(new Date('2026-12-01T12:00:00Z'));
  });

  it('cada llamada genera una contraseña distinta', async () => {
    const { useCase } = setup({});
    const first = await useCase.execute({ organizationSlug: 'org' });
    const second = await useCase.execute({ organizationSlug: 'org' });
    expect(first.initialPassword).not.toBe(second.initialPassword);
  });

  it('sin Raíz se rechaza sin tocar nada ni auditar (no hay organización a la que atribuirlo)', async () => {
    const { useCase, plans, rejections } = setup({ root: null });
    await expect(useCase.execute({ organizationSlug: 'nada' })).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );
    expect(plans).toHaveLength(0);
    expect(rejections).toHaveLength(0);
  });

  // SENSIBLE (revisión humana): una Raíz que ya completó su alta, o que recover-root dejó pendiente, no
  // puede recibir una contraseña nueva por esta vía: eso saltaría el control dual de los custodios.
  it('si la Raíz ya no es elegible se rechaza y se audita la negación', async () => {
    const { useCase, rejections } = setup({ isEligible: false });
    await expect(useCase.execute({ organizationSlug: 'org' })).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );
    expect(rejections).toEqual([ROOT.rootUserId]);
  });

  it('un fallo al auditar la negación no cambia lo que ve quien opera', async () => {
    const { useCase } = setup({ isEligible: false, rejectionAuditThrows: true });
    await expect(useCase.execute({ organizationSlug: 'org' })).rejects.toBeInstanceOf(
      RootPasswordRegenerationRejectedError,
    );
  });

  // SENSIBLE (revisión humana): quien opera no debe aprender, por el mensaje, por qué se rechazó.
  it('el rechazo dice lo mismo sin Raíz que con una Raíz no elegible y no incluye datos de la Raíz', async () => {
    const messageOf = async (options: Parameters<typeof setup>[0]): Promise<string> => {
      const error: unknown = await setup(options)
        .useCase.execute({ organizationSlug: 'org' })
        .catch((e: unknown) => e);
      return (error as Error).message;
    };

    const withoutRoot = await messageOf({ root: null });
    const notEligible = await messageOf({ isEligible: false });

    expect(withoutRoot).toBe(notEligible);
    expect(withoutRoot).not.toContain(ROOT.email);
    expect(withoutRoot).not.toContain(ROOT.organizationId);
  });
});
