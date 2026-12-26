import { toInt16, type Clip } from '../audio/clip';
import { cos, exp, PI, pow } from '../math/detmath';
import { Random } from '../math/random';
import { buildScore, pitchAt, type Phone, type Score, type VoiceProfile } from './prosody';

/**
 * A small source–filter speech synthesiser in the spirit of Klatt (1980):
 * a glottal pulse train (Rosenberg pulses, with slight jitter and shimmer)
 * and breath noise, shaped by four formant resonators that glide from sound
 * to sound, plus filtered noise for fricatives and bursts for stops.
 *
 * It exists so the demo can grow planets inside pages that block the
 * microphone, and so the tests have speech whose true pitch, pauses and
 * syllables are known exactly. Everything is seeded and deterministic.
 */

export const DEMO_RATE = 24000;

export interface DemoVoice extends VoiceProfile {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Breath noise mixed into the voice, 0..1. */
  readonly breath: number;
  /** Multiplies all formant frequencies (shorter vocal tract → higher). */
  readonly tract: number;
  /** Open quotient of the glottal pulse (higher = softer, darker). */
  readonly openQuotient: number;
}

export const DEMO_VOICES: readonly DemoVoice[] = [
  {
    id: 'ember',
    name: 'Ember',
    description: 'low and warm',
    baseHz: 108,
    accent: 3,
    tempo: 0.95,
    breath: 0.04,
    tract: 1,
    openQuotient: 0.6,
  },
  {
    id: 'lyra',
    name: 'Lyra',
    description: 'high and bright',
    baseHz: 215,
    accent: 4.5,
    tempo: 1.08,
    breath: 0.06,
    tract: 1.17,
    openQuotient: 0.45,
  },
  {
    id: 'mist',
    name: 'Mist',
    description: 'soft and breathy',
    baseHz: 165,
    accent: 2,
    tempo: 0.85,
    breath: 0.32,
    tract: 1.08,
    openQuotient: 0.72,
  },
];

export const DEMO_SENTENCES: readonly string[] = [
  'Every world begins with a single word, spoken into the dark.',
  'Did you hear that? Something is growing out there.',
  'Mountains rise when I sing high, and the seas fill up when I stop to breathe.',
];

/** Formant frequencies (Hz) and bandwidths for a male-sized vocal tract. */
interface Formants {
  readonly f: readonly [number, number, number, number];
  readonly b: readonly [number, number, number, number];
}

// Average adult formants after Peterson & Barney (1952), rounded.
const TARGETS: Record<string, Formants> = {
  a: { f: [730, 1090, 2440, 3400], b: [90, 110, 160, 250] },
  e: { f: [530, 1840, 2480, 3500], b: [70, 100, 160, 250] },
  i: { f: [300, 2250, 2950, 3600], b: [60, 100, 170, 250] },
  o: { f: [500, 850, 2400, 3300], b: [70, 100, 150, 250] },
  u: { f: [320, 870, 2250, 3300], b: [60, 100, 150, 250] },
  y: { f: [300, 2150, 2900, 3600], b: [60, 100, 170, 250] },
  schwa: { f: [500, 1500, 2500, 3500], b: [80, 110, 160, 250] },
  m: { f: [250, 1100, 2300, 3300], b: [80, 200, 300, 300] },
  n: { f: [250, 1500, 2500, 3300], b: [80, 200, 300, 300] },
  l: { f: [360, 1300, 2700, 3400], b: [70, 150, 200, 250] },
  r: { f: [420, 1300, 1600, 3200], b: [80, 140, 160, 250] },
  w: { f: [300, 610, 2200, 3300], b: [70, 100, 160, 250] },
};
const NEUTRAL = TARGETS.schwa!;

/** Centre frequency and level of the noise source for each consonant. */
const NOISE: Record<string, { hz: number; bw: number; gain: number }> = {
  s: { hz: 6000, bw: 2000, gain: 0.55 },
  sh: { hz: 3000, bw: 1500, gain: 0.6 },
  ch: { hz: 3200, bw: 1500, gain: 0.6 },
  f: { hz: 5000, bw: 4000, gain: 0.18 },
  th: { hz: 5500, bw: 4000, gain: 0.15 },
  h: { hz: 1500, bw: 2500, gain: 0.2 },
  z: { hz: 5500, bw: 2000, gain: 0.35 },
  v: { hz: 4500, bw: 4000, gain: 0.12 },
  j: { hz: 3000, bw: 1500, gain: 0.4 },
  p: { hz: 900, bw: 1200, gain: 0.6 },
  b: { hz: 900, bw: 1200, gain: 0.4 },
  t: { hz: 4000, bw: 2500, gain: 0.7 },
  d: { hz: 3500, bw: 2500, gain: 0.45 },
  k: { hz: 2000, bw: 1500, gain: 0.65 },
  g: { hz: 2000, bw: 1500, gain: 0.45 },
};

