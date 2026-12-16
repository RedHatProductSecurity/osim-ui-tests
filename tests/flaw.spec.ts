import type { CommentType } from 'pages/flawEdit';
import { FlawCreatePage, type FlawType } from '../pages/flawCreate';
import { test, expect } from '../playwright/fixtures';
import { dismissToasts } from '../playwright/helpers';

test.describe('flaw list', () => {
  // Create multiple flaws so list/sort tests have data
  test.beforeAll(async () => {
    // Create 3 flaws for sorting tests to work properly
    await Promise.all([
      FlawCreatePage.createFlawWithAPI(),
      FlawCreatePage.createFlawWithAPI(),
      FlawCreatePage.createFlawWithAPI(),
    ]);
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.float-end', { hasText: /Loaded \d+/ })).toBeVisible();
  });

  test('redirect to flaw page on click', async ({ page }) => {
    await page.locator('td:nth-child(1)').first().click();
    await expect(page).toHaveURL(/flaws\/\w+/);
  });

  test('filter by owner', async ({ page }) => {
    const userEmail = process.env.JIRA_EMAIL;
    if (!userEmail) throw new Error('JIRA_EMAIL env var is required');

    // Create a flaw with the current user as owner for this specific test
    await FlawCreatePage.createFlawWithAPI({ withOwner: true });

    await page.locator('label').filter({ hasText: 'My Issues' }).check();
    // Wait for the filtered results to load (not just any "Loaded" text)
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Loaded')).toBeVisible();

    // Owner moves when SRP Status is inserted, so read the column by its header.
    const headers = page.locator('.osim-issue-queue thead th');
    const headerCount = await headers.count();
    let ownerIndex = -1;
    for (let index = 0; index < headerCount; index++) {
      const label = (await headers.nth(index).innerText()).replace(/\s+/g, ' ').trim();
      if (label.startsWith('Owner')) {
        ownerIndex = index;
        break;
      }
    }
    expect(ownerIndex).toBeGreaterThanOrEqual(0);

    const firstOwnerCell = page.locator('tr.osim-issue-queue-item').first().locator('td').nth(ownerIndex);
    await expect(firstOwnerCell).toHaveText(userEmail);
  });

  test.describe('sort flaws', () => {
    test.beforeEach(async ({ page }) => {
      await expect.soft(page.locator('.float-end', { hasText: /Loaded \d+/ })).toBeVisible();
    });

    // Only test columns where flaws have unique values (impact/state/owner are same for all test flaws)
    ['id', 'created', 'title'].forEach((column) => {
      test(`sort by ${column}`, async ({ page }) => {
        const loaded = page.locator('.float-end', { hasText: /Loaded \d+/ });
        // This column is sorted in descending order by default.
        if (column !== 'created') {
          await page.locator(`th:has-text("${column}")`).click();
          await expect.soft(loaded).toBeVisible();
        }
        const firstItem = await page.locator('td:nth-child(1)').first().innerText();

        await page.locator(`th:has-text("${column}")`).click();
        await expect.soft(loaded).toBeVisible();

        expect.soft(await page.locator('td:nth-child(1)').first().innerText()).not.toEqual(firstItem);

        // Avoid running further if there were soft assertion failures.
        expect(test.info().errors).toHaveLength(0);
      });
    });
  });
});

test.describe('flaw creation', () => {
  (['embargoed', 'public'] as const).forEach((type: FlawType) => {
    test(`create ${type} flaw`, async ({ page, flawCreatePage }) => {
      test.slow();
      await flawCreatePage.createFlaw({ type, full: true });

      await expect.soft(page.getByText('Flaw created')).toBeVisible({ timeout: 60_000 });
      await expect(page).toHaveURL(/flaws\/(?!new)\w+/, { timeout: 60_000 });
    });
  });
  // TODO: Add tests for specific fields and special cases.
});

test.describe('flaw edition', () => {
  let flawId: string;
  test.beforeAll(async () => {
    flawId = await FlawCreatePage.createFlawWithAPI();
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(`/flaws/${flawId}`);
  });

  (['public', 'private'] as const).forEach((type: CommentType) => {
    test(`can add a ${type} comment`, async ({ page, flawEditPage }) => {
      await flawEditPage.addComment(type);
      await expect(page.getByText(new RegExp(`${type} comment saved`, 'i')).first()).toBeVisible();
    });
  });

  test(`can add an internal comment`, async ({ page, flawEditPage }) => {
    test.skip(!!process.env.CI, 'Internal comments require Jira integration - not available in CI');

    const internalTab = flawEditPage.internalCommentTab;
    await expect(internalTab).toBeVisible();
    test.skip(await internalTab.isDisabled(), 'Internal comments are not available for this account');

    await flawEditPage.addComment('internal');
    await expect(page.getByText(new RegExp(`internal comment saved`, 'i')).first()).toBeVisible();
  });

  test('jira link opens task in new page', async ({ flawEditPage, context }) => {
    test.skip(!!process.env.CI, 'Jira link requires Jira integration - not available in CI');

    const jiraLink = flawEditPage.jiraLink;
    await expect(jiraLink).toBeVisible({ timeout: 10000 });
    await expect(jiraLink).toHaveAttribute('href', /browse/);

    const [newPage] = await Promise.all([
      context.waitForEvent('page'),
      jiraLink.click(),
    ]);

    expect(newPage).toBeTruthy();
    await newPage.close();
  });

  test('can change the title', async ({ page, flawEditPage }) => {
    await dismissToasts(page);
    const title = await flawEditPage.titleBox.locator('.osim-editable-text-value').innerText();
    const newTitle = title + ' edited';

    await flawEditPage.fillTextBox(flawEditPage.titleBox, newTitle);
    await flawEditPage.submitButton.click();

    await expect(page.getByText('Flaw saved').first()).toBeVisible();
    await expect(page.getByText(newTitle, { exact: true })).toBeVisible();
  });

  test.describe('affects', () => {
    test('can add an affect', async ({ page, flawEditPage }) => {
      await flawEditPage.addAffect();
      await flawEditPage.submitButton.click();
      await expect(page.getByText(/\d+ affects? created/i).first()).toBeVisible();
    });
  });
});
