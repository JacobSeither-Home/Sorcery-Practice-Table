import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// `npm run build -- --mode single` produces one self-contained index.html.
// Each build gets its own id, written into the app and into version.json beside it. An open page asks for version.json now
// and then; when the id there is no longer its own, a newer build has been deployed and it shows the refresh reminder.
const buildId = `${(process.env.GITHUB_SHA ?? 'local').slice(0, 7)}-${Date.now().toString(36)}`;

// Installed-app support (src/app/pwa.ts): writes sw.js from pwa/sw.js with this build's id and the list of files it keeps
// for offline use. Not made for the single-file build, which has nothing beside index.html to keep.
const PUBLIC_KEEP = ['manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];
const serviceWorker = (): Plugin => ({
  name: 'service-worker', apply: 'build', enforce: 'post',
  generateBundle(_o, bundle) {
    const files = ['./', ...Object.keys(bundle).filter((f) => f !== 'version.json' && !f.endsWith('.map')), ...PUBLIC_KEEP];
    const source = readFileSync(new URL('./pwa/sw.js', import.meta.url), 'utf8').replace('__BUILD__', buildId).replace('__FILES__', JSON.stringify(files));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});
export default defineConfig(({ mode, command }) => ({
  base: './',
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [serviceWorker()]),
    { name: 'version-file', apply: 'build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: buildId, at: new Date().toISOString() }) }); } }],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'), __BUILD_ID__: JSON.stringify(command === 'build' ? buildId : 'dev') },
  test: { include: ['tests/**/*.test.ts'] },
}));
