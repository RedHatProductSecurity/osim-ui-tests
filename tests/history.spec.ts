import { FlawCreatePage } from '../pages/flawCreate';
import { FlawEditPage } from '../pages/flawEdit';
import { test, expect } from '../playwright/fixtures';

test.describe('flaw history', () => {
  test('shows an affect entry, or the button that loads a large history', async ({ page }) => {
    test.slow();
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    const flawEditPage = new FlawEditPage(page);
    await flawEditPage.addAffect({ productStream: 'rhel-8.10.0', component: 'kernel' });
    await flawEditPage.submitButton.click();
    await expect(page.getByText(/\d+ affects? created/i).first()).toBeVisible({ timeout: 60_000 });
    // History was fetched before this affect existed. Reload so the audit request includes it.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Save Changes', exact: true })).toBeVisible();

    const history = page.getByRole('heading', { name: 'History' });
    await history.scrollIntoViewIfNeeded();
    await expect(history).toBeVisible();

    const loadHistory = page.getByRole('button', { name: 'Load history' });
    if (await loadHistory.isVisible()) {
      await loadHistory.click();
    }

    // The loader is announced twice, so a single-element visibility check is ambiguous.
    await expect(page.getByText('Loading history...')).toHaveCount(0, { timeout: 90_000 });
    await expect(page.getByText(/^Affect:/).first()).toBeVisible();
  });
});
