/**
 * Syllable nuclei: peaks of loudness inside voiced speech, after de Jong and
 * Wempe, "Praat script to detect syllable nuclei and measure speech rate
 * automatically", Behavior Research Methods 41(2), 2009.
 *
 * Each syllable has a vowel at its core, and the vowel is the loudest,
 * voiced part of it. So a syllable is counted at every local maximum of the
 * (lightly smoothed) loudness contour that
 * - stands out from the dips on both sides by at least `minProminence` dB,
 * - is above the speech threshold plus `minAboveThreshold` dB, and
 * - falls on a voiced frame (consonant bursts are loud but not voiced).
 */

export interface SyllableConfig {
  readonly minProminence: number;
  readonly minAboveThreshold: number;
  /** Moving-average length for smoothing, frames. */
  readonly smoothing: number;
}

export const DEFAULT_SYLLABLES: SyllableConfig = { minProminence: 2, minAboveThreshold: 3, smoothing: 5 };

export function smoothLevels(levels: Float64Array, length: number): Float64Array {
  const out = new Float64Array(levels.length);
  const half = length >> 1;
  for (let i = 0; i < levels.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - half; j <= i + half; j++) {
      if (j >= 0 && j < levels.length && Number.isFinite(levels[j]!)) {
        sum += levels[j]!;
        count++;
      }
    }
    out[i] = count ? sum / count : -Infinity;
  }
  return out;
}

/**
 * Indices of syllable nuclei.
 * @param levels  frame levels in dB
 * @param voiced  per-frame pitch (0 = unvoiced)
 * @param speech  per-frame speech flag
 */
export function findSyllableNuclei(
  levels: Float64Array,
  voiced: Float64Array,
  speech: Uint8Array,
  threshold: number,
  config: SyllableConfig = DEFAULT_SYLLABLES,
): number[] {
  const s = smoothLevels(levels, config.smoothing);
  const n = s.length;
  const peaks: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (!speech[i]) continue;
    const v = s[i]!;
    // A plateau counts once, at its first frame.
    if (!(v > s[i - 1]! && v >= s[i + 1]!)) continue;
    if (v < threshold + config.minAboveThreshold) continue;
    if (!isVoicedNear(voiced, i, 2)) continue;
    if (prominence(s, i) < config.minProminence) continue;
    peaks.push(i);
  }
  return peaks;
}

function isVoicedNear(voiced: Float64Array, i: number, radius: number): boolean {
  for (let j = Math.max(0, i - radius); j <= Math.min(voiced.length - 1, i + radius); j++) {
    if (voiced[j]! > 0) return true;
  }
  return false;
}

/**
 * Topographic prominence: how far the peak must descend before reaching
 * higher ground (or the end of the contour) on each side; the smaller of
 * the two descents.
 */
export function prominence(s: Float64Array, i: number): number {
  const v = s[i]!;
  let leftMin = v;
  for (let j = i - 1; j >= 0; j--) {
    if (s[j]! > v) break;
    if (s[j]! < leftMin) leftMin = s[j]!;
  }
  let rightMin = v;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j]! > v) break;
    if (s[j]! < rightMin) rightMin = s[j]!;
  }
  return v - Math.max(leftMin, rightMin);
}
