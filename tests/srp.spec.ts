import type { Page } from '@playwright/test';
import { FlawCreatePage } from '../pages/flawCreate';
import { test, expect } from '../playwright/fixtures';
import { dismissToasts } from '../playwright/helpers';

async function openReportDialog(page: Page) {
  await page.getByRole('button', { name: 'Add Reportable Event' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add SRP Report' })).toBeVisible();
  return dialog;
}

const eventRowLabel = {
  'Actively Exploited Vulnerability': 'Exploits Kev Approved',
  'Severe Incident': 'Major Incident Approved',
} as const;

async function saveReport(page: Page, title: string, event: keyof typeof eventRowLabel) {
  const dialog = await openReportDialog(page);
  await dialog.locator('input[type="text"]').first().fill(title);
  await dialog.locator('select').first().selectOption({ label: event });
  await dialog.locator('textarea').first().fill('Evidence recorded by the e2e suite');
  const selectAll = dialog.getByRole('button', { name: /Select All/ });
  if (await selectAll.isVisible()) await selectAll.click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  // The list row shows the event type. The title stays on the report record.
  const row = page.locator('tr.report-row', { hasText: eventRowLabel[event] });
  await expect(row).toBeVisible();
  return row;
}

test.describe('SRP reporting', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.float-end', { hasText: /Loaded \d+/ })).toBeVisible();
    test.skip(
      !await page.locator('.osim-issue-queue thead').getByText('SRP Status', { exact: true }).isVisible(),
      'SRP reporting is disabled',
    );
  });

  test('shows SRP status in the queue and in advanced search', async ({ page }) => {
    await expect(page.locator('.osim-issue-queue thead').getByText('SRP Status', { exact: true })).toBeVisible();

    await page.goto('/search');
    const facet = page.locator('select.search-facet-field').first();
    await expect(facet.locator('option', { hasText: 'SRP Status' })).toHaveCount(1);
  });

  test('saves an AEV report, a milestone due date, and its payload', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    const section = page.getByRole('button', { name: 'CRA: SRP Reporting' });
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();

    const title = `AEV ${Date.now()}`;
    const row = await saveReport(page, title, 'Actively Exploited Vulnerability');
    await dismissToasts(page);
    await row.click();

    // 24h/72h/final due dates live in the payload dialog. "Edit" also matches "View/Edit Payload".
    await page.getByTitle('View/Edit Payload', { exact: true }).first().click();
    const payload = page.getByRole('dialog');
    await payload.locator('div').filter({ hasText: /^Due Date$/ }).locator('input[type="date"]').fill('2026-12-20');
    await payload.getByRole('button', { name: 'Save changes' }).click();
    await expect(payload).toBeHidden({ timeout: 60_000 });
  });

  test('saves a severe-incident payload and an additional information response', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    await page.getByRole('button', { name: 'CRA: SRP Reporting' }).scrollIntoViewIfNeeded();

    const title = `SI ${Date.now()}`;
    const row = await saveReport(page, title, 'Severe Incident');
    await dismissToasts(page);
    await row.click();

    await page.getByTitle('View/Edit Payload', { exact: true }).first().click();
    const payload = page.getByRole('dialog');
    await payload.getByRole('button', { name: 'Save changes' }).click();
    await expect(payload).toBeHidden({ timeout: 60_000 });

    await page.getByRole('button', { name: 'Add Additional Information Response' }).click();
    await page.locator('.dropdown-menu.show .dropdown-item').first().click();
    const air = page.getByRole('dialog');
    await expect(air.getByRole('heading', { name: 'Add Additional Information Response' })).toBeVisible();
    // Self Assign stays disabled when the signed-in user has no email.
    await air.locator('#request_source').fill('ENISA');
    await air.locator('#request_text').fill('Need the affected package list');
    await air.locator('#request_received_at').fill('2026-12-16');
    await air.locator('#owner').fill(process.env.JIRA_EMAIL || 'e2e@redhat.com');
    await air.getByRole('button', { name: 'Save' }).click();
    await expect(air).toBeHidden({ timeout: 60_000 });
  });
});
