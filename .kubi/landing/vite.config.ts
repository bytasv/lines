import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../web/src');

/** The stand-ins kubi.config.tsx gives the islands: no bridge, no sign-in, a store a subtree can lay its own state over. */
const MOCKS: Record<string, string> = {
  'components/BrandMark.tsx': 'brandMark.tsx',
  'components/MonacoDiffModal.tsx': 'monacoDiffModal.tsx',
  'ws.ts': 'ws.ts',
  'store.ts': 'store.tsx',
  'lib/clerk.ts': 'clerkConfig.ts',
  'lib/layout.ts': 'layout.tsx',
  'lib/shares.ts': 'shares.ts',
  'lib/useVoiceDictation.ts': 'useVoiceDictation.tsx',
  'lib/monacoSetup.ts': 'monacoSetup.ts',
  'lib/whatsNew.ts': 'whatsNew.ts',
};
const mockOf = (file: string) => path.resolve(here, '../mocks', file);

const mocks: Plugin = {
  name: 'lines-landing-mocks',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source === '@clerk/clerk-react') return mockOf('clerk.tsx');
    if (!importer || !/^\.{1,2}\//.test(source)) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    const mock = found && MOCKS[path.relative(src, found.id)];
    // A stand-in reads the real one it stands in for.
    return mock && importer !== mockOf(mock) ? mockOf(mock) : null;
  },
};

/** Serves the pictures' scenes for export.mjs, or to look at: npx vite --config .kubi/landing/vite.config.ts */
export default defineConfig({
  root: here,
  cacheDir: path.resolve(here, '../../node_modules/.vite-landing-pictures'),
  plugins: [mocks, react()],
  css: { postcss: path.resolve(here, '../../web') },
  resolve: { dedupe: ['react', 'react-dom', '@mantine/core', '@mantine/hooks'] },
  server: { host: '127.0.0.1', hmr: false, fs: { allow: [path.resolve(here, '../..')] } },
  clearScreen: false,
});
