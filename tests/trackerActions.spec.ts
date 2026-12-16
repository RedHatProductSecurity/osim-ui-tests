import type { Page } from '@playwright/test';
import { FlawCreatePage } from '../pages/flawCreate';
import { FlawEditPage } from '../pages/flawEdit';
import { test, expect } from '../playwright/fixtures';

function affectsTable(page: Page) {
  return page.locator('table').filter({ has: page.locator('thead:has-text("Product Stream")') }).first();
}

async function columnIndex(page: Page, header: string) {
  const headers = affectsTable(page).locator('thead th');
  const count = await headers.count();
  for (let index = 0; index < count; index++) {
    const label = (await headers.nth(index).innerText()).replace(/\s+/g, ' ').trim();
    if (label === header) return index;
  }
  throw new Error(`Affects column "${header}" was not found`);
}

test.describe('tracker actions', () => {
  test.describe.configure({ mode: 'serial' });
  test.slow();

  let flawId: string;

  test.beforeAll(async ({ browser }) => {
    flawId = await FlawCreatePage.createFlawWithAPI();
    const page = await browser.newPage();
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible({ timeout: 90_000 });
    const flawEditPage = new FlawEditPage(page);
    await flawEditPage.addAffect({
      productStream: 'rhel-8.10.0',
      component: 'kernel',
      purl: 'pkg:rpm/redhat/kernel',
    });
    await flawEditPage.submitButton.click();
    await expect(page.getByText(/\d+ affects? created/i).first()).toBeVisible({ timeout: 60_000 });
    await page.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible({ timeout: 90_000 });
    await page.getByRole('heading', { name: 'Affected Offerings' }).scrollIntoViewIfNeeded();
  });

  test('shows a tracker creation status on an affect without a tracker', async ({ page }) => {
    const trackerIndex = await columnIndex(page, 'Tracker');
    const cell = affectsTable(page).locator('tbody tr').first().locator('td').nth(trackerIndex);
    await cell.scrollIntoViewIfNeeded();
    await expect(cell).toContainText(/none|In Progress|Failed/);
  });

  test('opens the dialog for linking an existing tracker', async ({ page }) => {
    const link = affectsTable(page).getByRole('button', { name: 'Link existing tracker' });
    await link.scrollIntoViewIfNeeded();
    await link.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Link existing tracker' })).toBeVisible();
    await expect(dialog.getByText('rhel-8.10.0')).toBeVisible();
    await expect(dialog.getByText('kernel', { exact: true })).toBeVisible();
    await dialog.getByLabel('External tracker ID').fill('PROJ-1');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  });

  test('keeps a failed Jira tracker selected after bulk close', async ({ page }) => {
    const row = affectsTable(page).locator('tbody tr').first();
    await row.locator('input[type="checkbox"]').click();

    const close = page.getByRole('button', { name: 'Close trackers' });
    test.skip(!await close.isVisible(), 'The affect has no Jira tracker to close');

    await close.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Close Jira trackers' })).toBeVisible();

    const resolution = dialog.locator('#close-resolution');
    await expect(resolution).toBeVisible();
    const options = resolution.locator('option');
    const optionCount = await options.count();
    test.skip(optionCount < 2, 'Jira did not offer a close resolution');
    await resolution.selectOption({ index: 1 });

    const vex = dialog.locator('#close-vex');
    if (await vex.isEnabled()) {
      const vexCount = await vex.locator('option').count();
      if (vexCount > 1) await vex.selectOption({ index: 1 });
    }
    await dialog.locator('#close-comment').fill('e2e close');
    await dialog.getByRole('button', { name: 'Close trackers' }).click();

    const failure = dialog.getByText('Cannot close the selected trackers');
    if (await failure.isVisible()) {
      await expect(row.locator('input[type="checkbox"]')).toBeChecked();
      return;
    }

    await expect(dialog).toBeHidden({ timeout: 60_000 });
  });
});
