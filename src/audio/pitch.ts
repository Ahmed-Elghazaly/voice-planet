import { log2 } from '../math/detmath';

/**
 * Fundamental frequency (pitch) of speech with the YIN algorithm.
 *
 * Reference: A. de Cheveigné and H. Kawahara, "YIN, a fundamental frequency
 * estimator for speech and music", J. Acoust. Soc. Am. 111(4), 2002.
 *
 * YIN looks for the lag at which the waveform best repeats itself. Unlike
 * picking the loudest spectral peak it follows the perceived pitch, not a
 * loud harmonic, and its dip depth doubles as a measure of how periodic
 * (voiced) the sound is. The steps below are numbered as in the paper.
 */

export interface YinConfig {
  readonly sampleRate: number;
  /** Lowest pitch searched, Hz. 55 Hz covers deep bass voices. */
  readonly minHz: number;
  /** Highest pitch searched, Hz. 900 Hz covers children and singing. */
  readonly maxHz: number;
  /** Integration window, samples. */
  readonly window: number;
  /** Step 4's absolute threshold on the normalised difference. */
  readonly threshold: number;
  /**
   * When no dip reaches `threshold`, the paper takes the global minimum
   * instead; we accept it as voiced only if it is below this. Fast pitch
   * glides (a question's rise) need this: the period changes within the
   * window, so even clean voice does not dip below 0.15.
   */
  readonly voicingThreshold: number;
}

export const DEFAULT_YIN: Omit<YinConfig, 'sampleRate'> = {
  minHz: 55,
  maxHz: 900,
  window: 400, // 25 ms at 16 kHz, as in the paper
  threshold: 0.15,
  voicingThreshold: 0.35,
};

export interface YinResult {
  /** Fundamental frequency, Hz, or 0 when no periodicity was found. */
  readonly hz: number;
  /** Normalised difference at the chosen lag, 0 (perfectly periodic) … 1. */
  readonly aperiodicity: number;
}

const UNVOICED: YinResult = { hz: 0, aperiodicity: 1 };

/**
 * Reusable YIN estimator. Buffers are allocated once, so it can run over
 * thousands of frames without producing garbage.
 */
export class Yin {
  readonly config: YinConfig;
  readonly tauMin: number;
  readonly tauMax: number;
  private readonly diff: Float64Array;
  private readonly cmnd: Float64Array;

  constructor(config: YinConfig) {
    if (config.minHz >= config.maxHz) throw new RangeError('minHz must be below maxHz');
    this.config = config;
    this.tauMin = Math.max(2, Math.floor(config.sampleRate / config.maxHz));
    this.tauMax = Math.ceil(config.sampleRate / config.minHz);
    this.diff = new Float64Array(this.tauMax + 2);
    this.cmnd = new Float64Array(this.tauMax + 2);
  }

  /** Samples needed from a frame's start: the window plus the longest lag. */
  get span(): number {
    return this.config.window + this.tauMax + 1;
  }

  /**
   * Estimate the pitch of `signal[start … start + span)`. Out-of-range
   * samples count as zero.
   */
  estimate(signal: Float64Array, start: number): YinResult {
    const { window, threshold, sampleRate } = this.config;

    const tauMax = this.tauMax + 1;
    const d = this.diff;
    const at = (i: number): number => {
      const j = start + i;
      return j >= 0 && j < signal.length ? signal[j]! : 0;
    };

    // Step 2: difference function d(τ) = Σ (x_j − x_{j+τ})².
    d[0] = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < window; j++) {
        const delta = at(j) - at(j + tau);
        sum += delta * delta;
      }
      d[tau] = sum;
    }

    // Step 3: cumulative mean normalised difference d'(τ).
    const c = this.cmnd;
    c[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      running += d[tau]!;
      c[tau] = running > 0 ? (d[tau]! * tau) / running : 1;
    }

    // Step 4: the first lag below the threshold, then down to its local
    // minimum. Taking the first dip, not the deepest, avoids octave-low errors.
    let tau = -1;
    for (let t = this.tauMin; t < tauMax; t++) {
      if (c[t]! < threshold) {
        while (t + 1 < tauMax && c[t + 1]! < c[t]!) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      let best = this.tauMin;
      for (let t = this.tauMin + 1; t < tauMax; t++) if (c[t]! < c[best]!) best = t;
      if (c[best]! >= this.config.voicingThreshold || best === this.tauMin || best >= tauMax - 1) return UNVOICED;
      tau = best;
    }

    // Not in the paper: when the first formant sits on the second harmonic,
    // the wave nearly repeats after half a period and step 4 picks that
    // (an octave too high). A truly periodic signal repeats just as well at
    // twice the lag; if twice the lag is far *better*, it is the real period.
    const doubled = deepestNear(c, 2 * tau, 3, this.tauMin, tauMax - 1);
    if (c[tau]! > 0.03 && doubled > 0 && c[doubled]! < 0.2 * c[tau]! && c[doubled]! < 0.05) tau = doubled;

    // Step 5: parabolic interpolation of the raw difference function, which
    // the paper recommends over d' because d' is biased towards short lags.
    const refined = parabolicVertex(d[tau - 1]!, d[tau]!, d[tau + 1]!, tau);
    const hz = sampleRate / refined;
    if (hz < this.config.minHz || hz > this.config.maxHz) return UNVOICED;
    return { hz, aperiodicity: Math.min(1, Math.max(0, c[tau]!)) };
  }
}

