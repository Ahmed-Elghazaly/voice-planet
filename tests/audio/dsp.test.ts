import { describe, expect, it } from 'vitest';
import { filter, highPass, kWeighting, magnitude } from '../../src/audio/biquad';
import { FFT, hann } from '../../src/audio/fft';
import { besselI0, CUTOFF, resample } from '../../src/audio/resample';
import { rms, sine } from '../signals';

describe('resampling', () => {
  it('besselI0 matches known values', () => {
    expect(besselI0(0)).toBe(1);
    expect(besselI0(1)).toBeCloseTo(1.2660658777520082, 14);
    expect(besselI0(8)).toBeCloseTo(427.56411572180474, 10);
  });

  it.each([
    [48000, 16000],
    [44100, 16000],
    [22050, 16000],
    [8000, 16000],
    [24000, 16000],
  ])('%i Hz → %i Hz keeps a 1 kHz tone exact in level and phase', (from, to) => {
    const input = sine(1000, from, 1, 0.5);
    const output = resample(input, from, to);
    expect(output.length).toBe(Math.round(input.length * (to / from)));
    const expected = sine(1000, to, 1, 0.5);
    // Ignore the edges, where the kernel runs off the signal.
    const a = Math.round(to * 0.1);
    const b = output.length - a;
    let worst = 0;
    for (let i = a; i < b; i++) worst = Math.max(worst, Math.abs(output[i]! - expected[i]!));
    expect(worst).toBeLessThan(2e-4); // better than −68 dB re the tone
    expect(rms(output, a, b) / rms(expected, a, b)).toBeCloseTo(1, 4);
  });

  it('removes content above the new Nyquist frequency (anti-aliasing)', () => {
    // 11 kHz cannot exist at 16 kHz; it would alias to 5 kHz without filtering.
    const output = resample(sine(11000, 48000, 1, 0.5), 48000, 16000);
    const level = rms(output, 1600, output.length - 1600) / (0.5 / Math.SQRT2);
    expect(20 * Math.log10(level)).toBeLessThan(-75);
  });

  const gainDb = (hz: number): number => {
    const output = resample(sine(hz, 48000, 1, 0.5), 48000, 16000);
    return 20 * Math.log10(rms(output, 1600, output.length - 1600) / (0.5 / Math.SQRT2));
  };

  it('is flat within ±0.001 dB up to 6.5 kHz, the top of the analysis band', () => {
    for (const hz of [100, 1000, 3000, 5000, 6500]) expect(Math.abs(gainDb(hz))).toBeLessThan(0.001);
  });

  it('has its −6 dB point at the cut-off and rejects everything that could alias by > 90 dB', () => {
    expect(gainDb(8000 * CUTOFF)).toBeCloseTo(-6.02, 1);
    for (const hz of [8500, 9000, 11000, 15000]) expect(gainDb(hz)).toBeLessThan(-90);
  });

  it('is a no-op copy at equal rates and rejects bad rates', () => {
    const x = Float64Array.from([1, 2, 3]);
    const y = resample(x, 16000, 16000);
    expect(Array.from(y)).toEqual([1, 2, 3]);
    expect(y).not.toBe(x);
    expect(() => resample(x, 0, 16000)).toThrow();
  });
});

describe('FFT', () => {
  it('finds a bin-centred sine at its bin with the right power', () => {
    const n = 512;
    const fft = new FFT(n);
    const x = sine((16000 * 40) / n, 16000, n / 16000, 1);
    const p = fft.powerSpectrum(x);
    let best = 0;
    for (let k = 1; k < p.length; k++) if (p[k]! > p[best]!) best = k;
    expect(best).toBe(40);
    expect(p[40]).toBeCloseTo((n / 2) ** 2, 6);
    expect(p[41]).toBeLessThan(1e-12 * p[40]!);
  });

  it('matches a direct DFT', () => {
    const n = 64;
    const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 5) * 0.01);
    const p = new FFT(n).powerSpectrum(x);
    for (let k = 0; k <= n / 2; k++) {
      let re = 0;
      let im = 0;
      for (let t = 0; t < n; t++) {
        re += x[t]! * Math.cos((2 * Math.PI * k * t) / n);
        im -= x[t]! * Math.sin((2 * Math.PI * k * t) / n);
      }
      expect(p[k]).toBeCloseTo(re * re + im * im, 9);
    }
  });

  it('rejects sizes that are not powers of two; Hann is periodic', () => {
    expect(() => new FFT(100)).toThrow();
    const w = hann(8);
    expect(w[0]).toBe(0);
    expect(w[4]).toBeCloseTo(1, 15);
    expect(w[2]).toBeCloseTo(0.5, 15);
  });
});

describe('filters', () => {
  it('K-weighting at 48 kHz reproduces the coefficients in ITU-R BS.1770-4', () => {
    const [shelf, hp] = kWeighting(48000);
    expect(shelf.b0).toBeCloseTo(1.53512485958697, 12);
    expect(shelf.b1).toBeCloseTo(-2.69169618940638, 12);
    expect(shelf.b2).toBeCloseTo(1.19839281085285, 12);
    expect(shelf.a1).toBeCloseTo(-1.69065929318241, 12);
    expect(shelf.a2).toBeCloseTo(0.73248077421585, 12);
    expect([hp.b0, hp.b1, hp.b2]).toEqual([1, -2, 1]);
    expect(kWeighting(16000)[1].b0).not.toBe(1);
    expect(hp.a1).toBeCloseTo(-1.99004745483398, 12);
    expect(hp.a2).toBeCloseTo(0.99007225036621, 12);
  });

  it('K-weighting has the same response at 16 kHz as at 48 kHz in the speech band', () => {
    for (const f of [20, 50, 100, 500, 997, 2000, 4000, 6000]) {
      const at48 = kWeighting(48000).reduce((g, c) => g * magnitude(c, f, 48000), 1);
      const at16 = kWeighting(16000).reduce((g, c) => g * magnitude(c, f, 16000), 1);
      expect(Math.abs(20 * Math.log10(at16 / at48))).toBeLessThan(0.06);
    }
  });

  it('the high-pass is −3 dB at its cut-off and passes speech', () => {
    const hp = highPass(70, 16000);
    expect(20 * Math.log10(magnitude(hp, 70, 16000))).toBeCloseTo(-3.0103, 3);
    expect(magnitude(hp, 1000, 16000)).toBeCloseTo(1, 3);
    expect(magnitude(hp, 10, 16000)).toBeLessThan(0.03);
    const y = filter(sine(1000, 16000, 0.5), hp);
    expect(rms(y, 4000) / rms(sine(1000, 16000, 0.5), 4000)).toBeCloseTo(1, 2);
  });
});
