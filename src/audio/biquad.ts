import { cos, PI, pow, sin } from '../math/detmath';

/** Second-order IIR filter coefficients, normalised so a0 = 1. */
export interface Biquad {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

function tan(x: number): number {
  return sin(x) / cos(x);
}

/**
 * The two stages of the ITU-R BS.1770 "K" frequency weighting, derived for any
 * sample rate by the bilinear transform of the analogue prototype. At 48 kHz
 * these reproduce the coefficients printed in BS.1770-4 Table 1 and 2.
 *
 * Prototype parameters as published by Brecht De Man ("Evaluation of
 * implementations of the EBU R128 loudness measurement", AES 2018) and used
 * by pyloudnorm.
 */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  // Stage 1: high shelf, about +4 dB above ~1.7 kHz (the head's acoustic effect).
  const g = 3.999843853973347;
  const f0 = 1681.974450955533;
  const q = 0.7071752369554196;
  const k = tan((PI * f0) / sampleRate);
  const vh = pow(10, g / 20);
  const vb = pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  const shelf: Biquad = {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
  // Stage 2: the "RLB" high-pass at ~38 Hz. The standard's numerator is
  // [1, −2, 1], which gives a pass-band gain of 4 / (1 − a1 + a2): +0.043 dB
  // at 48 kHz but more at lower rates. Scaling the numerator to the 48 kHz
  // pass-band gain keeps the response (and so the −0.691 dB calibration)
  // the same at every rate, and leaves the 48 kHz coefficients untouched.
  const rlb = (rate: number): { a1: number; a2: number } => {
    const k1 = tan((PI * 38.13547087602444) / rate);
    const q1 = 0.5003270373238773;
    const d = 1 + k1 / q1 + k1 * k1;
    return { a1: (2 * (k1 * k1 - 1)) / d, a2: (1 - k1 / q1 + k1 * k1) / d };
  };
  const here = rlb(sampleRate);
  const reference = rlb(48000);
  const scale = sampleRate === 48000 ? 1 : (1 - here.a1 + here.a2) / (1 - reference.a1 + reference.a2);
  const highPass: Biquad = { b0: scale, b1: -2 * scale, b2: scale, a1: here.a1, a2: here.a2 };
  return [shelf, highPass];
}

/** Butterworth (Q = 1/√2) high-pass by the bilinear transform with pre-warping. */
export function highPass(cutoff: number, sampleRate: number): Biquad {
  const k = tan((PI * cutoff) / sampleRate);
  const q = 0.7071067811865476;
  const norm = 1 / (1 + k / q + k * k);
  return {
    b0: norm,
    b1: -2 * norm,
    b2: norm,
    a1: 2 * (k * k - 1) * norm,
    a2: (1 - k / q + k * k) * norm,
  };
}

/** Run a biquad over a signal (direct form I, double precision). */
export function filter(input: Float64Array, c: Biquad): Float64Array {
  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i]!;
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** Magnitude response |H(e^{jω})| at `frequency` Hz. */
export function magnitude(c: Biquad, frequency: number, sampleRate: number): number {
  const w = (2 * PI * frequency) / sampleRate;
  const c1 = cos(w);
  const s1 = sin(w);
  const c2 = cos(2 * w);
  const s2 = sin(2 * w);
  const nr = c.b0 + c.b1 * c1 + c.b2 * c2;
  const ni = -(c.b1 * s1 + c.b2 * s2);
  const dr = 1 + c.a1 * c1 + c.a2 * c2;
  const di = -(c.a1 * s1 + c.a2 * s2);
  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}
