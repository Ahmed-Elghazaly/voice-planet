# Worldsong

**[Open the live site](https://ahmed-elghazaly.github.io/voice-planet/)**

**Say a sentence and watch it grow into a planet: mountains from your pitch, seas from your pauses, colours from the character of your voice.**

![A ringed planet grown from a question, with its passport and the voice timeline](docs/images/hero.jpg)

Worldsong listens to a recording the way a speech scientist would. It tracks your pitch every 10 ms, measures loudness to the broadcast standard, finds every pause, counts syllables, and reads the brightness and breathiness of your voice. Then it builds a world from those numbers by fixed rules: a mountain range winds round the planet along the path of your sentence, rising and falling with your melody; every pause digs a sea; your typical pitch colours the land; a question ending in a rise gives the planet rings. As the recording plays back, the planet grows in time with it.

Nothing is random. **The same recording always grows the very same planet, down to the last byte of the 3D model**, in any browser, and the passport shows the fingerprint that proves it.

It all runs in the browser. Nothing you record is uploaded or stored.

|                                                            |                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| ![Growing in time with the voice](docs/images/growing.jpg) | ![A breathier voice: green land, more cloud](docs/images/mist.jpg) |

---

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [How it works, in one minute](#how-it-works-in-one-minute)
- [How a voice becomes a planet](#how-a-voice-becomes-a-planet)
- [Accuracy](#accuracy)
- [Same recording, same planet](#same-recording-same-planet)
- [Architecture](#architecture)
- [Tech stack and why](#tech-stack-and-why)
- [Project layout](#project-layout)
- [Scripts](#scripts)
- [Testing](#testing)
- [Browser support and graceful failure](#browser-support-and-graceful-failure)
- [Accessibility](#accessibility)
- [Performance](#performance)
- [Privacy](#privacy)
- [Design decisions](#design-decisions)
- [Limitations and ideas](#limitations-and-ideas)
- [Licence](#licence)

Deep dives live in [`docs/`](docs):
[Voice analysis](docs/VOICE-ANALYSIS.md) ·
[Mapping](docs/MAPPING.md) ·
[Reproducibility](docs/REPRODUCIBILITY.md) ·
[Architecture](docs/ARCHITECTURE.md)

---

## Features

- **Three ways in:** record your voice (up to 20 s), open any audio file (or drag it onto the planet), or type a sentence for one of three demo voices to say.
- **Real voice analysis:** YIN pitch tracking, ITU-R BS.1770-4 loudness, adaptive pause detection, syllable nuclei, spectral centroid and flatness, harmonics-to-noise ratio, and the rise or fall at the end of the sentence. Each is tested against signals whose true values are known.
- **A planet you can read:** the passport lists every trait with the measurement behind it ("You paused 2 times for 0.9 s, 18 % of the time. Each pause dug a sea.").
- **It grows while you listen:** the terrain rises from a bare seed crust along the path of the sentence, in step with the playback, with the planet turning to keep the growing edge in view. Moons appear as each new phrase begins; rings arrive with a rising ending.
- **A timeline of your voice:** pitch, loudness, pauses (drawn as the seas they became) and syllables, with a playhead and a hover readout in hertz and note names.
- **Byte-for-byte reproducible**, with a recording fingerprint and a planet fingerprint.
- **Save** a PNG picture, a **GLB 3D model** (vertex-coloured terrain plus ocean, ready for Blender or a 3D viewer), the **recording as WAV** (open it again to regrow the same planet), and the **full analysis as JSON**.
- **Explains itself when something can't work:** microphone refused, missing, busy, blocked by an embedding frame or an insecure page, silence, noise, a clipped recording, an unreadable file, no WebGL.
- Keyboard shortcuts, screen-reader labels, reduced-motion support, and a layout that works from phones to wide monitors.

## Quick start

Requirements: Node.js 20.19 or newer (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev
```

Open the address Vite prints (usually <http://localhost:5173>). Browsers only allow the microphone on `https://` pages or `localhost`, so the dev server works as it is.

To build and preview the production site:

```bash
npm run build
npm run preview
```

To put it online with the microphone working on phones, push to GitHub and enable Pages: `.github/workflows/pages.yml` builds and deploys it over https.

## How it works, in one minute

```
microphone / file / demo voice
        │
        ▼
 canonical clip: mono, 16-bit, its own rate ──► fingerprint (64-bit)
        │
        ▼   (Web Worker)
 analyzeClip ── resample to 16 kHz ── levels ─► phrases, pauses
        │                         ├─ YIN ─────► pitch track
        │                         ├─ FFT ─────► brightness, flatness
        │                         └─ peaks ───► syllables
        │       BS.1770 at the source rate ──► loudness
        ▼
 voiceToTraits ── fixed rules ──► ocean share, ridge knots, basins, hues, ice, clouds, moons, rings…
        │
        ▼
 generatePlanet ── icosphere (163,842 vertices), noise, ridges, basins,
        │          sea level by area quantile, biomes in OKLab, growth times
        ▼
 Stage (three.js) ── GPU-animated growth, ocean, clouds, atmosphere, rings, moons
```

## How a voice becomes a planet

| Your voice               | How it's measured                  | Becomes                                                                               |
| ------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------- |
| Pitch, moment by moment  | YIN, every 10 ms                   | A mountain range along the sentence's path; its crest **is** your pitch contour       |
| How much the pitch moves | Standard deviation, semitones      | Overall height of the mountains                                                       |
| Pauses (≥ 0.2 s)         | Adaptive threshold with hysteresis | One sea per pause, sized by its length; ocean share = 10 % + 2 × time paused, exactly |
| Typical pitch            | Median of voiced frames            | Land colour: warm for low voices, cool for high                                       |
| Brightness               | Spectral centroid                  | Ice caps, snow line, colour of the seas                                               |
| Breathiness              | Harmonics-to-noise ratio           | Cloud cover                                                                           |
| Loudness                 | ITU-R BS.1770-4 (LUFS)             | Thickness of the atmosphere; lush or arid land                                        |
| Speaking rate            | Syllable nuclei per second         | Fineness of the terrain                                                               |
| Loudness changes         | Spread of 400 ms loudness          | Roughness                                                                             |
| Phrases                  | Speech between pauses              | A moon for each phrase after the first                                                |
| A rising ending          | Final rise ≥ 3 semitones           | Rings                                                                                 |

The recording's fingerprint only seeds what has nothing to do with the voice: coastline noise, the planet's name, its tilt. Exact formulas are in [docs/MAPPING.md](docs/MAPPING.md).

## Accuracy

Measured by the unit tests, on signals whose true values are known:

- **Pitch:** steady voice-like tones are measured within **1 cent** (a hundredth of a semitone) at ten pitches from 60 to 880 Hz, and within 2 cents at every semitone in between, with no octave errors; pure sines within 0.5 cent; within 5 cents with noise 20 dB below the voice. On the gliding, jittering demo voices, under 2 % of vowel frames are missed, the median error is under 16 cents, and no frame anywhere is off by more than 150 cents.
- **Loudness:** the K-weighting filters reproduce the coefficients printed in ITU-R BS.1770-4 to 12 decimal places; a 0 dBFS 997 Hz sine reads −3.01 LUFS, the standard's calibration point; gating reproduces EBU Tech 3341 test 3 (adapted to one channel); results agree within 0.05 LU at 24, 44.1 and 48 kHz.
- **Pauses:** every pause written into the demo sentences is found, and nothing else; boundaries land within 0.03 s, or up to 0.12 s when a phrase starts or ends on a faint consonant such as h or f.
- **Oceans:** the water covers the intended share of the planet to within one vertex's area.
- **Resampling:** flat within ±0.001 dB to 6.5 kHz; anything that could alias is suppressed by more than 90 dB.

The methods, their additions and their limits are in [docs/VOICE-ANALYSIS.md](docs/VOICE-ANALYSIS.md).

## Same recording, same planet

Browsers may disagree in the last bit of `Math.sin` or `Math.exp`, and decode audio files to different sample rates. Worldsong avoids both: it reads WAV files itself, and computes everything that shapes the planet with its own [deterministic maths](src/math/detmath.ts) (FDLIBM's polynomials, from operations IEEE 754 defines exactly). The browser tests check that Chromium grows planets whose fingerprints equal those Node computes for the same input, and that a saved recording reads back byte-identical. Details, and what is not guaranteed, in [docs/REPRODUCIBILITY.md](docs/REPRODUCIBILITY.md).

## Architecture

Pure modules (no DOM, WebGL or audio devices) hold all the logic and are unit-tested in Node; the browser glue is thin. The analysis and planet generation run in a Web Worker (with a main-thread fallback for frames that refuse workers), so the page stays responsive. The growth animation is done on the GPU: each vertex carries the moment of the sentence at which it grows, and a patched `MeshStandardMaterial` blends it from the seed crust to its final height and colour. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack and why

| Choice                                                        | Why                                                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **TypeScript (strict)**                                       | `noUncheckedIndexedAccess` and friends catch the off-by-one and undefined-sample bugs DSP code is prone to   |
| **Vite**                                                      | Instant dev server, worker and worklet bundling, small production build                                      |
| **three.js**                                                  | Mature WebGL, physically based materials, orbit controls and a glTF exporter                                 |
| **Web Audio + AudioWorklet**                                  | Raw, uncompressed microphone samples, off the main thread                                                    |
| **No DSP library**                                            | Every algorithm is implemented here, so it can be deterministic, tested against its reference, and explained |
| **Vitest, Playwright**                                        | Fast unit tests in Node; real-browser tests with a fake microphone                                           |
| **ESLint (typescript-eslint strict, type-checked), Prettier** | One style, and many bugs caught before they run                                                              |

## Project layout

```
src/
  math/      deterministic maths, hashing, seeded randomness
  audio/     clip, WAV, resampler, FFT, filters, loudness, pitch, segmentation, syllables, analysis
  demo/      text → prosody → speech-like synthesis (with ground truth for tests)
  planet/    voice → traits, icosphere, noise, colour, mesh
  app/       pipeline, worker, recorder, player, App
  render/    three.js stage and shaders
  ui/        timeline, wording, formatting
  export/    JSON export
tests/       unit tests (Vitest)
e2e/         browser tests (Playwright)
docs/        deep dives and screenshots
```

## Scripts

| Command                  | What it does                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `npm run dev`            | Dev server with hot reload                                                                   |
| `npm run build`          | Type-check and build the site into `dist/`                                                   |
| `npm run build:artifact` | A relative-path, unminified build into `dist-artifact/` for hosting inside a sandboxed frame |
| `npm run preview`        | Serve the production build                                                                   |
| `npm run check`          | Types, lint, formatting and unit tests with coverage thresholds (what CI runs)               |
| `npm test`               | Unit tests only                                                                              |
| `npm run test:e2e`       | Build, serve and run the browser tests in Chromium                                           |
| `npm run format`         | Format everything with Prettier                                                              |

## Testing

- **127 unit tests** cover the maths against `Math.*`, WAV reading for every encoding, the resampler, FFT, filters, BS.1770 loudness, YIN, segmentation, syllables, the full analysis against demo voices with known pitch, pauses and syllables, every mapping rule, and the mesh (ocean coverage, ranges, normals, determinism, golden fingerprints). Line coverage of the pure modules is over 99 %.
- **9 browser tests** run the production build in Chromium with software WebGL: the start screen's planet code matches Node's; a typed question grows rings and moons; a WAV file grows the predicted planet and saves back identical; the PNG, GLB and JSON downloads are valid; recording from a fake microphone that plays a speech WAV; the explanation in a frame that forbids the microphone; the phone layout; keyboard shortcuts; silent and unreadable files. Every test also fails on any console error or any request to another site.

Set `CHROMIUM_PATH` to use an installed Chromium instead of Playwright's download.

## Browser support and graceful failure

Any current browser with WebGL and Web Audio: Chrome, Edge, Firefox, Safari, on desktop and mobile. Recording needs `https://` or `localhost` and microphone permission. When something is missing, the page says what and what to do instead:

- **Microphone refused, missing, busy, insecure page, or a frame that forbids it:** a specific message, pointing to the demo voices and file opening, which work everywhere.
- **No speech found, too short, silent:** a message saying which, instead of a meaningless planet.
- **Clipped, very quiet or noisy recording, or longer than 30 s:** the planet still grows, with a warning.
- **No WebGL:** the analysis, timeline and passport still work.
- **Workers refused:** the same code runs on the main thread.

## Accessibility

- Every control is a real button, input or label, reachable and usable by keyboard, with visible focus.
- Status changes ("Growing…", "grown", errors) are announced through live regions; errors use `role="alert"`.
- The 3D view and the timeline have text descriptions, and the passport puts every trait in words.
- `prefers-reduced-motion` stops spinning and orbiting and shows the planet fully grown at once.
- Keys: <kbd>R</kbd> record or stop, <kbd>P</kbd> replay, <kbd>T</kbd> type a sentence, <kbd>S</kbd> save a picture, <kbd>?</kbd> help, <kbd>Esc</kbd> cancel recording.

## Performance

- Analysis of a 10 s sentence takes about 0.2–0.5 s; the 163,842-vertex planet about 1 s, both in a worker.
- The mesh is uploaded once; growth is animated entirely in the vertex shader, so playback costs no CPU per frame.
- The render loop pauses when the tab is hidden; the pixel ratio is capped at 2.

## Privacy

Recordings never leave the device: there is no server, no analytics, and the page's Content-Security-Policy (`connect-src 'self'`) forbids requests to anywhere else; the browser tests check that none happen. Nothing is stored between visits. Saving is only ever a download you ask for.

## Design decisions

- **Analyse the whole recording, not live.** Live analysis can't look ahead, so its pauses and ranges are guesses. Recording first, then growing in time with the playback, gives exact numbers and still feels live.
- **Relative pitch for mountains, absolute pitch for colour.** Mountains follow your melody within your own range, so a bass and a soprano both get mountains; their colours differ instead.
- **Maximum, not sum, of ridge bumps.** Summing overlapping bumps would make the crest depend on how densely the knots are packed; the maximum makes the crest line exactly the pitch contour.
- **Sea level by area, not by vertex count.** Geodesic vertices stand for slightly different areas; weighting them makes the ocean share exact.
- **A demo voice instead of bundled recordings.** Many hosts (including the sandboxed preview frame) block the microphone, and real recordings carry rights. The demo voice is a small source–filter synthesiser whose true pitch, pauses and syllables are known, which also makes it the test suite's ground truth. It sounds like babble on purpose: its melody, rhythm and pauses follow the text, and those are what the planet is made of.
- **Determinism as a feature.** A reproducible planet can be shared (save the WAV), compared and trusted; the fingerprints make that visible.

## Limitations and ideas

- Tested with synthetic speech and fake microphones, not yet with a wide range of real voices; the ranges that set colour and climate (brightness 350–1800 Hz, clarity 8–18 dB, loudness −38 to −14 LUFS) were chosen by hand and may need tuning against real recordings.
- Syllable counting is approximate (±20 % on the test voices), as all automatic counters are.
- Faint consonants at the edge of a phrase can make a pause look up to 0.1 s longer.
- Compressed audio files may decode slightly differently in different browsers; WAV is exact.
- Ideas: a gallery of planets from famous public-domain speeches; a side-by-side view of two voices; live pitch during recording; a printable globe (STL) export.

## Licence

MIT, see [LICENSE](LICENSE). Third-party work and published methods are credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
