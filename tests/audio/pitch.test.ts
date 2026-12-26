import { describe, expect, it } from 'vitest';
import {
  cleanPitchTrack,
  DEFAULT_YIN,
  forEachRun,
  median,
  median3,
  parabolicVertex,
  percentile,
  Yin,
} from '../../src/audio/pitch';
import { ANALYSIS_RATE } from '../../src/audio/resample';
import { add, cents, noise, sine, steadyVowel } from '../signals';

const yin = new Yin({ sampleRate: ANALYSIS_RATE, ...DEFAULT_YIN });

/** Estimate at many offsets through a steady signal; return the worst error in cents. */
function worstCents(signal: Float64Array, hz: number): { worst: number; misses: number } {
  let worst = 0;
  let misses = 0;
  for (let start = 400; start + yin.span < signal.length; start += 157) {
    const r = yin.estimate(signal, start);
    if (r.hz === 0) misses++;
    else worst = Math.max(worst, Math.abs(cents(r.hz, hz)));
  }
  return { worst, misses };
}

describe('YIN pitch', () => {
  it.each([60, 82.4, 110, 146.8, 196, 261.6, 349.2, 440, 659.3, 880])(
    'a steady vowel-like tone at %s Hz is measured within 1 cent, never missed',
    (hz) => {
      const { worst, misses } = worstCents(steadyVowel(hz, ANALYSIS_RATE, 0.6), hz);
      expect(misses).toBe(0);
      expect(worst).toBeLessThan(1);
    },
  );

  it('makes no octave errors anywhere from 60 to 880 Hz (every semitone)', () => {
    for (let st = 0; st <= 46; st++) {
      const hz = 60 * 2 ** (st / 12);
      const { worst, misses } = worstCents(steadyVowel(hz, ANALYSIS_RATE, 0.3), hz);
      expect(misses).toBe(0);
      expect(worst).toBeLessThan(2);
    }
  });

  it('pure sines are measured within 0.5 cent across the speech range', () => {
    for (const hz of [70, 123.4, 250, 512.3, 800]) {
      const { worst, misses } = worstCents(sine(hz, ANALYSIS_RATE, 0.5, 0.5), hz);
      expect(misses).toBe(0);
      expect(worst).toBeLessThan(0.5);
    }
  });

  it('stays within 5 cents with background noise 20 dB below the voice', () => {
    for (const hz of [100, 200, 400]) {
      const voice = steadyVowel(hz, ANALYSIS_RATE, 0.6, 0.5);
      const level = Math.sqrt(voice.reduce((s, v) => s + v * v, 0) / voice.length);
      const { worst, misses } = worstCents(add(voice, noise(ANALYSIS_RATE, 0.6, level / 10, hz)), hz);
      expect(misses).toBe(0);
      expect(worst).toBeLessThan(5);
    }
  });

  it('finds no pitch in noise or silence', () => {
    const n = noise(ANALYSIS_RATE, 0.3, 0.2);
    for (let start = 0; start + yin.span < n.length; start += 500) expect(yin.estimate(n, start).hz).toBe(0);
    expect(yin.estimate(new Float64Array(2000), 0)).toEqual({ hz: 0, aperiodicity: 1 });
  });

  it('a clear vowel has low aperiodicity (high clarity)', () => {
    const r = yin.estimate(steadyVowel(150, ANALYSIS_RATE, 0.3), 100);
    expect(r.aperiodicity).toBeLessThan(0.02);
  });

  it('rejects an inverted range', () => {
    expect(() => new Yin({ ...DEFAULT_YIN, sampleRate: 16000, minHz: 500, maxHz: 100 })).toThrow();
  });
});

describe('pitch track clean-up', () => {
  it('removes runs shorter than 3 frames', () => {
    const t = cleanPitchTrack(Float64Array.from([0, 200, 200, 0, 0, 150, 151, 152, 0]));
    expect(Array.from(t)).toEqual([0, 0, 0, 0, 0, 150, 151, 152, 0]);
  });

  it('fixes octave jumps up and down against the local median', () => {
    const raw = Float64Array.from({ length: 30 }, (_, i) => 120 + i * 0.5);
    raw[10] = raw[10]! * 2;
    raw[20] = raw[20]! / 2;
    const t = cleanPitchTrack(raw);
    expect(t[10]).toBeCloseTo(125, 9);
    expect(t[20]).toBeCloseTo(130, 9);
  });

  it('leaves monotonic glides exactly as they were', () => {
    const raw = Float64Array.from({ length: 40 }, (_, i) => 100 * 2 ** (i / 60));
    expect(Array.from(cleanPitchTrack(raw))).toEqual(Array.from(raw));
  });

  it('helpers', () => {
    expect(median3(3, 1, 2)).toBe(2);
    expect(median([5, 1, 3, 2])).toBe(2.5);
    expect(Number.isNaN(median([]))).toBe(true);
    expect(percentile([0, 10], 25)).toBe(2.5);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
    expect(parabolicVertex(1, 0, 1, 5)).toBe(5);
    expect(parabolicVertex(2, 0, 1, 5)).toBeCloseTo(5.1666666, 6);
    expect(parabolicVertex(0, 1, 0, 5)).toBe(5); // a maximum, not a minimum
    const runs: number[][] = [];
    forEachRun([0, 1, 1, 0, 2], (a, b) => runs.push([a, b]));
    expect(runs).toEqual([
      [1, 3],
      [4, 5],
    ]);
  });
});
