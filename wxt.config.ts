import { defineConfig } from 'wxt';

// Public key that fixes the extension id to faklnlahkkffdplfebfficecilaghgke
// in development builds and in the zips published on GitHub, so the Google
// OAuth redirect URI (https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/)
// stays valid and an unpacked install keeps its data when it is replaced by a
// newer version. Store builds (`npm run zip:store`, which sets
// PIXSTASH_STORE_BUILD=1) leave it out: the stores reject it and assign their
// own ids. See docs/SPEC.md 13.4.
const MANIFEST_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAszIDabD8WQVS11IhPtddM1l3nh5+viAs5t7bIFbu3MoaLKID9+g1iD0QLFaOUrHy5Ly2Z4O0evsaIeAYaFgUg/UOpxkAA8kEqeS5kwEFjzY70XZmq3ApXNZf8rlWI+v1N+V7rMoH6RQAhqWKtbHw3cr5OrvgZmAmSYhwr9cEDaglyFSMAAxqLd0zNyQMm31THaUy/MI8humwHsIQD6ObWwZKpCNbOw/LM//ZeN0bBnTp6ZFNpy+Xu/tGUIaNmn3N0E3RTT2j/jVGZ1QxKBDAl8n6l0S1bw8Xn5SHZTGf8YEnpuj4gG+R053dNmqlk0AhkMBQ13MHXoyWbaX84D0UCwIDAQAB';

// The config runs in Node, but the project has no Node type definitions.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } })
  .process?.env;
const STORE_BUILD = env?.PIXSTASH_STORE_BUILD === '1';

export default defineConfig({
  srcDir: 'src',
  // Store builds go to their own folder and zip so they never overwrite the
  // GitHub build.
  ...(STORE_BUILD
    ? {
        outDirTemplate: '{{browser}}-mv{{manifestVersion}}-store',
        zip: { artifactTemplate: '{{name}}-{{version}}-{{browser}}-store.zip' },
      }
    : {}),
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-svelte'],
  manifest: () => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage', 'unlimitedStorage', 'declarativeNetRequest', 'identity', 'alarms'],
    host_permissions: ['*://www.pixiv.net/*', '*://i.pximg.net/*'],
    optional_host_permissions: [
      'https://drive.usercontent.google.com/*',
      'https://www.googleapis.com/*',
    ],
    action: {},
    ...(STORE_BUILD ? {} : { key: MANIFEST_KEY }),
  }),
});
