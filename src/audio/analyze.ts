import { exp, log, log10, log2 } from '../math/detmath';
import { clipFingerprint, clipToFloat, type Clip } from './clip';
import { filter, highPass } from './biquad';
import { FFT, hann } from './fft';
import { measureLoudness } from './loudness';
import { cleanPitchTrack, DEFAULT_YIN, forEachRun, median, percentile, Yin } from './pitch';
import { ANALYSIS_RATE, resample } from './resample';
import { segment, totalDuration, type Span } from './segments';
import { findSyllableNuclei } from './syllables';

/** Seconds between analysis frames. */
export const HOP_SECONDS = 0.01;
const HOP = Math.round(HOP_SECONDS * ANALYSIS_RATE); // 160 samples
const LEVEL_WINDOW = 320; // 20 ms
const FFT_SIZE = 512; // 32 ms
/** Pitch reference for semitone values: 100 Hz = 0 st. */
export const REFERENCE_HZ = 100;

export interface FrameTrack {
  /** Level of each frame, dB relative to full scale (a full-scale sine reads 0). */
  readonly levels: Float64Array;
  /** Pitch of each frame in Hz, 0 when unvoiced. */
  readonly pitch: Float64Array;
  /** 1 where the frame is speech. */
  readonly speech: Uint8Array;
}

export interface PitchStats {
  /** Median pitch, Hz. */
  readonly medianHz: number;
  readonly p10Hz: number;
  readonly p90Hz: number;
  /** Spread (p5…p95) in semitones: how much the voice moves. */
  readonly rangeSemitones: number;
  /** Standard deviation in semitones. */
  readonly stdSemitones: number;
  /** Highest (p99) and lowest (p1) pitch, Hz. */
  readonly maxHz: number;
  readonly minHz: number;
}

export interface VoiceAnalysis {
  /** 16 hex digits from the canonical samples: the planet's seed. */
  readonly fingerprint: string;
  readonly duration: number;
  readonly sourceRate: number;
  readonly hop: number;
  readonly frames: FrameTrack;
  /** Level that separates speech from background, dB. */
  readonly levelThreshold: number;
  /** Level of loud speech (95th percentile), dB. */
  readonly levelPeak: number;
  /** First and last moment of speech, seconds. */
  readonly speechStart: number;
  readonly speechEnd: number;
  readonly phrases: readonly Span[];
  readonly pauses: readonly Span[];
  /** Share of the time between the first and last word that was silent, 0..1. */
  readonly pauseRatio: number;
  /** Seconds spent speaking (phrases only). */
  readonly phonationTime: number;
  /** Share of speech frames that were voiced (had a pitch). */
  readonly voicedRatio: number;
  readonly pitch: PitchStats | null;
  /** Integrated loudness, LUFS (ITU-R BS.1770-4). */
  readonly loudness: number;
  /** Spread of momentary loudness over speech (p90 − p10), LU. */
  readonly loudnessRange: number;
  /** Times of syllable nuclei, seconds. */
  readonly syllables: readonly number[];
  /** Syllables per second of speaking time (articulation rate). */
  readonly articulationRate: number;
  /** Median spectral centroid (80 Hz–6.5 kHz) of speech frames, Hz: brightness. */
  readonly brightnessHz: number;
  /** Median spectral flatness of speech frames, 0 (tonal) … 1 (noise-like). */
  readonly flatness: number;
  /** Median harmonics-to-noise ratio of voiced frames, dB: clarity vs breathiness. */
  readonly hnr: number;
  /** Pitch movement at the very end, semitones; a rise of 3 or more sounds like a question. */
  readonly finalRise: number;
  /** Detected problems with the recording. */
  readonly warnings: readonly AnalysisWarning[];
}

export type AnalysisWarning = 'clipped' | 'quiet' | 'noisy' | 'truncated';

export class NoVoiceError extends Error {
  override name = 'NoVoiceError';
  constructor(readonly reason: 'silent' | 'unvoiced' | 'short') {
    super(
      reason === 'silent'
        ? 'The recording is silent.'
        : reason === 'short'
          ? 'There is too little speech in the recording.'
          : 'No voice could be found in the recording.',
    );
  }
}

export interface AnalyzeOptions {
  /** Set when the source was cut at the length limit. */
  readonly truncated?: boolean;
}

