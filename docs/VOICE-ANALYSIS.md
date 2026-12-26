# Voice analysis

Everything Worldsong knows about a voice comes from `analyzeClip()` in [`src/audio/analyze.ts`](../src/audio/analyze.ts). It reads the whole recording at once (not live), so every measurement can look ahead and behind, and the result depends on nothing but the samples.

```
recording (any rate, any channels)
   │  mix to mono, quantise to 16 bits          src/audio/clip.ts, wav.ts
   ▼
canonical clip ──────────────► fingerprint (MurmurHash3 ×2, 64 bits)
   │  Kaiser-windowed sinc resampler             src/audio/resample.ts
   ▼
16 kHz signal
   ├─ 70 Hz high-pass → frame levels (20 ms windows, every 10 ms)
   │      └─ speech / silence segmentation → phrases, pauses     segments.ts
   ├─ YIN pitch on speech frames → clean-up                      pitch.ts
   ├─ syllable nuclei from levels + pitch                         syllables.ts
   └─ spectral centroid and flatness (512-point FFT, Hann)        fft.ts
recording at its own rate
   └─ ITU-R BS.1770-4 integrated loudness                         loudness.ts, biquad.ts
```

## The canonical clip

Microphone input arrives as 32-bit floats at the device's rate (usually 44.1 or 48 kHz); files arrive in all sorts of formats. Everything is first mixed to mono (a plain average) and rounded to 16-bit integers. From then on, that clip is the only input. Saving the recording writes exactly these samples as a 16-bit WAV, so opening the saved file reproduces the clip, its fingerprint and its planet exactly.

WAV files are parsed by Worldsong itself (8/16/24/32-bit integer, 32/64-bit float, `WAVE_FORMAT_EXTENSIBLE`, any channel count) because the browser's decoder resamples to the audio device's rate, which differs between machines. Other formats (MP3, AAC, Ogg, FLAC, WebM) go through the browser's decoder; they still give the same planet every time on one machine, but two browsers may decode a compressed file slightly differently.

## Resampling to 16 kHz

All analysis runs at 16 kHz, so a voice gives the same numbers from a 44.1 kHz laptop and a 48 kHz phone. The resampler is a windowed sinc (Kaiser window, β = 8, 48 zero crossings each side) with its cut-off at 90 % of the lower Nyquist frequency, read from a table at 1/512-zero-crossing resolution with linear interpolation.

Measured by the tests (48 kHz → 16 kHz): flat within ±0.001 dB up to 6.5 kHz, −6 dB at 7.2 kHz, and more than 90 dB of rejection for anything that could alias back into the band.

## Levels, speech and pauses

The signal is high-passed at 70 Hz (a pre-warped Butterworth biquad) so a fan, a desk thump or DC offset doesn't read as speech. A level in dB re full scale (a full-scale sine reads 0 dB) is taken every 10 ms over a 20 ms window.

Then [`segment()`](../src/audio/segments.ts) decides what is speech:

- **Adaptive threshold.** The background is the 10th percentile of all frame levels, loud speech is the 95th. The threshold sits 35 % of the way from one to the other, but never more than 35 dB or less than 12 dB below loud speech, and never below −100 dB. That one rule handles studio silence, a noisy room, and a clip with no silence at all.
- **Hysteresis.** Speech starts above the threshold and only ends 3 dB below it, so a level wobbling around the threshold doesn't chatter.
- **Minimum durations.** A burst shorter than 50 ms is a click, not speech. A silence shorter than 200 ms is part of speech (the closure of a "t", a breath between words); 200 ms is the usual lower bound for a silent pause in speech research.
- **Only inner silences are pauses.** The silence before the first word and after the last is trimmed.

The pause ratio is the total pause time divided by the time from the first word to the last.

**Limitation:** a weak consonant at the edge of a phrase (h, f, th, a released t) can be quieter than the threshold, so a detected pause can start up to about 0.1 s early or end up to 0.1 s late. Every energy-based detector has this property; the tests allow for it explicitly.

## Pitch: YIN

