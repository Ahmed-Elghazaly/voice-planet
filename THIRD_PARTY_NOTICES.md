# Third-party notices

Worldsong's own code is MIT-licensed (see [LICENSE](LICENSE)). It ships with, or builds in, the following work by others.

## three.js (`three` 0.187.0)

- **What:** the WebGL renderer, `OrbitControls` (drag to turn, scroll to zoom) and `GLTFExporter` (the 3D model download).
- **Licence:** MIT. Copyright © 2010–2026 three.js authors.
- **Where:** installed from npm and bundled by Vite.

## Manrope (`@fontsource-variable/manrope` 5.3.2)

- **What:** the interface typeface.
- **Licence:** SIL Open Font License 1.1. Copyright 2019 The Manrope Project Authors.
- **Where:** bundled by Vite.

## FDLIBM

- **What:** the polynomial coefficients and argument-reduction constants in `src/math/detmath.ts` (sine, cosine, exponential, logarithm).
- **Licence:** "Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved. Developed at SunSoft, a Sun Microsystems, Inc. business. Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved."
- **Note:** the code is an original TypeScript implementation; only the published constants are taken from FDLIBM.

## Published methods and data

- **YIN pitch estimation** (`src/audio/pitch.ts`): de Cheveigné and Kawahara, J. Acoust. Soc. Am. 111(4), 2002. Original implementation; the octave check and the outlier clean-up are additions documented in the code.
- **Loudness** (`src/audio/loudness.ts`, `src/audio/biquad.ts`): ITU-R BS.1770-4. The K-weighting prototype parameters for other sample rates are those published by Brecht De Man (AES 2018) and used by pyloudnorm (MIT).
- **Syllable nuclei** (`src/audio/syllables.ts`): after de Jong and Wempe, Behavior Research Methods 41(2), 2009. Original implementation.
- **OKLab** (`src/planet/color.ts`): Björn Ottosson, 2020, public domain / MIT. Matrices as published.
- **Improved gradient noise** (`src/planet/noise.ts`): Ken Perlin, SIGGRAPH 2002. Original implementation with hashed gradients.
- **MurmurHash3 and sfc32** (`src/math/random.ts`): Austin Appleby (public domain) and Chris Doty-Humphrey's PractRand (public domain). Original implementations.
- **Vowel formants** in `src/demo/voice.ts`: averaged, rounded values after Peterson and Barney (1952). Measurements, not copied text.
- **Klatt resonator and Rosenberg pulse** (`src/demo/voice.ts`): Klatt, J. Acoust. Soc. Am. 67(3), 1980; Rosenberg, J. Acoust. Soc. Am. 49(2B), 1971. Original implementation.

## Development tools

Vite, TypeScript, Vitest, Playwright, ESLint, typescript-eslint, Prettier and their dependencies are used to build and test the project and are not shipped. Their licences are in their packages under `node_modules`.
