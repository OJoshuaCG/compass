import { expect, test } from '@playwright/test';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { generateSync } from 'otplib';

import {
  expectOutcomeConfirmingIdentity,
  freshCode,
  signInAsRoot,
  storageDump,
  watchSecurityViolations,
} from './support/identity-helpers.js';
import { base32OfText } from './support/qr-image.js';

// El nombre importa: Playwright corre los archivos por orden alfabético con una sola organización
// compartida, y `identity.spec.ts` debe registrar a la Raíz primero. Este archivo entra con la clave
// que `identity` dejó guardada, como `vault.spec.ts`.

// Datos ficticios, solo para esta prueba.
const ACCOUNT_NAME = 'E2E Second Factor Account';
const CREDENTIAL_LABEL = 'Second factor login';
const CREDENTIAL_USERNAME = 'second.factor@e2e.test';
const CREDENTIAL_PASSWORD = 'Second-Factor-Passphrase-83';
/** 20 bytes de texto = 32 caracteres Base32, la longitud de una clave real. */
const PLATFORM_KEY = base32OfText('e2e-manual-key-00000');
const EXPORT_REASON = 'E2E check of the exported key';
const TOTP_PERIOD_SECONDS = 30;
const CODE_DIGITS = 6;
const WRONG_CODE = '000000';

/** Códigos válidos ahora: el del paso actual y sus vecinos, porque el paso puede cambiar al leerse. */
function validCodesNow(): string[] {
  const currentStep = Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS);
  return [-1, 0, 1].map((offset) =>
    generateSync({
      secret: PLATFORM_KEY,
      strategy: 'totp',
      epoch: (currentStep + offset) * TOTP_PERIOD_SECONDS,
    }),
  );
}

async function openAccounts(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
}