/** Index of the smallest value within ±radius of `centre` (−1 if out of range). */
function deepestNear(values: Float64Array, centre: number, radius: number, lo: number, hi: number): number {
  let best = -1;
  for (let i = Math.max(lo, centre - radius); i <= Math.min(hi, centre + radius); i++) {
    if (best < 0 || values[i]! < values[best]!) best = i;
  }
  return best;
}

/** Abscissa of the vertex of the parabola through (x−1, a), (x, b), (x+1, c). */
export function parabolicVertex(a: number, b: number, c: number, x: number): number {
  const denominator = a - 2 * b + c;
  if (denominator <= 0) return x;
  const offset = (0.5 * (a - c)) / denominator;
  return Math.abs(offset) <= 1 ? x + offset : x;
}

/**
 * Clean up a frame-by-frame pitch track (0 = unvoiced):
 *
 * 1. Drop voiced runs shorter than `minRun` frames (clicks, stray periodic noise).
 * 2. Fix octave jumps: a frame about twice or half the local median (within
 *    ±20 % of an octave) is moved by an octave, the classic YIN failure mode
 *    on creaky voice and strong first formants.
 * 3. Drop outliers: a frame more than 0.6 octave (about 7 semitones) from the
 *    median of the voiced frames around it, which happens at voice onsets and
 *    offsets. Real pitch does not jump that far within a tenth of a second;
 *    even a steep question rise stays well inside it.
 * 4. Drop runs that are now too short, then a 5-point median inside voiced
 *    runs, which removes brief outliers but leaves any rising or falling
 *    stretch exactly as it was.
 */
export function cleanPitchTrack(raw: Float64Array, minRun = 3): Float64Array {
  const n = raw.length;
  const track = raw.slice();
  dropShortRuns(track, minRun);

  const localMedian = (values: Float64Array, i: number, radius: number): number | null => {
    const neighbours: number[] = [];
    for (let j = Math.max(0, i - radius); j <= Math.min(n - 1, i + radius); j++) {
      if (j !== i && values[j]! > 0) neighbours.push(log2(values[j]!));
    }
    return neighbours.length >= 5 ? median(neighbours) : null;
  };

  const fixed = track.slice();
  for (let i = 0; i < n; i++) {
    const f = track[i]!;
    if (f <= 0) continue;
    const reference = localMedian(track, i, 15);
    if (reference === null) continue;
    const octaves = log2(f) - reference;
    if (Math.abs(octaves - 1) < 0.2) fixed[i] = f / 2;
    else if (Math.abs(octaves + 1) < 0.2) fixed[i] = f * 2;
  }

  const kept = fixed.slice();
  for (let i = 0; i < n; i++) {
    if (fixed[i]! <= 0) continue;
    const reference = localMedian(fixed, i, 10);
    if (reference !== null && Math.abs(log2(fixed[i]!) - reference) > 0.6) kept[i] = 0;
  }
  dropShortRuns(kept, minRun);

  const out = kept.slice();
  forEachRun(kept, (start, end) => {
    for (let i = start + 1; i < end - 1; i++) {
      out[i] =
        i >= start + 2 && i <= end - 3
          ? median5(kept[i - 2]!, kept[i - 1]!, kept[i]!, kept[i + 1]!, kept[i + 2]!)
          : median3(kept[i - 1]!, kept[i]!, kept[i + 1]!);
    }
  });
  return out;
}

function dropShortRuns(track: Float64Array, minRun: number): void {
  forEachRun(track, (start, end) => {
    if (end - start < minRun) track.fill(0, start, end);
  });
}

export function median5(a: number, b: number, c: number, d: number, e: number): number {
  const v = [a, b, c, d, e].sort((x, y) => x - y);
  return v[2]!;
}

/** Call `fn(start, end)` for every run of non-zero values (end exclusive). */
export function forEachRun(values: ArrayLike<number>, fn: (start: number, end: number) => void): void {
  let start = -1;
  for (let i = 0; i <= values.length; i++) {
    const voiced = i < values.length && values[i]! > 0;
    if (voiced && start < 0) start = i;
    else if (!voiced && start >= 0) {
      fn(start, i);
      start = -1;
    }
  }
}

export function median3(a: number, b: number, c: number): number {
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** Median of a list (does not modify it). Mean of the middle two for even lengths. */
export function median(values: readonly number[] | Float64Array): number {
  if (values.length === 0) return NaN;
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Linear-interpolated percentile, p in 0..100 (does not modify the input). */
export function percentile(values: readonly number[] | Float64Array, p: number): number {
  if (values.length === 0) return NaN;
  const sorted = Float64Array.from(values).sort();
  const pos = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
