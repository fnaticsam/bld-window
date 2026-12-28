import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['.ultimate/skills/preview-demo/pictures.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 300_000,
    disableConsoleIntercept: true,
  },
})
