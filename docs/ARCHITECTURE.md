# Architecture

Worldsong is a static site: TypeScript, Vite, three.js and Web Audio, no framework and no server. The code splits into pure modules (no DOM, no WebGL, no audio devices), which hold all the logic and are unit-tested in Node, and thin browser glue around them.

```
src/
  math/        deterministic sin/cos/exp/log, hashing, seeded randomness        (pure)
  audio/       clip, WAV, resampler, FFT, filters, loudness, pitch, segmentation,
               syllables, analyzeClip()                                          (pure)
  demo/        text → prosody score → speech-like synthesis with ground truth   (pure)
  planet/      traits (voice → planet rules), icosphere, noise, colour, mesh     (pure)
  export/      JSON data download                                                (pure)
  app/
    pipeline.ts      clip → analysis → traits → mesh                              (pure)
    worker.ts        runs pipeline.ts in a Web Worker
    workerClient.ts  talks to the worker, falls back to the main thread
    Recorder.ts      microphone capture (AudioWorklet, ScriptProcessor fallback)
    capture-worklet.js   copies raw samples off the audio thread
    Player.ts        plays the clip and reports its position
    App.ts           wires inputs, worker, stage, timeline and passport together
  render/
    Stage.ts         three.js scene: planet, ocean, clouds, atmosphere, rings, moons, stars
    shaders.ts       GLSL for clouds, glow, rings, stars
  ui/                timeline canvas, wording, formatting, DOM helpers
```

## One recording, start to finish

1. **Input.** `Recorder` captures raw float samples (echo cancellation, noise suppression and automatic gain are switched off, so the analysis hears the voice as it is), or `decodeWav` reads a file, or `speak()` synthesises the demo voice. All three end in a canonical `Clip`: mono, 16-bit, at its own rate.
2. **Worker.** `WorldGrower` sends a copy of the clip to `worker.ts`, which runs `growWorld()`: `analyzeClip()` (about 0.2–0.5 s for a 10 s sentence), `voiceToTraits()`, and `generatePlanet()` at subdivision level 7 (163,842 vertices, 327,680 triangles, about 1 s). The typed arrays come back as transferables, without copying. If the worker can't start (some sandboxed frames refuse workers) the same function runs on the main thread.
3. **Stage.** `Stage.show()` uploads the mesh once. The growth animation costs no CPU: each vertex carries an `aBirth` attribute (the moment of the sentence when it grows), and a patched `MeshStandardMaterial` vertex shader blends position, normal and colour from the bare seed crust to the final terrain as the `uProgress` uniform passes it. A glowing front marks where the voice is now.
4. **Playback.** `App.replay()` plays the clip and maps the playhead to progress (0 at the first word, 1 at the last). The stage turns the planet so the growing front faces the camera, and the timeline's playhead moves with it. Rings and clouds fade in at the end; each moon appears when its phrase begins.
5. **Passport.** Every trait is listed with the measurement behind it, plus the recording's fingerprint and the planet's (a hash of every vertex position, colour and growth time).

## Why a worker, and why on the CPU

The planet's shape and colours are computed on the CPU in double precision with deterministic maths, so they are identical everywhere and can be exported. GPUs differ in precision, so only decoration (clouds, glow, ring bands, stars) is computed in shaders. The worker keeps the page responsive during the second or so that takes.

## Rendering details

- `ACESFilmicToneMapping`, sRGB output, a directional "sun" plus faint ambient and hemisphere light.
- The ocean is a separate transparent sphere at radius 1; the sea floor (radius down to 0.965) shows through it, darker with depth, so shallow seas look lighter. Ice sheets float just above the water.
- The atmosphere is the back faces of a sphere at radius 1.14, with a rim-brightening shader that is brighter on the day side, blended additively.
- Rings are a `RingGeometry` with banding from noise and the planet's shadow computed in the fragment shader.
- The camera stands back far enough that the planet fits the narrower side of the view, so phones and wide monitors both frame it.
- `prefers-reduced-motion` stops the auto-rotation, the spin and moon orbits, and shows the planet fully grown at once.

## Testing

- **Unit tests** (`tests/`, Vitest, Node): the maths against `Math.*`; WAV reading for every encoding; the resampler's pass band and alias rejection; FFT against a direct DFT; K-weighting against BS.1770-4's printed coefficients; loudness calibration and gating; YIN against tones with exact pitch; segmentation, syllables and the final rise; the full analysis against the demo voices' ground truth; the planet rules; the mesh (ocean coverage, ranges, normals, determinism, golden fingerprints). `npm run coverage` enforces 90 % lines and functions and 80 % branches; the pure modules are at over 99 % of lines.
- **Browser tests** (`e2e/`, Playwright, Chromium with software WebGL): the start screen's planet code equals the one Node computes; a typed question grows rings; a WAV file grows the planet Node predicts and saves back byte-identical; PNG, GLB and JSON downloads are valid; recording from a fake microphone that plays a speech WAV; the message in a frame that forbids the microphone; the phone layout; keyboard shortcuts; silent and unreadable files; and, for every test, no requests to other sites and no console errors.
