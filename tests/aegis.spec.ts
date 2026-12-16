import { FlawCreatePage } from '../pages/flawCreate';
import { test, expect } from '../playwright/fixtures';
import { authenticate, osidbBaseUrl } from '../playwright/helpers';

const pendingExplanation = 'Suggested from similar flaws';
const skipReason = 'AI generation is disabled';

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

async function seedAegisMeta(flawId: string, aegisMeta: Record<string, unknown>) {
  const flaw = await osidb(`/osidb/api/v2/flaws/${flawId}`);
  await osidb(`/osidb/api/v2/flaws/${flawId}`, {
    method: 'PUT',
    body: JSON.stringify({ ...flaw, aegis_meta: aegisMeta }),
  });
}

test.describe('aegis suggestions', () => {
  test('accepts a pending impact suggestion', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI({ withOwner: false });
    await seedAegisMeta(flawId, {
      impact: [{
        type: 'AI-Bot-Pending',
        timestamp: new Date().toISOString(),
        value: 'LOW',
        explanation: pendingExplanation,
        confidence: 0.86,
      }],
    });

    await page.goto(`/flaws/${flawId}`);
    const pending = page.getByRole('button', { name: /suggestion pending/ });
    await expect(pending).toBeVisible();
    await pending.click();

    const dialog = page.getByRole('dialog', { name: 'Aegis-AI-Bot suggestion pending' });
    await expect(dialog).toContainText(pendingExplanation);
    await expect(dialog).toContainText('0.86');
    await dialog.getByRole('button', { name: 'Accept' }).click();

    await expect(pending).toBeHidden();
    const impact = page.locator('label').filter({ hasText: 'Impact' }).locator('select');
    await expect(impact).toHaveValue('LOW');
  });

  test('rejects a pending impact suggestion', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI({ withOwner: false });
    await seedAegisMeta(flawId, {
      impact: [{
        type: 'AI-Bot-Pending',
        timestamp: new Date().toISOString(),
        value: 'LOW',
        explanation: pendingExplanation,
      }],
    });

    await page.goto(`/flaws/${flawId}`);
    const pending = page.getByRole('button', { name: /suggestion pending/ });
    await pending.click();
    await page.getByRole('dialog', { name: 'Aegis-AI-Bot suggestion pending' })
      .getByRole('button', { name: 'Reject' })
      .click();
    await expect(pending).toBeHidden();
    await expect(page.locator('label').filter({ hasText: 'Impact' }).locator('select')).toHaveValue('');
  });

  test('shows why a field suggestion was skipped', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await seedAegisMeta(flawId, {
      title: [{
        type: 'AI-Bot-Skipped',
        timestamp: new Date().toISOString(),
        skip_reason: skipReason,
      }],
    });

    await page.goto(`/flaws/${flawId}`);
    const skipped = page.getByRole('button', { name: 'AI-Bot suggestion unavailable' });
    await expect(skipped).toBeVisible();
    await skipped.click();
    await expect(page.getByRole('dialog', { name: 'AI-Bot suggestion unavailable' })).toContainText(skipReason);
  });

  test('requests a suggestion for the fields that are checked', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);

    const suggest = page.getByRole('button', { name: 'Multi Suggest', exact: true });
    test.skip(!await suggest.isVisible(), 'Multi Suggest is disabled in this environment');

    await page.getByRole('button', { name: 'Choose suggestion fields' }).click();
    const title = page.locator('#multi-suggest-title');
    await expect(title).toBeVisible();
    const unselect = page.getByRole('button', { name: 'Unselect all suggestion fields', exact: true });
    if (await unselect.isVisible()) await unselect.click();
    await title.check();
    await suggest.click();
    await expect(suggest).not.toHaveAttribute('aria-busy', 'true', { timeout: 120_000 });
  });

  test('saves steering notes with the flaw', async ({ page }) => {
    const flawId = await FlawCreatePage.createFlawWithAPI();
    await page.goto(`/flaws/${flawId}`);

    const menu = page.getByRole('button', { name: 'Choose suggestion fields' });
    test.skip(!await menu.isVisible(), 'Multi Suggest is disabled in this environment');

    const notes = 'Prefer the kernel component wording';
    await menu.click();
    await page.getByLabel('Steering notes (internal)').fill(notes);
    await page.getByRole('button', { name: 'Save notes' }).click();
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect(page.getByText('Flaw saved').first()).toBeVisible({ timeout: 60_000 });

    await page.reload();
    await page.getByRole('button', { name: 'Choose suggestion fields' }).click();
    await expect(page.getByLabel('Steering notes (internal)')).toHaveValue(notes);
  });
});

test('loads the KPI page and reports incomplete data when a source fails', async ({ page }) => {
  await page.goto('/kpi');
  await expect(page.getByRole('heading', { name: 'KPI Metrics' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
  await expect(page.getByText(/Incomplete KPI results|KPI metrics unavailable|Acceptance Rate/)).toBeVisible({
    timeout: 90_000,
  });
});
