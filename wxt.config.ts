import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  publicDir: 'src/public',
  modules: ['@wxt-dev/module-svelte'],
  manifest: {
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage', 'unlimitedStorage', 'declarativeNetRequest'],
    host_permissions: ['*://www.pixiv.net/*', '*://i.pximg.net/*'],
    optional_host_permissions: ['https://drive.usercontent.google.com/*'],
    action: {},
  },
});
