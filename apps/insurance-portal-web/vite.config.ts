import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

function precompressAssets(): Plugin {
  return {
    name: 'precompress-assets',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      if (!dir) return;
      for (const name of Object.keys(bundle)) {
        if (!/\.(?:js|css)$/.test(name)) continue;
        const file = path.join(dir, name);
        const contents = readFileSync(file);
        if (contents.byteLength < 1024) continue;
        writeFileSync(file + '.gz', gzipSync(contents));
        writeFileSync(
          file + '.br',
          brotliCompressSync(contents, {
            params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
          }),
        );
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, '');

  const appPort = Number(env.VITE_APP_PORT || 9092);

  if (!Number.isInteger(appPort) || appPort < 1 || appPort > 65535) {
    throw new Error(`Invalid VITE_APP_PORT: ${env.VITE_APP_PORT}`);
  }

  return {
    plugins: [react(), tailwindcss(), precompressAssets()],

    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),

        '@insurance-max/contracts': path.resolve(
          __dirname,
          '../../libs/contracts/src',
        ),

        '@insurance-max/portal-shared': path.resolve(
          __dirname,
          '../../libs/portal-shared/src',
        ),
      },
    },

    server: {
      host: '0.0.0.0',
      port: appPort,
      strictPort: true,
    },

    preview: {
      host: '0.0.0.0',
      port: appPort,
      strictPort: true,
    },

    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      // Wizard/page tests render large trees; the 5s default is too tight
      // when the whole suite runs in parallel.
      testTimeout: 20_000,
      pool: 'forks',
      execArgv: [
        `--localstorage-file=${path.resolve(
          __dirname,
          'node_modules/.vitest-localstorage',
        )}`,
      ],
    },
  };
});
