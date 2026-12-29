import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    serviceWorkers: 'block',
    trace: 'off'
  },
  webServer: {
    command: "npm run preview -- --bypass-lock",
    gracefulShutdown: { signal: "SIGTERM", timeout: 3000 },
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false
  }
})
