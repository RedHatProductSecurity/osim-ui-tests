import { FlawCreatePage } from '../pages/flawCreate';
import { test, expect } from '../playwright/fixtures';
import { dayjs, dismissToasts } from '../playwright/helpers';

test.describe('flaw form guards', () => {
  test('reset restores a title edit', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI({ impact: 'LOW' });
    await page.goto(`/flaws/${flawId}`);

    const save = page.getByRole('button', { name: 'Save Changes', exact: true });
    const reset = page.getByRole('button', { name: 'Reset Changes', exact: true });
    await expect(save).toBeVisible();
    // The Jira contributor warning arrives after the form and covers the title.
    await page.getByText('Failed to load contributors')
      .waitFor({ state: 'visible', timeout: 15_000 })
      .catch(() => undefined);
    await dismissToasts(page);

    // The CVSS calculator inserts a blank score, which leaves Save enabled on a scoreless flaw.
    if (await reset.isEnabled()) await reset.click();

    const title = page.locator('.osim-input').filter({ hasText: 'Title' });
    const original = await title.locator('.osim-editable-text-value').innerText();
    if (await save.isDisabled()) {
      await expect(reset).toBeDisabled();
    }

    await dismissToasts(page);
    await title.click();
    await title.getByRole('textbox').fill(`${original} edited`);
    await title.getByRole('textbox').press('Tab');

    await expect(save).toBeEnabled();
    await expect(reset).toBeEnabled();

    await reset.click();
    await expect(title).toContainText(original);
  });

  test('rejects an owner that is not an email', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI({ withOwner: false });
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    await dismissToasts(page);
    const owner = page.locator('.osim-input').filter({ has: page.getByText('Owner', { exact: true }) });
    await owner.locator('.osim-editable-text').click();
    await owner.locator('input').fill('not-an-email');
    // Tab stays inside the field on Self Assign, so the value is not committed.
    await owner.locator('button:has(i.bi-check)').click();
    await owner.hover();

    await expect(owner.getByText('Owner must be a valid email address.')).toBeVisible();
  });

  test('creates a new flaw with an empty source component', async ({ page, flawCreatePage }) => {
    test.slow();
    await flawCreatePage.fillTextBox(flawCreatePage.titleBox, `Test flaw ${flawCreatePage.id}`);
    await flawCreatePage.fillSelect(flawCreatePage.impactBox, 'LOW');
    await flawCreatePage.fillSelect(flawCreatePage.sourceBox, 'REDHAT');
    await flawCreatePage.fillTextArea(flawCreatePage.comment0Box, 'Empty source component while NEW');
    await flawCreatePage.fillTextBox(
      flawCreatePage.publicDateBox,
      dayjs().subtract(5, 'minutes').format('YYYY-MM-DD HH:mm'),
    );

    await flawCreatePage.submitButton.click();
    await expect(page.getByText('Flaw created')).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/flaws\/(?!new)\w+/, { timeout: 60_000 });
  });
});
