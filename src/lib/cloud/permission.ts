import { DRIVE_DOWNLOAD_ORIGIN } from './drive';

/** Optional host permissions for reading public Drive files (SPEC 13.2). */
export const DRIVE_READ_ORIGINS = [`${DRIVE_DOWNLOAD_ORIGIN}/*`];

/**
 * Ask for the optional Drive download host permission. Call it synchronously
 * from a click handler, before any other await: `permissions.request` needs
 * the user gesture. It resolves true without a prompt when already granted.
 */
export function ensureDriveReadPermission(): Promise<boolean> {
  return browser.permissions.request({ origins: [...DRIVE_READ_ORIGINS] });
}
