import { log10, pow } from '../math/detmath';
import { filter, kWeighting } from './biquad';

/**
 * Programme loudness by ITU-R BS.1770-4 (the measure behind EBU R 128 and
 * every streaming service's "normalise volume" setting), for one channel.
 *
 * 1. K-weight the signal (a high shelf and a high-pass, see {@link kWeighting}).
 * 2. Mean square over 400 ms blocks that overlap by 75 %.
 * 3. Drop blocks below −70 LUFS (absolute gate), then blocks more than 10 LU
 *    below the mean of the rest (relative gate).
 * 4. Integrated loudness = −0.691 + 10·log10(mean of the surviving blocks).
 */

export const ABSOLUTE_GATE = -70;
export const RELATIVE_GATE = -10;
const BLOCK_SECONDS = 0.4;
const STEP_SECONDS = 0.1;

/** Loudness in LUFS of a mean-square value. */
export function lufsOf(meanSquare: number): number {
  return meanSquare > 0 ? -0.691 + 10 * log10(meanSquare) : -Infinity;
}

export interface LoudnessResult {
  /** Gated integrated loudness, LUFS. −Infinity for digital silence. */
  readonly integrated: number;
  /** Momentary (400 ms) loudness of each block, LUFS, one per 100 ms step. */
  readonly momentary: Float64Array;
  /** Start time of each block, seconds. */
  readonly blockStarts: Float64Array;
}

export function measureLoudness(signal: Float64Array, sampleRate: number): LoudnessResult {
  const [shelf, highPass] = kWeighting(sampleRate);
  const weighted = filter(filter(signal, shelf), highPass);

  const blockLength = Math.round(BLOCK_SECONDS * sampleRate);
  const step = Math.round(STEP_SECONDS * sampleRate);

  // Prefix sums of squares make every block O(1).
  const prefix = new Float64Array(weighted.length + 1);
  for (let i = 0; i < weighted.length; i++) prefix[i + 1] = prefix[i]! + weighted[i]! * weighted[i]!;

  if (weighted.length < blockLength) {
    // Shorter than one block: measure the whole thing as a single block.
    const z = weighted.length > 0 ? prefix[weighted.length]! / weighted.length : 0;
    const l = lufsOf(z);
    return {
      integrated: l > ABSOLUTE_GATE ? l : -Infinity,
      momentary: Float64Array.of(l),
      blockStarts: Float64Array.of(0),
    };
  }

  const count = Math.floor((weighted.length - blockLength) / step) + 1;
  const z = new Float64Array(count);
  const momentary = new Float64Array(count);
  const blockStarts = new Float64Array(count);
  for (let j = 0; j < count; j++) {
    const start = j * step;
    z[j] = (prefix[start + blockLength]! - prefix[start]!) / blockLength;
    momentary[j] = lufsOf(z[j]!);
    blockStarts[j] = start / sampleRate;
  }

  // Absolute gate.
  let sum = 0;
  let n = 0;
  for (let j = 0; j < count; j++) {
    if (momentary[j]! > ABSOLUTE_GATE) {
      sum += z[j]!;
      n++;
    }
  }
  if (n === 0) return { integrated: -Infinity, momentary, blockStarts };

  // Relative gate.
  const relative = lufsOf(sum / n) + RELATIVE_GATE;
  sum = 0;
  n = 0;
  for (let j = 0; j < count; j++) {
    if (momentary[j]! > ABSOLUTE_GATE && momentary[j]! > relative) {
      sum += z[j]!;
      n++;
    }
  }
  return { integrated: n > 0 ? lufsOf(sum / n) : -Infinity, momentary, blockStarts };
}

/** Decibels to linear amplitude. */
export function dbToAmplitude(db: number): number {
  return pow(10, db / 20);
}
