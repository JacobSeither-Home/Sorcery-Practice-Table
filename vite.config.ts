import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build -- --mode single` produces one self-contained index.html.
// Each build gets its own id, written into the app and into version.json beside it. An open page asks for version.json now
// and then; when the id there is no longer its own, a newer build has been deployed and it shows the refresh reminder.
const buildId = `${(process.env.GITHUB_SHA ?? 'local').slice(0, 7)}-${Date.now().toString(36)}`;
export default defineConfig(({ mode, command }) => ({
  base: './',
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : []),
    { name: 'version-file', apply: 'build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: buildId, at: new Date().toISOString() }) }); } }],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'), __BUILD_ID__: JSON.stringify(command === 'build' ? buildId : 'dev') },
  test: { include: ['tests/**/*.test.ts'] },
}));