/** Klatt's digital resonator. */
class Resonator {
  private a = 0;
  private b = 0;
  private c = 0;
  private y1 = 0;
  private y2 = 0;

  set(frequency: number, bandwidth: number, rate: number): void {
    const r = exp((-PI * bandwidth) / rate);
    this.c = -(r * r);
    this.b = 2 * r * cos((2 * PI * frequency) / rate);
    this.a = 1 - this.b - this.c;
  }

  step(x: number): number {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** One Rosenberg glottal pulse at phase φ ∈ [0, 1). */
export function rosenberg(phi: number, openQuotient: number): number {
  const rise = openQuotient * 0.7;
  const fall = openQuotient * 0.3;
  if (phi < rise) return 0.5 * (1 - cos((PI * phi) / rise));
  if (phi < rise + fall) return cos((PI * (phi - rise)) / (2 * fall));
  return 0;
}

export interface GroundTruth {
  /** True pitch every 10 ms (0 where the vocal folds are not vibrating). */
  readonly pitch: Float64Array;
  /** 1 every 10 ms where a vowel is being spoken. */
  readonly vowel: Uint8Array;
}

export interface Rendered {
  readonly clip: Clip;
  readonly score: Score;
  readonly truth: GroundTruth;
}

export interface RenderOptions {
  /** Background noise level, dB re full-scale sine (default −72). */
  readonly noiseDb?: number;
  readonly sampleRate?: number;
  readonly seed?: number;
  /** Cycle-to-cycle pitch jitter, as a fraction (default 0.005 = ±0.5 %). */
  readonly jitter?: number;
}

function phoneAt(phones: readonly Phone[], t: number, hint: number): number {
  let i = hint;
  while (i < phones.length - 1 && t >= phones[i]!.start + phones[i]!.duration) i++;
  return i;
}

function targetFor(phone: Phone | undefined): Formants {
  if (!phone) return NEUTRAL;
  return TARGETS[phone.label] ?? NEUTRAL;
}

interface Levels {
  readonly voiced: number;
  readonly noise: number;
}

const SILENT_LEVELS: Levels = { voiced: 0, noise: 0 };

/** How loud the voice and the noise source are in a phone, at local time 0..1. */
export function levelsOf(phone: Phone, local: number): Levels {
  const noise = NOISE[phone.label]?.gain ?? 0;
  switch (phone.kind) {
    case 'vowel':
      return { voiced: 1, noise: 0 };
    case 'liquid':
      return { voiced: 0.6, noise: 0 };
    case 'nasal':
      return { voiced: 0.5, noise: 0 };
    case 'fricative':
      return { voiced: phone.voiced ? 0.3 : 0, noise };
    case 'stop':
      // A closure (silent, or a faint voice bar for b/d/g), then a burst.
      if (local < 0.4) return { voiced: phone.voiced ? 0.12 : 0, noise: 0 };
      return { voiced: 0, noise: noise * exp(-(local - 0.4) * 5) };
    default:
      return SILENT_LEVELS;
  }
}

/** Speak `text` with `voice`. Deterministic for the same inputs. */
export function speak(text: string, voice: DemoVoice, options: RenderOptions = {}): Rendered {
  const rate = options.sampleRate ?? DEMO_RATE;
  const score = buildScore(text, voice);
  const n = Math.ceil(score.duration * rate);
  const out = new Float64Array(n);
  const rng = new Random(options.seed ?? 0x5eed);
  const phones = score.phones;
  const resonators = [new Resonator(), new Resonator(), new Resonator(), new Resonator()];
  const noiseResonator = new Resonator();
  const nasalDamp = new Resonator();
  nasalDamp.set(250, 120, rate);

  const truthFrames = Math.ceil(score.duration / 0.01);
  const truthPitch = new Float64Array(truthFrames);
  const truthVowel = new Uint8Array(truthFrames);

  let phase = 0;
  let period = 0.005;
  let wasVoiced = false;
  let shimmer = 1;
  let hint = 0;
  let previousPulse = 0;
  const noiseLevel = pow(10, (options.noiseDb ?? -72) / 20) * 0.7071;
  const jitterAmount = options.jitter ?? 0.005;
  const fade = 0.012; // 12 ms ramps on every phone edge

  for (let s = 0; s < n; s++) {
    const t = s / rate;
    hint = phoneAt(phones, t, hint);
    const phone = phones[hint];
    const inside = phone && t >= phone.start && t < phone.start + phone.duration;
    let sample = 0;

    if (inside && phone.kind !== 'silence') {
      const local = (t - phone.start) / phone.duration;
      const sinceStart = t - phone.start;
      const untilEnd = phone.start + phone.duration - t;

      // Levels cross-fade from the previous sound over the first 15 ms, so
      // neighbouring voiced sounds flow into each other without a dip, and
      // fade out before a silence or a gap between words.
      const here = levelsOf(phone, local);
      const prev = phones[hint - 1];
      const prevLevels =
        prev && Math.abs(prev.start + prev.duration - phone.start) < 1e-9 ? levelsOf(prev, 1) : SILENT_LEVELS;
      const w = sinceStart < fade ? 0.5 - 0.5 * cos((PI * sinceStart) / fade) : 1;
      let voicedLevel = prevLevels.voiced + (here.voiced - prevLevels.voiced) * w;
      let noiseLevelHere = prevLevels.noise + (here.noise - prevLevels.noise) * w;
      const next = phones[hint + 1];
      const flowsOn = next && next.kind !== 'silence' && Math.abs(phone.start + phone.duration - next.start) < 1e-9;
      if (!flowsOn && untilEnd < fade) {
        const out = 0.5 - 0.5 * cos((PI * untilEnd) / fade);
        voicedLevel *= out;
        noiseLevelHere *= out;
      }

      // Formants glide from the previous sound over the first 40 % of this one.
      if (s % 16 === 0) {
        const target = targetFor(phone);
        const before = targetFor(prev);
        const mixAmount = Math.min(1, local / 0.4);
        for (let k = 0; k < 4; k++) {
          const f = (before.f[k]! + (target.f[k]! - before.f[k]!) * mixAmount) * voice.tract;
          const b = before.b[k]! + (target.b[k]! - before.b[k]!) * mixAmount;
          resonators[k]!.set(Math.min(f, rate * 0.45), b, rate);
        }
        const noise = NOISE[phone.label];
        if (noise) noiseResonator.set(Math.min(noise.hz, rate * 0.42), noise.bw, rate);
      }

      // Voice source.
      let voiced = 0;
      if (voicedLevel > 0) {
        const hz = pitchAt(score.pitchPoints, t);
        if (!wasVoiced) {
          period = 1 / hz;
          phase = 0;
        }
        wasVoiced = true;
        phase += 1 / (rate * period);
        if (phase >= 1) {
          phase -= 1;
          period = (1 + (rng.next() - 0.5) * 2 * jitterAmount) / hz;
          shimmer = 1 + (rng.next() - 0.5) * 0.06; // ±3 % shimmer
        }
        const pulse = rosenberg(phase, voice.openQuotient) * shimmer;
        let source = (pulse - previousPulse) * 18; // differentiated = lip radiation
        previousPulse = pulse;
        source += (rng.next() - 0.5) * voice.breath * 2 * (0.4 + pulse);
        voiced = source;
        for (const r of resonators) voiced = r.step(voiced);
        if (phone.kind === 'nasal') voiced = nasalDamp.step(voiced) * 0.9;
        voiced *= voicedLevel;
        // Ground truth at the centre of each 10 ms frame, where voicing is strong.
        const frame = Math.floor(t / 0.01);
        if (Math.abs(t - (frame + 0.5) * 0.01) < 0.5 / rate + 1e-12 && voicedLevel >= 0.5 && frame < truthFrames) {
          truthPitch[frame] = hz;
        }
      } else {
        previousPulse = 0;
        wasVoiced = false;
        for (const r of resonators) r.step(0);
      }

      let noise = 0;
      if (noiseLevelHere > 0) noise = noiseResonator.step((rng.next() - 0.5) * 2) * noiseLevelHere;
      else noiseResonator.step(0);
      sample = voiced * 0.5 + noise * 0.35;
      if (phone.kind === 'vowel' && sinceStart > 0.02 && untilEnd > 0.02) {
        const frame = Math.floor(t / 0.01);
        if (frame < truthFrames) truthVowel[frame] = 1;
      }
    } else {
      previousPulse = 0;
      wasVoiced = false;
    }
    out[s] = sample;
  }

  // Normalise speech to −3 dBFS peak, then add the room's background noise.
  let peak = 0;
  for (let s = 0; s < n; s++) peak = Math.max(peak, Math.abs(out[s]!));
  const gain = peak > 0 ? 0.708 / peak : 1;
  const samples = new Int16Array(n);
  for (let s = 0; s < n; s++) {
    const background = (rng.next() + rng.next() + rng.next() - 1.5) * 2 * noiseLevel;
    samples[s] = toInt16(out[s]! * gain + background);
  }
  return { clip: { sampleRate: rate, samples }, score, truth: { pitch: truthPitch, vowel: truthVowel } };
}
