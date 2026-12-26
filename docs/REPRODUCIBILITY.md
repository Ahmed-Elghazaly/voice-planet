# Same recording, same planet

Worldsong promises that a recording always grows the same planet: not a similar one, the same bytes. That takes more care than it sounds.

## What could make it differ

1. **The sample rate.** Browsers decode audio files to the audio device's rate, which varies (44.1 kHz, 48 kHz…). Worldsong reads WAV files itself, keeps the recording at its own rate, and does its own resampling to 16 kHz.
2. **Floating-point maths functions.** ECMAScript leaves `Math.sin`, `Math.cos`, `Math.exp`, `Math.log`, `Math.pow` and the `**` operator "implementation-approximated": two engines (or two versions of one) may disagree in the last bit, and a last-bit difference in a noise function's input can move a coastline vertex. Worldsong computes every number that feeds the analysis or the geometry in [`src/math/detmath.ts`](../src/math/detmath.ts), from `+ − × ÷`, `Math.floor`, `Math.round`, `Math.sqrt` and bit manipulation only. IEEE 754 defines those exactly (and JavaScript never fuses a multiply–add), so every conforming engine gives the same bits. The polynomials are FDLIBM's, accurate to within an ulp; the tests compare them with `Math.*` over wide ranges.
3. **Sorting and ties.** The sea-level quantile sorts by value, then by vertex index, so ties break the same way everywhere. `Float64Array.prototype.sort` is numeric and total.
4. **Randomness.** There is none: all "randomness" is sfc32 and MurmurHash3-style integer hashing (`Math.imul`, shifts, xor), seeded from the recording's fingerprint.
5. **The GPU.** Graphics cards differ in precision, so nothing that defines the planet is computed on the GPU; the shaders only decorate (clouds, glow, ring bands).

`Math.sqrt` is the one function used directly; ECMAScript also calls it implementation-approximated, but every engine uses the hardware's correctly rounded IEEE square root.

## How it is checked

- `tests/planet/planet.test.ts` pins the recording fingerprint and the planet code of a demo sentence. Any change to the maths changes them, and the test fails; that is deliberate, because it would change every saved recording's planet.
- `e2e/app.spec.ts` grows planets in Chromium (in a Web Worker) and checks that their codes equal the ones Node computes for the same input, for the start screen and for an uploaded WAV, and that saving the recording writes back the identical file.

## What is not guaranteed

- **Compressed files** (MP3, AAC, Ogg…) are decoded by the browser, and decoders may differ slightly between browsers. On one browser, the same file still gives the same planet. To share a planet exactly, save the recording: Worldsong saves it as a 16-bit WAV, which reads back identically anywhere.
- **Re-recording** the same sentence never gives the same samples, so it gives a new planet. Its mountains, seas, colours, moons and rings will be similar if you say it the same way; its coastlines and name will differ.
- **Different engines** were not all tried: the bit-for-bit match was confirmed between Node and Chromium (both V8). Firefox (SpiderMonkey) and Safari (JavaScriptCore) should match by the argument above, but have not been run here.
