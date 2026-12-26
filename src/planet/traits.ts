import { REFERENCE_HZ, type VoiceAnalysis } from '../audio/analyze';
import { cos, log2, sin, TAU, unlerp } from '../math/detmath';
import { mix32, Random } from '../math/random';
import { planetName } from './names';

/**
 * Voice → planet: every visible trait of a planet comes from one measured
 * property of the recording, by a fixed, documented rule (see
 * docs/MAPPING.md). The recording's fingerprint only seeds the details that
 * have nothing to do with the voice: where the noise puts the coastlines,
 * the planet's name, which way it leans.
 */

/** A point on the voice track: where the sentence was at time u. */
export interface TrackKnot {
  /** Progress through the speech, 0 (first word) … 1 (last word). */
  readonly u: number;
  /** Unit vector on the sphere. */
  readonly dir: readonly [number, number, number];
  /** Ridge height, 0..~1.5 (from pitch). */
  readonly height: number;
  /** Ridge width as a chord length on the unit sphere (from loudness). */
  readonly width: number;
}

/** An ocean basin dug where the speaker paused. */
export interface Basin {
  readonly u: number;
  readonly dir: readonly [number, number, number];
  /** Chord radius on the unit sphere; the basin's area is π·radius². */
  readonly radius: number;
  readonly seconds: number;
}

export interface Moon {
  readonly radius: number;
  readonly distance: number;
  /** Radians per second of animation. */
  readonly speed: number;
  readonly phase: number;
  readonly inclination: number;
  /** Lightness of its rock, 0..1. */
  readonly tone: number;
  /** Progress through the speech (0..1) at which its phrase began. */
  readonly appearAt: number;
}

export interface Rings {
  readonly inner: number;
  readonly outer: number;
  readonly opacity: number;
}

export interface Fact {
  readonly id: string;
  /** What the planet has, e.g. "Oceans: 38 %". */
  readonly label: string;
  readonly value: string;
  /** Which part of the voice made it, in plain words. */
  readonly because: string;
}

export interface PlanetTraits {
  readonly seed: number;
  readonly name: string;
  readonly fingerprint: string;
  /** Share of the surface under water, 0.1..0.85. */
  readonly oceanShare: number;
  /** Overall mountain height, 0.3..1 (from pitch expressiveness). */
  readonly relief: number;
  /** Base frequency of terrain detail (from speaking rate). */
  readonly detail: number;
  /** Roughness of the ground, 0..1 (from loudness dynamics). */
  readonly roughness: number;
  /** OKLCh hue of lowlands, degrees (from median pitch). */
  readonly landHue: number;
  /** OKLCh hue of seas, degrees (from brightness). */
  readonly waterHue: number;
  /** 0 lush … 1 desert (from loudness). */
  readonly aridity: number;
  /** 0 none … 1 large ice caps (from brightness). */
  readonly ice: number;
  /** Cloud cover, 0..1 (from breathiness). */
  readonly clouds: number;
  /** Atmosphere glow strength, 0..1 (from loudness), and its hue. */
  readonly atmosphere: number;
  readonly atmosphereHue: number;
  readonly moons: readonly Moon[];
  readonly rings: Rings | null;
  /** Axial tilt, degrees (seeded). */
  readonly tilt: number;
  /** Seconds of the recording; shown as hours of day. */
  readonly dayLength: number;
  readonly track: readonly TrackKnot[];
  readonly basins: readonly Basin[];
  readonly facts: readonly Fact[];
}

/** Turns of longitude the voice track makes around the planet. */
const TRACK_TURNS = 1.3;

/** Direction of the voice track at progress u, for a given seed. */
export function trackDirection(u: number, seed: number): [number, number, number] {
  const r = new Random(mix32(seed ^ 0x7ac));
  const lon0 = r.next() * TAU;
  const wobble = 1.2 + r.next() * 0.8;
  const phase = r.next() * TAU;
  const lat = 0.62 * sin(TAU * wobble * u + phase);
  const lon = lon0 + TAU * TRACK_TURNS * u;
  const c = cos(lat);
  return [c * cos(lon), sin(lat), c * sin(lon)];
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Nearest note name for a frequency, e.g. 220 → "A3". */
export function noteName(hz: number): string {
  const midi = Math.round(69 + 12 * log2(hz / 440));
  return NOTE_NAMES[((midi % 12) + 12) % 12]! + String(Math.floor(midi / 12) - 1);
}

const percent = (x: number): string => `${Math.round(x * 100)} %`;
const one = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);

