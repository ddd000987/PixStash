import { defineConfig } from 'wxt';

// Public key that fixes the extension id in development builds to
// faklnlahkkffdplfebfficecilaghgke, so the Google OAuth redirect URI
// (https://faklnlahkkffdplfebfficecilaghgke.chromiumapp.org/) stays valid.
// Store builds get their id from the store. See docs/SPEC.md 13.4.
const DEV_MANIFEST_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAszIDabD8WQVS11IhPtddM1l3nh5+viAs5t7bIFbu3MoaLKID9+g1iD0QLFaOUrHy5Ly2Z4O0evsaIeAYaFgUg/UOpxkAA8kEqeS5kwEFjzY70XZmq3ApXNZf8rlWI+v1N+V7rMoH6RQAhqWKtbHw3cr5OrvgZmAmSYhwr9cEDaglyFSMAAxqLd0zNyQMm31THaUy/MI8humwHsIQD6ObWwZKpCNbOw/LM//ZeN0bBnTp6ZFNpy+Xu/tGUIaNmn3N0E3RTT2j/jVGZ1QxKBDAl8n6l0S1bw8Xn5SHZTGf8YEnpuj4gG+R053dNmqlk0AhkMBQ13MHXoyWbaX84D0UCwIDAQAB';

export default defineConfig({
  srcDir: 'src',
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-svelte'],
  manifest: ({ mode }) => ({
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
    ...(mode === 'development' ? { key: DEV_MANIFEST_KEY } : {}),
  }),
});
