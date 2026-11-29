// Renders the extension icons and the store promo tile with headless Chrome.
// Usage: node scripts/render-assets.mjs   (set CHROME to override the browser path)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const chrome = CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  console.error('No Chrome or Edge found. Set CHROME to the browser path.');
  process.exit(1);
}

const work = join(tmpdir(), 'pixstash-render');
mkdirSync(work, { recursive: true });

function screenshot(url, out, width, height) {
  mkdirSync(dirname(out), { recursive: true });
  execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--default-background-color=00000000',
    `--user-data-dir=${join(work, 'profile')}`,
    `--window-size=${width},${height}`,
    `--screenshot=${out}`,
    url,
  ], { stdio: 'ignore' });
  console.log(`wrote ${out}`);
}

const svg = readFileSync(join(root, 'assets/icon.svg'), 'utf8');
for (const size of [16, 32, 48, 128]) {
  const page = join(work, `icon-${size}.html`);
  writeFileSync(
    page,
    `<!doctype html><html><body style="margin:0;background:transparent">` +
      svg.replace('width="128" height="128"', `width="${size}" height="${size}" style="display:block"`) +
      `</body></html>`,
  );
  screenshot(pathToFileURL(page).href, join(root, `src/public/icon/${size}.png`), size, size);
}

// Store icon: 96x96 artwork with 16px transparent padding, as the Chrome Web Store recommends.
const storeIconPage = join(work, 'icon-store.html');
writeFileSync(
  storeIconPage,
  `<!doctype html><html><body style="margin:0;padding:16px;background:transparent">` +
    svg.replace('width="128" height="128"', 'width="96" height="96" style="display:block"') +
    `</body></html>`,
);
screenshot(pathToFileURL(storeIconPage).href, join(root, 'assets/store/icon-128.png'), 128, 128);

screenshot(
  pathToFileURL(join(root, 'assets/store/promo-small.html')).href,
  join(root, 'assets/store/promo-small.png'),
  440,
  280,
);

rmSync(work, { recursive: true, force: true });
