# Contributing

1. `npm install`, then `npm run dev` and open the printed localhost address (the microphone only works on localhost or https).
2. Keep logic in the pure modules (`src/audio`, `src/planet`, `src/demo`, `src/math`) and cover it with a test in `tests/`. Browser glue (microphone, Web Audio, WebGL, DOM) stays thin.
3. Anything that feeds the analysis or the planet's geometry must use `src/math/detmath.ts`, never `Math.sin`, `Math.exp`, `**` and friends, or the "same recording, same planet" promise breaks between browsers. The golden-fingerprint test in `tests/planet/planet.test.ts` catches accidental changes; if you change the maths on purpose, update it and say so in the changelog, because saved recordings will grow different planets.
4. Before pushing, run `npm run check` (types, lint, formatting, unit tests with coverage thresholds) and `npm run test:e2e` (builds and runs the browser tests).
5. Write in plain words, in code comments and in the UI. Explain why, not what.