/** Analyse a clip from start to finish. Pure and deterministic. */
export function analyzeClip(clip: Clip, options: AnalyzeOptions = {}): VoiceAnalysis {
  const raw = clipToFloat(clip);
  const signal = resample(raw, clip.sampleRate, ANALYSIS_RATE);
  const duration = clip.samples.length / clip.sampleRate;
  const warnings: AnalysisWarning[] = [];
  if (options.truncated) warnings.push('truncated');
  if (clippedShare(clip) > 0.001) warnings.push('clipped');

  // Remove rumble and DC below 70 Hz before measuring levels, so a fan or
  // a desk thump doesn't read as speech.
  const cleaned = filter(signal, highPass(70, ANALYSIS_RATE));
  const frameCount = Math.max(0, Math.floor(signal.length / HOP));

  const levels = new Float64Array(frameCount);
  for (let i = 0; i < frameCount; i++) levels[i] = frameLevel(cleaned, i * HOP + (HOP >> 1));

  const seg = segment(levels);
  if (!(seg.peak > -60)) throw new NoVoiceError('silent');
  if (seg.peak < -45) warnings.push('quiet');
  if (seg.peak - seg.floor < 15) warnings.push('noisy');

  // Pitch, only where there is speech.
  const yin = new Yin({ sampleRate: ANALYSIS_RATE, ...DEFAULT_YIN });
  const rawPitch = new Float64Array(frameCount);
  const aperiodicity = new Float64Array(frameCount).fill(1);
  const offset = (DEFAULT_YIN.window >> 1) + 64;
  for (let i = 0; i < frameCount; i++) {
    if (!seg.speech[i] || levels[i]! < seg.threshold) continue;
    const r = yin.estimate(signal, i * HOP + (HOP >> 1) - offset);
    rawPitch[i] = r.hz;
    aperiodicity[i] = r.aperiodicity;
  }
  const pitch = cleanPitchTrack(rawPitch);

  const voicedHz: number[] = [];
  let speechFrames = 0;
  for (let i = 0; i < frameCount; i++) {
    if (seg.speech[i]) speechFrames++;
    if (pitch[i]! > 0) voicedHz.push(pitch[i]!);
  }
  if (seg.phrases.length === 0) throw new NoVoiceError('silent');
  const phonationTime = totalDuration(seg.phrases);
  if (phonationTime < 0.25) throw new NoVoiceError('short');
  if (voicedHz.length < 10) throw new NoVoiceError('unvoiced');

  const speechStart = seg.phrases[0]!.start;
  const speechEnd = seg.phrases[seg.phrases.length - 1]!.end;
  const pauseRatio = speechEnd > speechStart ? totalDuration(seg.pauses) / (speechEnd - speechStart) : 0;

  // Loudness is measured at the recording's own rate, as BS.1770 intends.
  const loud = measureLoudness(raw, clip.sampleRate);
  const speechMomentary: number[] = [];
  for (let j = 0; j < loud.momentary.length; j++) {
    const mid = Math.min(frameCount - 1, Math.round((loud.blockStarts[j]! + 0.2) / HOP_SECONDS));
    if (seg.speech[mid] && Number.isFinite(loud.momentary[j]!)) speechMomentary.push(loud.momentary[j]!);
  }
  const loudnessRange =
    speechMomentary.length > 1 ? percentile(speechMomentary, 90) - percentile(speechMomentary, 10) : 0;

  const nuclei = findSyllableNuclei(levels, pitch, seg.speech, seg.threshold);
  const spectral = spectralFeatures(signal, levels, seg.speech, seg.threshold);

  const hnrValues: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    if (pitch[i]! > 0) {
      const a = Math.max(1e-4, aperiodicity[i]!);
      hnrValues.push(10 * log10((1 - Math.min(a, 0.9999)) / a));
    }
  }

  return {
    fingerprint: clipFingerprint(clip),
    duration,
    sourceRate: clip.sampleRate,
    hop: HOP_SECONDS,
    frames: { levels, pitch, speech: seg.speech },
    levelThreshold: seg.threshold,
    levelPeak: seg.peak,
    speechStart,
    speechEnd,
    phrases: seg.phrases,
    pauses: seg.pauses,
    pauseRatio,
    phonationTime,
    voicedRatio: speechFrames ? voicedHz.length / speechFrames : 0,
    pitch: pitchStats(voicedHz),
    loudness: loud.integrated,
    loudnessRange,
    syllables: nuclei.map((i) => (i + 0.5) * HOP_SECONDS),
    articulationRate: nuclei.length / phonationTime,
    brightnessHz: spectral.centroid,
    flatness: spectral.flatness,
    hnr: hnrValues.length ? median(hnrValues) : 0,
    finalRise: finalRise(pitch, seg.phrases),
    warnings,
  };
}

/** Level of a 20 ms window centred on `centre`, dB re full-scale sine. */
function frameLevel(signal: Float64Array, centre: number): number {
  const start = centre - (LEVEL_WINDOW >> 1);
  let sum = 0;
  for (let j = 0; j < LEVEL_WINDOW; j++) {
    const k = start + j;
    const v = k >= 0 && k < signal.length ? signal[k]! : 0;
    sum += v * v;
  }
  const meanSquare = sum / LEVEL_WINDOW;
  // A full-scale sine has mean square 1/2: +3.01 dB puts it at 0 dB.
  return meanSquare > 1e-14 ? 10 * log10(meanSquare) + 3.010299956639812 : -140;
}

