import path from 'node:path'
import { defineConfig } from 'vitest/config'

const root = import.meta.dirname

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(root, './src'),
      // The Workers runtime module and the server-only marker do not exist
      // under Node, so tests get inert stand-ins.
      'cloudflare:workers': path.resolve(root, './src/test/stubs/cloudflare-workers.ts'),
      'server-only': path.resolve(root, './src/test/stubs/server-only.ts'),
      'next/navigation': path.resolve(root, './src/test/stubs/next-navigation.ts'),
      // The project runs on vinext, which supplies the `next/*` modules.
      'next/server': 'vinext/shims/server',
    },
  },
})
