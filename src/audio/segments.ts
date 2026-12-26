import { percentile } from './pitch';

/**
 * Speech / silence segmentation from frame energy, with an adaptive
 * threshold, hysteresis and minimum durations. This is what finds the pauses
 * that become oceans.
 */

export interface Span {
  /** Seconds. */
  readonly start: number;
  /** Seconds (exclusive). */
  readonly end: number;
}

export interface SegmentationConfig {
  /** Seconds per frame step. */
  readonly hop: number;
  /** A silence must last this long to count as a pause (speech research uses 200–250 ms). */
  readonly minPause: number;
  /** Bursts of sound shorter than this are treated as clicks, not speech. */
  readonly minSpeech: number;
  /** dB between switching on and switching off. */
  readonly hysteresis: number;
}

export const DEFAULT_SEGMENTATION: SegmentationConfig = {
  hop: 0.01,
  minPause: 0.2,
  minSpeech: 0.05,
  hysteresis: 3,
};

export interface Segmentation {
  /** Per-frame speech flag after all clean-up. */
  readonly speech: Uint8Array;
  /** The dB level that separates speech from background. */
  readonly threshold: number;
  /** 10th percentile of frame levels: the background. */
  readonly floor: number;
  /** 95th percentile of frame levels: loud speech. */
  readonly peak: number;
  /** Runs of speech (breath groups), in time order. */
  readonly phrases: readonly Span[];
  /** Silences between phrases, at least `minPause` long. Leading/trailing silence is not a pause. */
  readonly pauses: readonly Span[];
}

/**
 * The speech threshold sits 35 % of the way from the background level to the
 * loud-speech level, but never more than 35 dB or less than 12 dB below loud
 * speech. That handles studio silence (−90 dB), a noisy room, and a clip
 * with no silence at all.
 */
export function speechThreshold(floor: number, peak: number): number {
  const t = floor + 0.35 * (peak - floor);
  return Math.min(peak - 12, Math.max(peak - 35, t));
}

export function segment(levels: Float64Array, config: SegmentationConfig = DEFAULT_SEGMENTATION): Segmentation {
  const n = levels.length;
  const finite = Array.from(levels).filter((v) => Number.isFinite(v));
  const floor = finite.length ? percentile(finite, 10) : -Infinity;
  const peak = finite.length ? percentile(finite, 95) : -Infinity;
  // Below −100 dB nothing is speech, however quiet the rest is (digital silence).
  const threshold = Math.max(-100, speechThreshold(floor, peak));
  const speech = new Uint8Array(n);

  // Hysteresis: switch on above the threshold, off only once clearly below it.
  let on = false;
  for (let i = 0; i < n; i++) {
    const v = levels[i]!;
    if (!on && v > threshold) on = true;
    else if (on && v < threshold - config.hysteresis) on = false;
    speech[i] = on ? 1 : 0;
  }

  const minSpeechFrames = Math.round(config.minSpeech / config.hop);
  const minPauseFrames = Math.round(config.minPause / config.hop);
  fillRuns(speech, 1, minSpeechFrames, 0, false); // clicks → silence
  fillRuns(speech, 0, minPauseFrames, 1, true); // short gaps inside speech → speech

  const phrases: Span[] = [];
  const pauses: Span[] = [];
  let i = 0;
  while (i < n) {
    const value = speech[i]!;
    let j = i;
    while (j < n && speech[j] === value) j++;
    const span = { start: i * config.hop, end: j * config.hop };
    if (value === 1) phrases.push(span);
    else if (i > 0 && j < n) pauses.push(span); // internal silences only
    i = j;
  }
  return { speech, threshold, floor, peak, phrases, pauses };
}

/**
 * Replace runs of `value` shorter than `minFrames` with `replacement`. With
 * `internalOnly`, runs touching either end of the array are left alone (so a
 * short silence before the first word is not turned into speech).
 */
function fillRuns(
  flags: Uint8Array,
  value: number,
  minFrames: number,
  replacement: number,
  internalOnly: boolean,
): void {
  const n = flags.length;
  let i = 0;
  while (i < n) {
    if (flags[i] !== value) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && flags[j] === value) j++;
    const touchesEnd = i === 0 || j === n;
    if (j - i < minFrames && !(internalOnly && touchesEnd)) flags.fill(replacement, i, j);
    i = j;
  }
}

export function totalDuration(spans: readonly Span[]): number {
  let sum = 0;
  for (const s of spans) sum += s.end - s.start;
  return sum;
}
