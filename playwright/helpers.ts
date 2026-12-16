import { Agent, setGlobalDispatcher } from 'undici';
import { type BrowserContextOptions, type Page } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'fs/promises';
import dayjs_base from 'dayjs';
import utc_plugin from 'dayjs/plugin/utc';
import { existsSync } from 'fs';

dayjs_base.extend(utc_plugin);

const agent = new Agent({
  connect: {
    rejectUnauthorized: false,
  },
});

setGlobalDispatcher(agent);

interface JSONResponse {
  access: string;
  refresh: string;
}

const storagePath = 'playwright/.auth/';

// Use http for localhost (CI), https otherwise
export const osidbBaseUrl = () => {
  const host = process.env.OSIDB_URL || '';
  const protocol = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
  return `${protocol}://${host}`;
};

async function authenticateWithKerberos(): Promise<{ access: string; refresh: string; cookies: string[] }> {
  const kerberos = await import('kerberos');
  const { GSS_MECH_OID_KRB5, initializeClient } = kerberos.default;
  const client = await initializeClient(`HTTP@${process.env.OSIDB_URL}`, {
    mechOID: GSS_MECH_OID_KRB5,
  });
  const ticket = await client.step('');

  const resp = await fetch(`${osidbBaseUrl()}/auth/token`, {
    headers: {
      Authorization: `Negotiate ${ticket}`,
    },
    method: 'GET',
  });

  const { access, refresh } = await resp.json() as JSONResponse;
  const cookies = resp.headers.getSetCookie();

  return { access, refresh, cookies };
}

async function authenticateWithCredentials(): Promise<{ access: string; refresh: string; cookies: string[] }> {
  const resp = await fetch(`${osidbBaseUrl()}/auth/token`, {
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
    body: JSON.stringify({
      username: process.env.OSIM_USERNAME,
      password: process.env.OSIM_PASSWORD,
    }),
  });

  if (!resp.ok) {
    throw new Error(`Authentication failed: ${resp.status} ${resp.statusText}`);
  }

  const { access, refresh } = await resp.json() as JSONResponse;
  const cookies = resp.headers.getSetCookie();

  return { access, refresh, cookies };
}

export async function authenticate(): Promise<{ refresh: string; access: string; cookies: string[] }> {
  // Use credentials auth if username/password are provided, otherwise fall back to Kerberos
  if (process.env.OSIM_USERNAME && process.env.OSIM_PASSWORD) {
    return authenticateWithCredentials();
  }
  return authenticateWithKerberos();
}

type Optional<T, K extends keyof T> = Pick<Partial<T>, K> & Omit<T, K>;
type Storage = Exclude<BrowserContextOptions['storageState'], undefined | string>;

export async function loadStorage(): Promise<Storage> {
  const storage = JSON.parse(await readFile(`${storagePath}/user.json`, 'utf8')) as Storage;
  return storage;
}

export async function saveStorage(storage: Optional<Storage, 'cookies'>): Promise<void> {
  if (!existsSync(storagePath)) {
    await mkdir(storagePath, { recursive: true });
  }
  await writeFile(`${storagePath}/user.json`, JSON.stringify(storage, null, 2));
}

export async function getFlawFromAPI<T extends string>(uuid: string, fields?: T[]): Promise<Record<T, unknown>> {
  const { access } = await authenticate();

  let url = `${osidbBaseUrl()}/osidb/api/v1/flaws/${uuid}`;
  if (fields) {
    url += '?' + new URLSearchParams({ include_fields: fields.join(',') }).toString();
  }

  const resp = await fetch(url, {
    headers: {
      Authorization: 'Bearer ' + access,
    },
    method: 'GET',
  });

  return (await resp.json() as Record<T, unknown>);
}

export async function saveApiKeysToBackend(apiKeys: { bugzilla?: string; jira?: string }): Promise<void> {
  const { access } = await authenticate();

  const resp = await fetch(`${osidbBaseUrl()}/osidb/integrations`, {
    headers: {
      'Authorization': 'Bearer ' + access,
      'Content-Type': 'application/json',
    },
    method: 'PATCH',
    body: JSON.stringify(apiKeys),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to save API keys: ${resp.status} ${resp.statusText} - ${text}`);
  }
}

/** Close persistent toasts so they cannot intercept the next click. */
export async function dismissToasts(page: Page) {
  const clearAll = page.locator('.osim-toast-container').getByRole('button', { name: /Clear All/i });
  const close = page.locator('.osim-toast-close-btn');
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await clearAll.isVisible().catch(() => false)) {
      // Toast timestamps re-render every second, so a normal click never becomes stable.
      const clicked = await clearAll.click({ force: true, timeout: 1000 }).then(() => true, () => false);
      if (!clicked) return;
      continue;
    }
    const button = close.first();
    if (!await button.isVisible().catch(() => false)) return;
    const clicked = await button.click({ force: true, timeout: 1000 }).then(() => true, () => false);
    if (!clicked) return;
  }
}

/**
 * Sleep is discouraged in tests, don't use for UI interactions.
 * https://playwright.dev/docs/api/class-page#page-wait-for-timeout
 */
export async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
export const { utc: dayjs } = dayjs_base;
