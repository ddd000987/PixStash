// Builds and zips PixStash for the Chrome Web Store / Edge Add-ons: the same
// production build as `npm run zip`, but without the manifest `key` and into
// `.output/chrome-mv3-store` / `pixstash-{version}-chrome-store.zip`.
// See wxt.config.ts.
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['wxt', 'zip'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, PIXSTASH_STORE_BUILD: '1' },
});
process.exit(result.status ?? 1);
