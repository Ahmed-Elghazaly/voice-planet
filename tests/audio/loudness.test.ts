import { describe, expect, it } from 'vitest';
import { dbToAmplitude, lufsOf, measureLoudness } from '../../src/audio/loudness';
import { concat, silence, sine } from '../signals';

/** A 1 kHz sine whose peak is `db` dBFS. */
const tone = (db: number, seconds: number, rate = 16000): Float64Array => sine(1000, rate, seconds, dbToAmplitude(db));

describe('BS.1770-4 integrated loudness', () => {
  it('a 0 dBFS 997 Hz sine in one channel reads −3.01 LUFS (the standard’s calibration point)', () => {
    for (const rate of [48000, 16000]) {
      const r = measureLoudness(sine(997, rate, 5, 1), rate);
      expect(r.integrated).toBeCloseTo(-3.01, 1);
    }
  });

  it('follows the level exactly: −20 dBFS reads 20 LU lower', () => {
    const a = measureLoudness(tone(0, 3), 16000).integrated;
    const b = measureLoudness(tone(-20, 3), 16000).integrated;
    expect(a - b).toBeCloseTo(20, 6);
  });

  it('relative gate, after EBU Tech 3341 test 3 (mono): −36/−23/−36 dB tones read as the −23 dB part', () => {
    // EBU's −23 LUFS stereo signal is a −23 dBFS tone in two channels; in one
    // channel the same tone measures 3.01 LU lower, so the target shifts by that.
    const signal = concat(tone(-36, 10), tone(-23, 60), tone(-36, 10));
    const r = measureLoudness(signal, 16000);
    expect(r.integrated).toBeCloseTo(-23 - 3.01 + 0.0, 0);
    expect(Math.abs(r.integrated - measureLoudness(tone(-23, 60), 16000).integrated)).toBeLessThan(0.1);
  });

  it('absolute gate: however much silence surrounds a tone, the result is the same', () => {
    const short = measureLoudness(concat(silence(16000, 1), tone(-20, 4), silence(16000, 1)), 16000).integrated;
    const long = measureLoudness(concat(silence(16000, 20), tone(-20, 4), silence(16000, 20)), 16000).integrated;
    expect(long).toBeCloseTo(short, 10);
    // Only the blocks that straddle the edges count, and they sit within 0.5 LU.
    expect(Math.abs(long - measureLoudness(tone(-20, 4), 16000).integrated)).toBeLessThan(0.5);
  });

  it('reports −Infinity for silence and measures clips shorter than one block', () => {
    expect(measureLoudness(silence(16000, 2), 16000).integrated).toBe(-Infinity);
    const short = measureLoudness(tone(0, 0.2), 16000);
    expect(short.momentary.length).toBe(1);
    expect(short.integrated).toBeGreaterThan(-4);
    expect(measureLoudness(silence(16000, 0.1), 16000).integrated).toBe(-Infinity);
    expect(lufsOf(0)).toBe(-Infinity);
  });

  it('momentary blocks are 400 ms long every 100 ms', () => {
    const r = measureLoudness(tone(-10, 2), 16000);
    expect(r.momentary.length).toBe(17);
    expect(r.blockStarts[1]).toBeCloseTo(0.1, 12);
  });
});