export function voiceToTraits(a: VoiceAnalysis): PlanetTraits {
  const seed = parseInt(a.fingerprint.slice(0, 8), 16) >>> 0;
  const rng = new Random(seed);
  const pitch = a.pitch!;
  const speechSpan = Math.max(1e-6, a.speechEnd - a.speechStart);
  const toU = (seconds: number): number => Math.min(1, Math.max(0, (seconds - a.speechStart) / speechSpan));

  // Oceans: 10 % plus twice the share of time spent pausing.
  const oceanShare = Math.min(0.85, 0.1 + 2 * a.pauseRatio);

  // Mountains: pitch relative to the speaker's own range sets each ridge's
  // height; how much the voice moves overall sets the planet's relief.
  const relief = 0.3 + 0.7 * unlerp(0.8, 4.5, pitch.stdSemitones);
  const lowSt = 12 * log2(pitch.p10Hz / REFERENCE_HZ);
  const highSt = 12 * log2(pitch.p90Hz / REFERENCE_HZ);
  const span = Math.max(3, highSt - lowSt);
  const levelSpan = Math.max(6, a.levelPeak - a.levelThreshold);

  const track: TrackKnot[] = [];
  const { pitch: f0, levels } = a.frames;
  const GROUP = 3; // 30 ms per knot
  let i = 0;
  while (i < f0.length) {
    if (!(f0[i]! > 0)) {
      i++;
      continue;
    }
    let n = 0;
    let heightSum = 0;
    let loudSum = 0;
    let timeSum = 0;
    while (i < f0.length && f0[i]! > 0 && n < GROUP) {
      const rel = (12 * log2(f0[i]! / REFERENCE_HZ) - lowSt) / span;
      const loud = unlerp(0, 1, (levels[i]! - a.levelThreshold) / levelSpan);
      heightSum += 0.15 + 0.85 * Math.min(1.5, Math.max(0, rel));
      loudSum += loud;
      timeSum += (i + 0.5) * a.hop;
      n++;
      i++;
    }
    const u = toU(timeSum / n);
    const loud = loudSum / n;
    track.push({
      u,
      dir: trackDirection(u, seed),
      height: relief * (heightSum / n) * (0.55 + 0.45 * loud),
      width: 0.045 + 0.06 * loud,
    });
  }

  // Basins: 80 % of the ocean is dug where the pauses were, each basin's
  // area in proportion to how long the pause lasted.
  const pauseTotal = a.pauses.reduce((s, p) => s + (p.end - p.start), 0);
  const basins: Basin[] = a.pauses.map((p) => {
    const share = (0.8 * oceanShare * (p.end - p.start)) / pauseTotal;
    const u = toU((p.start + p.end) / 2);
    return { u, dir: trackDirection(u, seed), radius: Math.min(1.3, 2 * Math.sqrt(share)), seconds: p.end - p.start };
  });

  // Colour and climate.
  const pitchPosition = unlerp(0, 1, (log2(pitch.medianHz) - log2(80)) / (log2(320) - log2(80)));
  const landHue = landHueFor(pitchPosition);
  const brightness = unlerp(0, 1, (log2(Math.max(1, a.brightnessHz)) - log2(350)) / (log2(1800) - log2(350)));
  const ice = brightness;
  const waterHue = 250 - 60 * brightness;
  const loudness = Number.isFinite(a.loudness) ? a.loudness : -60;
  const atmosphere = 0.25 + 0.75 * unlerp(-38, -14, loudness);
  const aridity = 1 - unlerp(-40, -16, loudness);
  const breathiness = unlerp(18, 8, a.hnr);
  const clouds = 0.08 + 0.6 * breathiness;
  const detail = 2 + 4 * unlerp(2, 6.5, a.articulationRate);
  const roughness = unlerp(2, 12, a.loudnessRange);

  const moonCount = Math.min(4, Math.max(0, a.phrases.length - 1));
  const moons: Moon[] = [];
  for (let k = 0; k < moonCount; k++) {
    const phrase = a.phrases[k + 1]!;
    moons.push({
      radius: 0.05 + 0.1 * unlerp(0.3, 3, phrase.end - phrase.start),
      distance: 2.1 + 0.65 * k + rng.next() * 0.25,
      speed: 0.35 / (1 + k * 0.6),
      phase: rng.next() * TAU,
      inclination: (rng.next() - 0.5) * 0.5,
      tone: 0.45 + rng.next() * 0.35,
      appearAt: toU(phrase.start),
    });
  }
  const question = a.finalRise >= 3;
  const rings = question
    ? {
        inner: 1.42,
        outer: 1.42 + 0.3 + 0.07 * Math.min(10, a.finalRise),
        opacity: 0.45 + 0.04 * Math.min(10, a.finalRise),
      }
    : null;
  const tilt = 5 + rng.next() * 28;

  const highest = pitch.maxHz;
  const facts: Fact[] = [
    {
      id: 'ocean',
      label: 'Oceans',
      value: percent(oceanShare),
      because:
        a.pauses.length > 0
          ? `You paused ${a.pauses.length} ${a.pauses.length === 1 ? 'time' : 'times'} for ${one(pauseTotal)} s, ${percent(a.pauseRatio)} of the time. Each pause dug a sea.`
          : 'You never paused, so only small seas formed.',
    },
    {
      id: 'peak',
      label: 'Highest peak',
      value: `Mount ${noteName(highest)}`,
      because: `Your highest pitch was ${Math.round(highest)} Hz, a ${noteName(highest)}. Higher notes raised taller peaks.`,
    },
    {
      id: 'relief',
      label: 'Mountains',
      value: relief > 0.75 ? 'Alpine' : relief > 0.5 ? 'Rolling' : 'Gentle',
      because: `Your pitch moved by ${one(pitch.stdSemitones)} semitones on average; livelier melody, higher mountains.`,
    },
    {
      id: 'land',
      label: 'Land',
      value: hueName(landHue),
      because: `Your typical pitch was ${Math.round(pitch.medianHz)} Hz. Low voices grow warm lands, high ones cool.`,
    },
    {
      id: 'ice',
      label: 'Ice caps',
      value: ice > 0.6 ? 'Large' : ice > 0.3 ? 'Medium' : ice > 0.1 ? 'Small' : 'None',
      because: `Your voice's brightness (spectral centroid) was ${Math.round(a.brightnessHz)} Hz. Brighter voices freeze the poles.`,
    },
    {
      id: 'clouds',
      label: 'Clouds',
      value: percent(clouds),
      because: `Your voice's clarity was ${one(a.hnr)} dB (harmonics to noise). Breathier voices bring more cloud.`,
    },
    {
      id: 'air',
      label: 'Atmosphere',
      value: atmosphere > 0.7 ? 'Thick' : atmosphere > 0.45 ? 'Moderate' : 'Thin',
      because: Number.isFinite(a.loudness)
        ? `Your loudness was ${one(a.loudness)} LUFS. Louder voices hold thicker, greener air.`
        : 'The recording had no measurable loudness.',
    },
    {
      id: 'detail',
      label: 'Terrain',
      value: detail > 4.5 ? 'Intricate' : detail > 3 ? 'Varied' : 'Broad',
      because: `You spoke ${one(a.articulationRate)} syllables a second. Faster speech, finer terrain.`,
    },
    {
      id: 'moons',
      label: 'Moons',
      value: String(moonCount),
      because:
        a.phrases.length > 1
          ? `You spoke in ${a.phrases.length} phrases; every phrase after the first became a moon.`
          : 'You spoke in a single phrase, so no moon formed.',
    },
    {
      id: 'rings',
      label: 'Rings',
      value: question ? 'Yes' : 'No',
      because: question
        ? `Your voice rose ${one(a.finalRise)} semitones at the end, like a question.`
        : `Your voice ${a.finalRise < 0 ? 'fell' : 'stayed level'} at the end (${one(a.finalRise)} semitones); a rising, questioning ending makes rings.`,
    },
    {
      id: 'day',
      label: 'Day length',
      value: `${one(a.duration)} hours`,
      because: `Your recording lasted ${one(a.duration)} seconds.`,
    },
  ];

  return {
    seed,
    name: planetName(seed),
    fingerprint: a.fingerprint,
    oceanShare,
    relief,
    detail,
    roughness,
    landHue,
    waterHue,
    aridity,
    ice,
    clouds,
    atmosphere,
    atmosphereHue: 215 - 40 * brightness + 30 * aridity,
    moons,
    rings,
    tilt,
    dayLength: a.duration,
    track,
    basins,
    facts,
  };
}

/**
 * Land hue for a voice's place in the 80–320 Hz range (0..1): rust and amber
 * for deep voices, through olive and green, then violet and rose for high
 * ones. The blue–cyan band (165°–285°) is skipped, because that is where the
 * seas live, and land the colour of water would hide the coastlines.
 */
export function landHueFor(position: number): number {
  const u = unlerp(0, 1, position);
  return u <= 0.6 ? 30 + (u / 0.6) * 130 : 290 + ((u - 0.6) / 0.4) * 60;
}

/** A plain colour word for an OKLCh hue. */
export function hueName(h: number): string {
  if (h < 55) return 'Rust red';
  if (h < 80) return 'Amber';
  if (h < 105) return 'Ochre';
  if (h < 135) return 'Olive';
  if (h < 165) return 'Green';
  if (h < 195) return 'Jade';
  if (h < 225) return 'Teal';
  if (h < 255) return 'Blue';
  if (h < 320) return 'Violet';
  return 'Rose';
}