[`Yin`](../src/audio/pitch.ts) follows de Cheveigné and Kawahara (2002) step by step: the difference function over a 25 ms window, the cumulative mean normalised difference d′(τ), the first dip below 0.15, a slide down to its minimum, and parabolic interpolation of the raw difference function (the paper's advice, because d′ is biased towards short lags). The search covers 55–900 Hz, from deep bass voices to children and singing.

Three additions, each documented in the code:

1. **Global minimum fallback.** As in the paper, when no dip reaches 0.15 the global minimum is used, but only if it is below 0.35. Fast glides, such as the rise of a question, change the period within the window, so even a clean voice may not dip below 0.15.
2. **Octave check.** When the first formant sits on the second harmonic, the wave nearly repeats after half a period and step 4 picks that, an octave too high. If twice the lag is far better (d′ under a fifth, and under 0.05), it is the real period.
3. **Track clean-up.** Runs shorter than 30 ms are dropped; frames about twice or half the local median are moved by an octave; frames more than 0.6 octave from the median of their neighbours are dropped (that happens at voice onsets and offsets, never in real melody: even a steep question rise stays well inside it); then a 5-point median inside voiced runs, which leaves any monotonic rise or fall exactly as it was.

**Accuracy, as tested** ([`tests/audio/pitch.test.ts`](../tests/audio/pitch.test.ts), [`tests/audio/analyze.test.ts`](../tests/audio/analyze.test.ts)):

| Signal                                                             | Result                                                                                                                                                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Steady vowel-like tones, every semitone from 60 to 880 Hz          | No missed frames, no octave errors, within 2 cents everywhere and within 1 cent at the ten main test pitches                                                           |
| Pure sines, 70–800 Hz                                              | Within 0.5 cent                                                                                                                                                        |
| Vowel tones with white noise 20 dB below                           | Within 5 cents                                                                                                                                                         |
| The demo voices (18 sentences × voice combinations, gliding pitch) | Under 2 % of vowel frames missed; median error under 16 cents; no frame anywhere more than 150 cents off; the reported highest pitch within a semitone of the true one |

The demo-voice errors are mostly not errors: YIN reports the average period over its 35 ms window, while the ground truth is the instantaneous pitch at the frame's centre, and the voices glide constantly.

## Loudness: ITU-R BS.1770-4

[`measureLoudness()`](../src/audio/loudness.ts) runs at the recording's own rate. It K-weights the signal (a +4 dB high shelf around 1.7 kHz for the head's acoustic effect, and a 38 Hz high-pass), takes the mean square over 400 ms blocks every 100 ms, applies the −70 LUFS absolute gate and the −10 LU relative gate, and reports `−0.691 + 10·log10(mean)`.

The K-weighting filters are derived for any sample rate by the bilinear transform of the analogue prototype (parameters from Brecht De Man, AES 2018, as used by pyloudnorm). One refinement: the standard's high-pass numerator is `[1, −2, 1]`, whose pass-band gain grows at lower rates (+0.043 dB at 48 kHz, +0.13 dB at 16 kHz). Worldsong scales it to the 48 kHz gain, so the response, and so the −0.691 dB calibration, is the same at every rate.

**As tested:** the 48 kHz coefficients equal BS.1770-4's Tables 1 and 2 to 12 decimal places; the 16 kHz response matches the 48 kHz one within 0.06 dB from 20 Hz to 6 kHz; a 0 dBFS 997 Hz sine reads −3.01 LUFS (the standard's calibration point for one channel); level changes are exact; the relative gate reproduces EBU Tech 3341 test 3 (adapted to one channel); and loudness agrees within 0.05 LU between 24, 44.1 and 48 kHz versions of the same recording.

## Syllables and speaking rate

[`findSyllableNuclei()`](../src/audio/syllables.ts) adapts de Jong and Wempe (2009): a syllable is counted at each peak of the (50 ms smoothed) level contour that stands at least 2 dB above the dips on both sides (topographic prominence), is at least 3 dB above the speech threshold, and is voiced. The articulation rate is syllables per second of speaking time (pauses excluded).

Automatic syllable counting is approximate: the tests accept ±20 % on the demo voices, which is about what such counters achieve on real speech.

## Timbre

- **Brightness**: the median spectral centroid (80 Hz–6.5 kHz) of clearly-speech frames, from a 512-point Hann-windowed FFT.
- **Flatness**: the median spectral flatness (geometric over arithmetic mean of power, 100 Hz–6 kHz): 0 for a pure tone, 1 for white noise. Reported in the data download.
- **Clarity**: a harmonics-to-noise ratio from YIN's aperiodicity at the chosen lag, `10·log10((1 − d′)/d′)`, median over voiced frames. A clear voice reads 15–20 dB; a breathy one under 12.

## The ending: question or statement

[`finalRise()`](../src/audio/analyze.ts) takes the last phrase's voiced frames, smooths them with a 5-frame median, and subtracts the lowest point of the 650 ms before the end from the median of the last 50 ms. A statement usually ends on a fall (negative); a yes/no question typically ends 4–8 semitones up. Worldsong calls 3 semitones or more a rising ending.

## When there is no voice

The analysis refuses, with a reason, a recording that is silent (loud speech below −60 dB), has too little speech (under 0.25 s of phrases) or no voicing (fewer than 10 voiced frames). It warns, but carries on, when the recording clips, is quiet, is noisy (under 15 dB between background and speech), or was cut at the 30 s limit.
