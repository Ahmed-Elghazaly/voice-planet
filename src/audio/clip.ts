import { fingerprint } from '../math/random';

/**
 * A recording in its canonical form: mono, 16-bit, at its own sample rate.
 *
 * Every source (microphone, file, demo voice) is converted to this form
 * first, and everything after that, the analysis, the planet and the
 * fingerprint, is computed from it alone. Saving a clip as WAV writes exactly
 * these samples, so loading the saved file grows the very same planet.
 */
export interface Clip {
  readonly sampleRate: number;
  readonly samples: Int16Array;
}

export const MIN_SAMPLE_RATE = 8000;
export const MAX_SAMPLE_RATE = 192000;
/** Longest stretch analysed; longer input is cut here (a sentence, not a speech). */
export const MAX_SECONDS = 30;
/** Anything shorter has too little voice in it to describe. */
export const MIN_SECONDS = 0.4;

/** Convert one float sample (−1..1, clipped) to 16 bits, rounding half away from zero. */
export function toInt16(x: number): number {
  if (!(x === x)) return 0; // NaN
  const v = x >= 1 ? 32767 : x <= -1 ? -32767 : x * 32767;
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

/**
 * Mix any number of channels to mono (plain average, in double precision)
 * and quantise to 16 bits. Channels must be the same length.
 */
export function clipFromChannels(
  channels: readonly Float32Array[] | readonly Float64Array[],
  sampleRate: number,
): Clip {
  if (channels.length === 0) throw new RangeError('no audio channels');
  validateRate(sampleRate);
  const length = Math.min(channels[0]!.length, Math.round(MAX_SECONDS * sampleRate));
  const out = new Int16Array(length);
  const count = channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < count; c++) sum += channels[c]![i]!;
    out[i] = toInt16(sum / count);
  }
  return { sampleRate, samples: out };
}

export function clipFromInt16(samples: Int16Array, sampleRate: number): Clip {
  validateRate(sampleRate);
  const max = Math.round(MAX_SECONDS * sampleRate);
  return { sampleRate, samples: samples.length > max ? samples.slice(0, max) : samples };
}

function validateRate(sampleRate: number): void {
  if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) {
    throw new RangeError(`unsupported sample rate ${sampleRate} Hz`);
  }
}

export function clipDuration(clip: Clip): number {
  return clip.samples.length / clip.sampleRate;
}

/** Samples as doubles in −1..1 (dividing by 32767, the inverse of {@link toInt16}). */
export function clipToFloat(clip: Clip): Float64Array {
  const out = new Float64Array(clip.samples.length);
  for (let i = 0; i < out.length; i++) out[i] = clip.samples[i]! / 32767;
  return out;
}

/** The 64-bit fingerprint (16 hex digits) that seeds the planet. */
export function clipFingerprint(clip: Clip): string {
  return fingerprint(clip.samples, clip.sampleRate);
}

/** Peak absolute sample value, 0..1. */
export function clipPeak(clip: Clip): number {
  let peak = 0;
  for (let i = 0; i < clip.samples.length; i++) {
    const v = Math.abs(clip.samples[i]!);
    if (v > peak) peak = v;
  }
  return Math.min(1, peak / 32767);
}
