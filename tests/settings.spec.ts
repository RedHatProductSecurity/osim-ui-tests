import { test, expect } from '@playwright/test';
import { loadStorage } from 'playwright/helpers';

interface UserSettings {
  showNotifications: boolean;
  affectsPerPage: number;
  trackersPerPage: number;
  isHidingLabels: boolean;
  privacyNoticeShown: boolean;
  aiUsageNoticeShown: boolean;
  unifiedCommentsView: boolean;
  affectsColumnWidths: number[];
  trackersColumnWidths: number[];
}

function noticeStorage(privacyNoticeShown: boolean, aiUsageNoticeShown: boolean) {
  // eslint-disable-next-line no-empty-pattern
  return async ({ }, use: (state: Awaited<ReturnType<typeof loadStorage>>) => Promise<void>) => {
    const state = await loadStorage();
    const index = state.origins[0].localStorage.findIndex(item => item.name === 'OSIM::USER-SETTINGS');

    const userSettings = JSON.parse(state.origins[0].localStorage[index].value) as UserSettings;
    userSettings.privacyNoticeShown = privacyNoticeShown;
    userSettings.aiUsageNoticeShown = aiUsageNoticeShown;
    userSettings.showNotifications = true;
    state.origins[0].localStorage[index].value = JSON.stringify(userSettings);

    await use(state);
  };
}

async function openSettings(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Current User' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
}

test.describe('settings page', () => {
  test.beforeEach(async ({ page }) => {
    await openSettings(page);
  });

  test('load setting page', async ({ page }) => {
    await expect(page).toHaveTitle(/Settings/);
  });

  test('configure api keys', async ({ page }) => {
    await page.getByLabel('Bugzilla API Key').fill(process.env.BUGZILLA_API_KEY);
    await page.getByLabel('JIRA API Token').fill(process.env.JIRA_API_KEY);

    await page.getByRole('button', { name: 'Save Settings' }).click();

    await expect(page.getByRole('button', { name: 'Current User' })).toContainText(process.env.JIRA_USERNAME);
  });
});

test.describe('privacy notice', () => {
  test.use({
    storageState: noticeStorage(false, true),
  });

  test('shows privacy notice toast only once', async ({ page }) => {
    await openSettings(page);
    await expect(page.getByText('Privacy Notice')).toBeVisible();
    await page.reload();
    await page.waitForLoadState('load');

    await expect(page.getByText('Privacy Notice')).not.toBeVisible();
  });
});

test.describe('AI usage notice', () => {
  test.use({
    storageState: noticeStorage(true, false),
  });

  test('shows AI usage notice toast only once', async ({ page }) => {
    await openSettings(page);
    await expect(page.getByText('AI Usage Notice')).toBeVisible();
    await page.reload();
    await page.waitForLoadState('load');

    await expect(page.getByText('AI Usage Notice')).not.toBeVisible();
  });
});
