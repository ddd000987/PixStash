// Shared "Sync now" action for Settings and the toolbar. See docs/SPEC.md section 13.4.

import { sendRequest } from '../../lib/messages';
import type { LibraryState } from './state.svelte';

const CLOUD_ERROR_CODES = new Set([
  'authRequired',
  'notConfigured',
  'network',
  'rateLimited',
  'forbidden',
  'notFound',
  'invalidRemote',
  'newerVersion',
  'needsChoice',
]);

export function cloudErrorMessage(app: LibraryState, code: string): string {
  const key = CLOUD_ERROR_CODES.has(code)
    ? `settings.cloud.error.${code}`
    : 'settings.cloud.error.network';
  return app.tr(key);
}

/**
 * Run a library sync, asking for the first-sync choice when needed.
 * Settings shows errors in its status line; the toolbar passes
 * `toastErrors` because it has no status line.
 */
export async function runCloudSync(
  app: LibraryState,
  opts: { toastErrors?: boolean } = {},
): Promise<void> {
  const fail = (code: string): void => {
    if (opts.toastErrors) app.pushToast(cloudErrorMessage(app, code), 'error');
  };
  try {
    const res = await sendRequest({ type: 'cloudSync' });
    if (!res) return;
    if (res.ok) {
      app.pushToast(app.tr(`settings.cloud.done.${res.outcome}`));
      return;
    }
    if (res.error !== 'needsChoice') {
      fail(res.error);
      return;
    }
    const choice = await app.askSyncChoice();
    if (!choice) return;
    const next = await sendRequest({ type: 'cloudSync', choice });
    if (!next) return;
    if (next.ok) {
      app.pushToast(app.tr(`settings.cloud.done.${next.outcome}`));
    } else {
      fail(next.error);
    }
  } catch {
    fail('network');
  }
}
