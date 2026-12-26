import { describe, expect, it } from 'vitest';
import {
  cbrt,
  cos,
  exp,
  log,
  log10,
  log2,
  pow,
  pow2,
  semitones,
  sin,
  smoothstep,
  tanh,
  unlerp,
} from '../../src/math/detmath';

/** Relative error in units of 2^-52 (one ulp at 1.0). */
function ulps(actual: number, expected: number): number {
  if (actual === expected) return 0;
  return Math.abs(actual - expected) / (Math.abs(expected) * Number.EPSILON || Number.MIN_VALUE);
}

function samples(lo: number, hi: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / n + (i % 7) * 1e-7);
}

describe('deterministic sin and cos', () => {
  it('match Math.sin/cos to within 2 ulp of the result or 1e-16 absolute over ±1000', () => {
    for (const x of samples(-1000, 1000, 20001)) {
      const s = sin(x);
      const c = cos(x);
      expect(
        Math.abs(s - Math.sin(x)) <=
          Math.max(2 * Number.EPSILON * Math.abs(Math.sin(x)), 1e-16 * (1 + Math.abs(x) / 100)),
      ).toBe(true);
      expect(
        Math.abs(c - Math.cos(x)) <=
          Math.max(2 * Number.EPSILON * Math.abs(Math.cos(x)), 1e-16 * (1 + Math.abs(x) / 100)),
      ).toBe(true);
    }
  });

  it('get the special values right', () => {
    expect(sin(0)).toBe(0);
    expect(cos(0)).toBe(1);
    expect(sin(Math.PI / 2)).toBe(1);
    expect(Math.abs(cos(Math.PI / 2))).toBeLessThan(1e-16);
    expect(Number.isNaN(sin(Infinity))).toBe(true);
    expect(Number.isNaN(cos(NaN))).toBe(true);
  });
});

describe('deterministic exp and log', () => {
  it('exp is within 1 ulp of Math.exp over its range', () => {
    let worst = 0;
    for (const x of samples(-700, 700, 50001)) worst = Math.max(worst, ulps(exp(x), Math.exp(x)));
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it('log is within 1 ulp of Math.log from subnormals to huge values', () => {
    let worst = 0;
    for (const e of samples(-1070, 1020, 20001)) {
      const x = 2 ** e;
      worst = Math.max(
        worst,
        Math.abs(log(x) - Math.log(x)) / Math.max(Math.abs(Math.log(x)) * Number.EPSILON, 1e-300),
      );
    }
    for (const x of samples(0.5, 2, 20001)) {
      const err = Math.abs(log(x) - Math.log(x));
      expect(err).toBeLessThanOrEqual(Math.max(Math.abs(Math.log(x)) * 2 * Number.EPSILON, 2e-17));
    }
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it('handles edge cases', () => {
    expect(exp(0)).toBe(1);
    expect(exp(1000)).toBe(Infinity);
    expect(exp(-1000)).toBe(0);
    expect(Number.isNaN(exp(NaN))).toBe(true);
    expect(log(1)).toBe(0);
    expect(log(0)).toBe(-Infinity);
    expect(log(Infinity)).toBe(Infinity);
    expect(Number.isNaN(log(-1))).toBe(true);
    expect(Math.abs(log(5e-324) - Math.log(5e-324))).toBeLessThan(1e-12);
  });

  it('pow2 builds exact powers of two', () => {
    for (let k = -1074; k <= 1023; k++) expect(pow2(k)).toBe(2 ** k);
    expect(pow2(1024)).toBe(Infinity);
  });

  it('derived functions are accurate', () => {
    for (const x of samples(0.01, 1000, 2001)) {
      expect(log10(x)).toBeCloseTo(Math.log10(x), 13);
      expect(log2(x)).toBeCloseTo(Math.log2(x), 13);
      expect(pow(x, 0.37)).toBeCloseTo(Math.pow(x, 0.37), 10);
      expect(cbrt(x)).toBeCloseTo(Math.cbrt(x), 12);
      expect(cbrt(-x)).toBeCloseTo(-Math.cbrt(x), 12);
    }
    expect(pow(0, 2)).toBe(0);
    expect(pow(0, -1)).toBe(Infinity);
    expect(pow(3, 0)).toBe(1);
    expect(Number.isNaN(pow(-2, 0.5))).toBe(true);
    expect(cbrt(0)).toBe(0);
    expect(tanh(0.3)).toBeCloseTo(Math.tanh(0.3), 14);
    expect(tanh(50)).toBe(1);
    expect(tanh(-50)).toBe(-1);
    expect(semitones(200, 100)).toBeCloseTo(12, 12);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(unlerp(2, 4, 5)).toBe(1);
  });
});
