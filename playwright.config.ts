import { defineConfig, devices } from '@playwright/test'
import { ANON_KEY, APP_PORT, APP_URL, SUPABASE_URL } from './e2e/stack/config.mjs'

/**
 * Testes E2E contra a stack "Supabase local" (e2e/stack/start.sh).
 * O globalSetup sobe Postgres + PostgREST + Edge Function + gateway e aplica o seed;
 * o webServer sobe o Vite apontando para o gateway.
 * E2E_REUSE_STACK=1 reaproveita uma stack já no ar; E2E_KEEP_STACK=1 não a derruba no fim.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  use: {
    baseURL: APP_URL,
    trace: 'off',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    // inputs nativos de data seguem o idioma do processo do Chromium (no Linux: LANG/LANGUAGE) → dd/mm/aaaa
    launchOptions: { args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR' } },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `npx vite --port ${APP_PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${APP_PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
  },
})
