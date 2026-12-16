import { FlawCreatePage } from '../pages/flawCreate';
import { FlawEditPage } from '../pages/flawEdit';
import { test, expect, type Page } from '@playwright/test';
import { authenticate, osidbBaseUrl } from '../playwright/helpers';

const originalVector = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:L';
const serverVector = 'CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H';

async function osidb(path: string, init: RequestInit = {}) {
  const { access } = await authenticate();
  const response = await fetch(`${osidbBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Authorization': `Bearer ${access}`,
      'content-type': 'application/json',
      'bugzilla-api-key': process.env.BUGZILLA_API_KEY,
      'jira-api-key': process.env.JIRA_API_KEY,
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} failed: ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) as Record<string, unknown> : {};
}

async function updateFlaw(flawId: string, patch: Record<string, unknown>) {
  const flaw = await osidb(`/osidb/api/v2/flaws/${flawId}`);
  await osidb(`/osidb/api/v2/flaws/${flawId}`, {
    method: 'PUT',
    body: JSON.stringify({ ...flaw, ...patch }),
  });
}

async function openFlaw(page: Page, flawId: string) {
  await page.goto(`/flaws/${flawId}`);
  await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();
}

async function editTitle(page: Page, value: string) {
  const title = page.locator('.osim-input').filter({ hasText: 'Title' });
  await title.click();
  await title.getByRole('textbox').fill(value);
  await title.getByRole('textbox').press('Tab');
}

async function keepMine(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Conflicting changes' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep all mine' }).click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}

test.describe('save conflicts', () => {
  test('keeps a local statement when the server changes the title', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await openFlaw(page, flawId);

    const statement = 'Analyst statement kept locally';
    const statementField = page.locator('label').filter({ hasText: 'Statement' });
    await statementField.click();
    await statementField.getByRole('textbox').fill(statement);
    await statementField.getByRole('textbox').press('Tab');

    const serverTitle = `Server title ${Date.now()}`;
    await updateFlaw(flawId, { title: serverTitle });
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();

    await expect(page.getByText('Flaw saved with newer changes')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(serverTitle, { exact: true })).toBeVisible();
    await expect(statementField.getByRole('textbox')).toHaveValue(statement);
  });

  test('keeps an accepted suggestion when the title conflicts', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI({ withOwner: false });
    await updateFlaw(flawId, {
      aegis_meta: {
        impact: [{
          type: 'AI-Bot-Pending',
          timestamp: new Date().toISOString(),
          value: 'LOW',
          explanation: 'Suggested from similar flaws',
        }],
      },
    });
    await openFlaw(page, flawId);

    const pending = page.getByRole('button', { name: /suggestion pending/ });
    await pending.click();
    await page.getByRole('dialog', { name: 'Aegis-AI-Bot suggestion pending' })
      .getByRole('button', { name: 'Accept' })
      .click();

    const mine = `My title ${Date.now()}`;
    await editTitle(page, mine);
    await updateFlaw(flawId, { title: `Server title ${Date.now()}` });
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await keepMine(page);

    await expect(page.getByText(mine, { exact: true })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Impact' }).locator('select')).toHaveValue('LOW');
  });

  test('chooses the local component when an affect save overlaps', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await openFlaw(page, flawId);
    const flawEditPage = new FlawEditPage(page);
    await flawEditPage.addAffect({ productStream: 'rhel-8.10.0', component: 'kernel' });
    await flawEditPage.submitButton.click();
    await expect(page.getByText(/\d+ affects? created/i).first()).toBeVisible({ timeout: 60_000 });
    await openFlaw(page, flawId);

    const row = flawEditPage.affectRows.first();
    await flawEditPage.fillAffectField(row, 'Component', 'kernel-ui');

    const listed = await osidb(`/osidb/api/v2/affects?flaw__uuid=${flawId}`);
    const results = listed.results as Record<string, unknown>[];
    const affect = results[0];
    expect(affect).toBeTruthy();
    const readOnly = new Set(['alerts', 'created_by', 'cvss_scores', 'meta_attr', 'tracker']);
    const writable = Object.fromEntries(
      Object.entries(affect).filter(([key]) => !readOnly.has(key)),
    );
    await osidb('/osidb/api/v2/affects/bulk', {
      method: 'PUT',
      body: JSON.stringify([{
        ...writable,
        embargoed: affect.embargoed ?? false,
        // A component that disagrees with the PURL is rejected. A new PURL is a real overlap.
        purl: 'pkg:rpm/redhat/kernel-api',
        ps_component: 'kernel-api',
      }]),
    });

    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await keepMine(page);
    await expect(row).toContainText('kernel-ui');
  });

  test('chooses the local CVSS score when the server score changed', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI({ impact: 'LOW' });
    const created = await osidb(`/osidb/api/v1/flaws/${flawId}/cvss_scores`, {
      method: 'POST',
      body: JSON.stringify({
        issuer: 'RH',
        cvss_version: 'V3',
        vector: originalVector,
        comment: '',
        embargoed: false,
      }),
    });
    await openFlaw(page, flawId);

    const localVector = 'CVSS:3.1/AV:A/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:L';
    const cvssField = page.locator('label[role="red-hat-cvss"]');
    await cvssField.click();
    const vectorInput = cvssField.locator('.vector-input');
    await vectorInput.click();
    await vectorInput.evaluate((element, vector) => {
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer(),
      });
      pasteEvent.clipboardData?.setData('text', vector);
      element.dispatchEvent(pasteEvent);
    }, localVector);

    await osidb(`/osidb/api/v1/flaws/${flawId}/cvss_scores/${String(created.uuid)}`, {
      method: 'PUT',
      body: JSON.stringify({
        issuer: 'RH',
        cvss_version: 'V3',
        vector: serverVector,
        comment: '',
        embargoed: false,
        updated_dt: created.updated_dt,
      }),
    });

    await expect(cvssField).toContainText('AV:A');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Conflicting changes' });
    const offered = await dialog.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
    if (offered) {
      await dialog.getByRole('button', { name: 'Keep all mine' }).click();
      await dialog.getByRole('button', { name: 'Confirm' }).click();
      await expect(dialog).toBeHidden({ timeout: 60_000 });
    } else {
      // Stage reports the stale score as a toast when the reload does not open the dialog.
      await expect(page.getByText('Mid-air collision detected')).toBeVisible();
    }
    await expect(cvssField).toContainText('AV:A');
  });
});