function clippedShare(clip: Clip): number {
  let n = 0;
  for (let i = 0; i < clip.samples.length; i++) if (Math.abs(clip.samples[i]!) >= 32700) n++;
  return clip.samples.length ? n / clip.samples.length : 0;
}

export function pitchStats(voicedHz: readonly number[]): PitchStats | null {
  if (voicedHz.length === 0) return null;
  const st = voicedHz.map((f) => 12 * log2(f / REFERENCE_HZ));
  let mean = 0;
  for (const v of st) mean += v;
  mean /= st.length;
  let variance = 0;
  for (const v of st) variance += (v - mean) * (v - mean);
  variance /= st.length;
  return {
    medianHz: median(voicedHz),
    p10Hz: percentile(voicedHz, 10),
    p90Hz: percentile(voicedHz, 90),
    rangeSemitones: percentile(st, 95) - percentile(st, 5),
    stdSemitones: Math.sqrt(variance),
    maxHz: percentile(voicedHz, 99),
    minHz: percentile(voicedHz, 1),
  };
}

interface Spectral {
  readonly centroid: number;
  readonly flatness: number;
}

/** Median spectral centroid (80 Hz–6.5 kHz) and flatness (100 Hz–6 kHz) of clearly-speech frames. */
function spectralFeatures(signal: Float64Array, levels: Float64Array, speech: Uint8Array, threshold: number): Spectral {
  const fft = new FFT(FFT_SIZE);
  const window = hann(FFT_SIZE);
  const frame = new Float64Array(FFT_SIZE);
  const binHz = ANALYSIS_RATE / FFT_SIZE;
  const cLo = Math.ceil(80 / binHz);
  const cHi = Math.floor(6500 / binHz);
  const fLo = Math.ceil(100 / binHz);
  const fHi = Math.floor(6000 / binHz);
  const centroids: number[] = [];
  const flatnesses: number[] = [];
  for (let i = 0; i < levels.length; i++) {
    if (!speech[i] || levels[i]! < threshold + 6) continue;
    const start = i * HOP + (HOP >> 1) - (FFT_SIZE >> 1);
    for (let j = 0; j < FFT_SIZE; j++) {
      const k = start + j;
      frame[j] = (k >= 0 && k < signal.length ? signal[k]! : 0) * window[j]!;
    }
    const p = fft.powerSpectrum(frame);
    let weighted = 0;
    let total = 0;
    for (let k = cLo; k <= cHi; k++) {
      weighted += k * binHz * p[k]!;
      total += p[k]!;
    }
    if (total <= 0) continue;
    centroids.push(weighted / total);
    let logSum = 0;
    let sum = 0;
    for (let k = fLo; k <= fHi; k++) {
      const v = p[k]! + 1e-20;
      logSum += log(v);
      sum += v;
    }
    const count = fHi - fLo + 1;
    flatnesses.push(exp(logSum / count) / (sum / count));
  }
  return {
    centroid: centroids.length ? median(centroids) : 0,
    flatness: flatnesses.length ? median(flatnesses) : 0,
  };
}

/**
 * How far the pitch climbs at the very end of the last phrase, in semitones:
 * the median of its final 50 ms of voicing, minus the lowest point of the
 * (5-frame median-smoothed) contour in the 650 ms before that. A statement
 * usually ends on a fall (the result is negative); a yes/no question
 * typically ends 4–8 semitones up.
 */
export function finalRise(pitch: Float64Array, phrases: readonly Span[]): number {
  const last = phrases[phrases.length - 1];
  if (!last) return 0;
  const from = Math.round(last.start / HOP_SECONDS);
  const to = Math.min(pitch.length, Math.round(last.end / HOP_SECONDS));
  const voiced: number[] = []; // frame indices
  for (let i = from; i < to; i++) if (pitch[i]! > 0) voiced.push(i);
  if (voiced.length < 20) return 0;

  const st = voiced.map((i) => 12 * log2(pitch[i]! / REFERENCE_HZ));
  const smooth = st.map((_, k) => median(st.slice(Math.max(0, k - 2), Math.min(st.length, k + 3))));
  const lastFrame = voiced[voiced.length - 1]!;
  const tail: number[] = [];
  const before: number[] = [];
  voiced.forEach((frame, k) => {
    const age = (lastFrame - frame) * HOP_SECONDS;
    if (age < 0.045) tail.push(smooth[k]!);
    else if (age < 0.7) before.push(smooth[k]!);
  });
  if (tail.length < 3 || before.length < 10) return 0;
  return median(tail) - Math.min(...before);
}

/** Group frame indices of voiced runs; exported for the planet's mountain track. */
export function voicedRuns(pitch: Float64Array): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  forEachRun(pitch, (start, end) => runs.push([start, end]));
  return runs;
}
