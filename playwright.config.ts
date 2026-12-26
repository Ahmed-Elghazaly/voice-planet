import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { writeFixture } from './e2e/fixtures';

/**
 * Browser tests against the production build.
 *
 * `npm run test:e2e` builds the app, serves it with `vite preview` and drives
 * it in Chromium with software WebGL. The fake microphone plays a speech-like
 * WAV written by e2e/fixtures.ts, so the recording path is tested end to end.
 * Set CHROMIUM_PATH to use an already-installed Chromium instead of
 * Playwright's own download.
 */
const executablePath = process.env.CHROMIUM_PATH;
const micFile = resolve('test-results/fake-mic.wav');
writeFixture(micFile);

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${micFile}%noloop`,
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
