import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Browser-only glue (WebGL, Web Audio, workers, DOM wiring) is exercised
      // by the Playwright tests; the logic it calls is covered here.
      exclude: [
        'src/main.ts',
        'src/app/App.ts',
        'src/app/worker.ts',
        'src/app/workerClient.ts',
        'src/app/Recorder.ts',
        'src/app/Player.ts',
        'src/render/**',
        'src/ui/Timeline.ts',
        'src/ui/dom.ts',
        'src/env.d.ts',
      ],
      thresholds: { lines: 90, functions: 90, branches: 80, statements: 90 },
    },
  },
});
