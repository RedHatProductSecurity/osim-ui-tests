import { FlawCreatePage } from '../pages/flawCreate';
import { FlawEditPage } from '../pages/flawEdit';
import { test, expect } from '../playwright/fixtures';
import { dismissToasts } from '../playwright/helpers';

function labelsTable(page: import('@playwright/test').Page) {
  // Header cells are not exposed as columnheader while the table sits in the section toggle.
  return page.locator('table').filter({ has: page.locator('th', { hasText: 'Contributor' }) });
}

async function clickThrough(locator: import('@playwright/test').Locator) {
  // The labels table sits under the sticky footer, so a pointer click never lands.
  await locator.evaluate((element) => {
    element.scrollIntoView({ block: 'center', inline: 'center' });
    if (element instanceof HTMLElement) element.click();
  });
}

async function clearJiraWarning(page: import('@playwright/test').Page, title: string) {
  // These warnings arrive after the form is painted and cover the fields under them.
  await page.getByText(title).waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
  await dismissToasts(page);
}

async function openLabels(page: import('@playwright/test').Page) {
  await clearJiraWarning(page, 'Failed to load contributors');
  const toggle = page.getByRole('button', { name: 'Labels' });
  await toggle.scrollIntoViewIfNeeded();
  const table = labelsTable(page);
  if (!await table.isVisible()) {
    await toggle.click();
  }
  await expect(table).toBeVisible();
  return table;
}

test.describe('flaw labels', () => {
  test('keeps a context label when the same save changes the title', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    const table = await openLabels(page);
    await clickThrough(table.locator('.table-new-row td'));

    const editing = table.locator('tbody tr').filter({ has: page.getByTitle('Save') });
    const nameSelect = editing.locator('select').nth(2);
    const optionCount = await nameSelect.locator('option').count();
    test.skip(optionCount === 0, 'No context labels are available from OSIDB');

    const labelName = (await nameSelect.locator('option').first().innerText()).trim();
    expect(labelName).not.toEqual('');
    await nameSelect.selectOption({ label: labelName });
    await editing.getByRole('textbox').fill(process.env.JIRA_EMAIL || 'e2e@redhat.com');
    // The contributor field searches Jira, and that warning covers the title.
    await clearJiraWarning(page, 'Failed to search jira users');
    await clickThrough(editing.getByTitle('Save'));

    const title = page.locator('.osim-input').filter({ hasText: 'Title' });
    const original = await title.locator('.osim-editable-text-value').innerText();
    const nextTitle = `${original} labeled`;
    await title.click();
    await title.getByRole('textbox').fill(nextTitle);
    await title.getByRole('textbox').press('Tab');

    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect(page.getByText('Flaw saved').first()).toBeVisible({ timeout: 60_000 });

    await page.reload();
    await expect(page.getByText(nextTitle, { exact: true })).toBeVisible();
    await openLabels(page);
    await expect(labelsTable(page).getByRole('cell', { name: labelName, exact: true })).toBeVisible();
  });

  test('locks workflow and alias labels against editing', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    const table = await openLabels(page);

    for (const [type, placeholder] of [
      ['workflow', 'Enter workflow label name'],
      ['alias', 'Enter alias name'],
    ] as const) {
      await clickThrough(table.locator('.table-new-row td'));
      const editing = table.locator('tbody tr').filter({ has: page.getByTitle('Save') });
      await editing.locator('select').nth(1).selectOption(type);
      await editing.getByPlaceholder(placeholder).fill(`e2e-${type}-${Date.now()}`);
      await clickThrough(editing.getByTitle('Save'));

      const row = table.locator('tbody tr', { hasText: type }).last();
      await expect(row.getByTitle('Edit label')).toHaveCount(0);
      await expect(row.locator('button').filter({ has: page.locator('.bi-pencil') })).toBeDisabled();
    }
  });

  test('lets a BU label change its contributor only', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    const flawEditPage = new FlawEditPage(page);
    await flawEditPage.addAffect({ productStream: 'rhel-8.10.0', component: 'kernel' });
    await flawEditPage.submitButton.click();
    await expect(page.getByText(/\d+ affects? created/i).first()).toBeVisible({ timeout: 60_000 });

    await page.reload();
    const table = await openLabels(page);
    const buRow = table.locator('tbody tr', { hasText: 'bu' });
    test.skip(await buRow.count() === 0, 'This product stream did not create a BU label');

    await expect(buRow.first().getByTitle('Edit label')).toBeEnabled();
    await expect(buRow.first().getByTitle('Delete label')).toHaveCount(0);
  });
});
