import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import {
  expectOutcomeConfirmingIdentity,
  signInAsRoot,
  watchSecurityViolations,
} from './support/identity-helpers.js';

// El nombre importa: Playwright corre los archivos por orden alfabético con una sola organización
// compartida, y `identity.spec.ts` debe registrar a la Raíz primero (su prueba de registro espera una
// Raíz nueva). Este archivo entra con la clave que `identity` dejó guardada, como `vault.spec.ts`.

// Datos ficticios, solo para esta prueba.
const FINANCE_ACCOUNT = 'E2E Search Finance';
const MARKETING_ACCOUNT = 'E2E Search Marketing';
const FINANCE_TAG = 'e2efinanzas';
const MARKETING_TAG = 'e2emarketing';
const VIEW_NAME = 'E2E finance view';
const GROUP_NAME = 'E2E Support Group';

async function openAccounts(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
}

test.describe.serial('accounts: tags, search, saved views, inventory and groups', () => {
  // Una sola sesión para todo el recorrido: cada código TOTP nuevo puede costar hasta ~30 s de espera.
  let context: BrowserContext;
  let page: Page;
  let violations: string[];
  let rootSecret = '';

  async function createAccount(name: string, tags: string): Promise<void> {
    await page.getByRole('button', { name: 'Create account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create account' });
    await dialog.getByLabel('Platform').selectOption({ label: 'Instagram' });
    await dialog.getByLabel('Account name').fill(name);
    await dialog.getByLabel('Tags').fill(tags);
    await dialog.getByRole('button', { name: 'Create account' }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      page.getByText(`The account ${name} was created.`),
    );
  }

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    context = await browser.newContext({ locale: 'en-US' });
    page = await context.newPage();
    violations = watchSecurityViolations(page);
    rootSecret = await signInAsRoot(page);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('accounts carry their tags and can be filtered by tag and by text', async () => {
    test.setTimeout(120_000);
    await openAccounts(page);
    await createAccount(FINANCE_ACCOUNT, FINANCE_TAG);
    await createAccount(MARKETING_ACCOUNT, MARKETING_TAG);

    const table = page.getByRole('table', { name: 'Accounts you have access to' });
    await expect(table.getByText(FINANCE_ACCOUNT)).toBeVisible();
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeVisible();
    // El # es solo visual: la etiqueta se lee sin él.
    await expect(table.getByText(FINANCE_TAG)).toBeVisible();

    await page.getByLabel('Filter by tag').selectOption(FINANCE_TAG);
    await expect(table.getByText(FINANCE_ACCOUNT)).toBeVisible();
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeHidden();

    await page.getByLabel('Filter by tag').selectOption({ label: 'All tags' });
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search accounts' }).fill('Marketing');
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeVisible();
    await expect(table.getByText(FINANCE_ACCOUNT)).toBeHidden();
  });

  test('a search can be saved as a view, reapplied in one click and deleted', async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    const table = page.getByRole('table', { name: 'Accounts you have access to' });

    await page.getByRole('searchbox', { name: 'Search accounts' }).fill('Finance');
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeHidden();
    await page.getByRole('button', { name: 'Save view' }).click();
    const saveDialog = page.getByRole('dialog', { name: 'Save view' });
    await saveDialog.getByLabel('View name').fill(VIEW_NAME);
    await saveDialog.getByRole('button', { name: 'Save view' }).click();
    await expect(page.getByText(`The view ${VIEW_NAME} was saved.`)).toBeVisible();

    // Se limpia la búsqueda y la vista guardada la vuelve a aplicar con un clic.
    await page.getByRole('searchbox', { name: 'Search accounts' }).fill('');
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeVisible();
    await page.getByLabel('View', { exact: true }).selectOption({ label: VIEW_NAME });
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeHidden();
    await expect(table.getByText(FINANCE_ACCOUNT)).toBeVisible();

    await page.getByRole('button', { name: `Delete the view ${VIEW_NAME}` }).click();
    const deleteDialog = page.getByRole('dialog', { name: `Delete the view ${VIEW_NAME}?` });
    await deleteDialog.getByRole('button', { name: 'Delete view' }).click();
    await expect(page.getByText(`The view ${VIEW_NAME} was deleted.`)).toBeVisible();
    // Borrar la vista no toca las cuentas.
    await page.getByRole('searchbox', { name: 'Search accounts' }).fill('');
    await expect(table.getByText(MARKETING_ACCOUNT)).toBeVisible();
  });

  test('the inventory lists every account as metadata only, with no way in', async () => {
    await page.reload();
    await page.getByRole('tab', { name: 'Inventory' }).click();
    const inventory = page.getByRole('table', { name: 'Organization account inventory' });
    await expect(inventory.getByText(FINANCE_ACCOUNT)).toBeVisible();
    await expect(inventory.getByText(MARKETING_ACCOUNT)).toBeVisible();

    // Verla aquí no da acceso: ni enlace al detalle, ni acciones, ni filtros rápidos.
    await expect(inventory.getByRole('link', { name: FINANCE_ACCOUNT })).toHaveCount(0);
    await expect(inventory.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Filter accounts' })).toHaveCount(0);
    await expect(inventory.getByRole('columnheader', { name: 'My access level' })).toHaveCount(0);

    // El filtro por etiqueta del inventario usa las etiquetas de toda la organización.
    await page.getByLabel('Filter by tag').selectOption(MARKETING_TAG);
    await expect(inventory.getByText(MARKETING_ACCOUNT)).toBeVisible();
    await expect(inventory.getByText(FINANCE_ACCOUNT)).toBeHidden();
  });

  test('a group can be created and appears in the list with the creator as manager', async () => {
    await page.getByRole('link', { name: 'People' }).click();
    // La navegación entre secciones son enlaces con `aria-current`, no pestañas.
    await page
      .getByRole('navigation', { name: 'People sections' })
      .getByRole('link', { name: 'Groups' })
      .click();
    await expect(page.getByRole('heading', { name: 'Groups', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Create group' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create group' });
    await dialog.getByLabel('Group name').fill(GROUP_NAME);
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      page.getByText(`Group "${GROUP_NAME}" created`),
    );

    const row = page.getByRole('table', { name: 'Visible groups' }).getByRole('row', {
      name: new RegExp(GROUP_NAME),
    });
    await expect(row).toBeVisible();
    await expect(row.getByText('Manager')).toBeVisible();
    expect(violations).toEqual([]);
  });
});