async function openSecondFactorDialog(page: Page): Promise<Locator> {
  await openAccounts(page);
  await page.getByRole('link', { name: `Credentials of the account ${ACCOUNT_NAME}` }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: ACCOUNT_NAME, exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: `Second factor of ${CREDENTIAL_LABEL}` }).click();
  const dialog = page.getByRole('dialog', { name: `Second factor of ${CREDENTIAL_LABEL}` });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe.serial('second factor: manual key, code on demand, export and retirement', () => {
  // Una sola sesión para todo el recorrido: cada código TOTP nuevo puede costar hasta ~30 s de espera.
  let context: BrowserContext;
  let page: Page;
  let violations: string[];
  let rootSecret = '';

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    context = await browser.newContext({ locale: 'en-US' });
    page = await context.newPage();
    violations = watchSecurityViolations(page);
    rootSecret = await signInAsRoot(page);

    await openAccounts(page);
    await page.getByRole('button', { name: 'Create account' }).click();
    const accountDialog = page.getByRole('dialog', { name: 'Create account' });
    await accountDialog.getByLabel('Platform').selectOption({ label: 'Instagram' });
    await accountDialog.getByLabel('Account name').fill(ACCOUNT_NAME);
    await accountDialog.getByRole('button', { name: 'Create account' }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      page.getByText(`The account ${ACCOUNT_NAME} was created.`),
    );
    await page.getByRole('link', { name: `Credentials of the account ${ACCOUNT_NAME}` }).click();
    await page.getByRole('button', { name: 'Add credential' }).click();
    const credentialDialog = page.getByRole('dialog', { name: 'Add credential' });
    await credentialDialog.getByLabel('Credential name').fill(CREDENTIAL_LABEL);
    await credentialDialog.getByLabel('Username').fill(CREDENTIAL_USERNAME);
    await credentialDialog
      .getByRole('textbox', { name: 'Password', exact: true })
      .fill(CREDENTIAL_PASSWORD);
    await credentialDialog.getByRole('button', { name: 'Save credential' }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      page.getByText(`Credential ${CREDENTIAL_LABEL} added`),
    );
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('registers a key by hand, refuses a wrong code and verifies with the right one', async () => {
    test.setTimeout(150_000);
    const dialog = await openSecondFactorDialog(page);
    await expect(dialog.getByText('No second factor')).toBeVisible();

    await dialog.getByLabel('Key or otpauth link').fill(PLATFORM_KEY);
    await dialog.getByRole('button', { name: 'Register', exact: true }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      dialog.getByText('Pending confirmation', { exact: true }),
    );

    // Un código incorrecto se rechaza con un mensaje y el factor sigue pendiente.
    await dialog.getByLabel('Platform code').fill(WRONG_CODE);
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: "The code does not match the platform's." }),
    ).toBeVisible();
    await expect(dialog.getByText('Pending confirmation', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Verified', { exact: true })).toHaveCount(0);

    await dialog.getByLabel('Platform code').fill(await freshCode(PLATFORM_KEY));
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(dialog.getByText('Verified', { exact: true })).toBeVisible();

    // La clave nunca queda en el navegador ni en la dirección.
    expect(await storageDump(page)).not.toContain(PLATFORM_KEY);
    expect(page.url()).not.toContain(PLATFORM_KEY);
    expect(violations).toEqual([]);
  });

  test('gives the current code on demand and it matches the key; it can be hidden at once', async () => {
    test.setTimeout(120_000);
    const dialog = page.getByRole('dialog', { name: `Second factor of ${CREDENTIAL_LABEL}` });
    // El diálogo sigue abierto de la prueba anterior (recorrido en serie, una sola página).
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Get code' }).click();
    // El código se muestra en un campo de solo lectura, no como texto de la página.
    const shown = dialog.getByRole('textbox', { name: 'Current code' });
    await expect(shown).toBeVisible();
    await expect(shown).toHaveValue(new RegExp(`^\\d{${String(CODE_DIGITS)}}$`));
    // Es el código que calcula la clave registrada (el del paso actual o un vecino).
    expect(validCodesNow()).toContain((await shown.inputValue()).trim());

    await dialog.getByRole('button', { name: 'Hide now' }).first().click();
    await expect(shown).toHaveCount(0);
    // Ni la clave ni el código quedan guardados en el navegador.
    expect(await storageDump(page)).not.toContain(PLATFORM_KEY);
    expect(violations).toEqual([]);
  });

  test('exports the key only with a written reason, then hides it and leaves nothing behind', async () => {
    test.setTimeout(150_000);
    const dialog = page.getByRole('dialog', { name: `Second factor of ${CREDENTIAL_LABEL}` });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Export key' }).click();
    // Sin motivo no se exporta.
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    // Se muestra el error de motivo y NO aparece el campo con la clave.
    await expect(dialog.getByText('Write a reason of 6 to 500 characters.')).toBeVisible();
    await expect(dialog.getByLabel('Key', { exact: true })).toHaveCount(0);

    await dialog.getByLabel('Reason').fill(EXPORT_REASON);
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      dialog.getByText('The key and the link will hide themselves', { exact: false }),
    );
    // La clave se muestra en un campo de solo lectura, no como texto de la página.
    await expect(dialog.getByLabel('Key', { exact: true })).toHaveValue(PLATFORM_KEY);

    await dialog.getByRole('button', { name: 'Hide now' }).first().click();
    await expect(dialog.getByText('The key was hidden.', { exact: false })).toBeVisible();
    await expect(dialog.getByLabel('Key', { exact: true })).toHaveCount(0);
    expect(await storageDump(page)).not.toContain(PLATFORM_KEY);
    expect(violations).toEqual([]);
  });

  test('retiring the second factor asks for confirmation and stops it issuing codes', async () => {
    test.setTimeout(120_000);
    const dialog = page.getByRole('dialog', { name: `Second factor of ${CREDENTIAL_LABEL}` });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Retire second factor' }).click();
    const confirm = page.getByRole('dialog', {
      name: `Retire the second factor of ${CREDENTIAL_LABEL}?`,
    });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Retire', exact: true }).click();
    await expectOutcomeConfirmingIdentity(
      page,
      rootSecret,
      dialog.getByText('Retired', { exact: true }),
    );
    await expect(dialog.getByRole('button', { name: 'Get code' })).toHaveCount(0);
    expect(violations).toEqual([]);
  });
});
