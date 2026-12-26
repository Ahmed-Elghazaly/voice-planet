/**
 * Deterministic elementary functions.
 *
 * ECMAScript leaves `Math.sin`, `Math.exp`, `Math.log`, `Math.pow` and friends
 * "implementation-approximated", so two browsers (or two versions of one) may
 * disagree in the last bit. That is harmless for drawing, but Worldsong
 * promises that the same recording always grows the same planet, down to the
 * bytes of the exported model. So every number that feeds the analysis or the
 * planet's geometry is computed here, from `+ − × ÷`, `Math.round`,
 * `Math.floor`, `Math.sqrt` and bit manipulation only. IEEE 754 defines those
 * exactly (and JavaScript never fuses a multiply-add), so the results are
 * identical everywhere.
 *
 * The polynomials and constants are those of FDLIBM (Sun Microsystems, 1993),
 * whose results are within one unit in the last place of the true value.
 * See THIRD_PARTY_NOTICES.md.
 */

const view = new DataView(new ArrayBuffer(8));

/** IEEE 754 binary exponent field (biased) and the bits needed to rebuild x. */
function highWord(x: number): number {
  view.setFloat64(0, x);
  return view.getUint32(0);
}

function withHighWord(x: number, high: number): number {
  view.setFloat64(0, x);
  view.setUint32(0, high >>> 0);
  return view.getFloat64(0);
}

/** Exact 2^k for integer k in the normal range, built from the bit pattern. */
export function pow2(k: number): number {
  if (k > 1023) return Infinity;
  if (k < -1022) {
    // Subnormal: two exact steps keep the result exact where representable.
    return pow2(k + 1022) * pow2(-1022);
  }
  view.setUint32(0, ((k + 1023) << 20) >>> 0);
  view.setUint32(4, 0);
  return view.getFloat64(0);
}

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;

// --- sin / cos -------------------------------------------------------------

const INV_PIO2 = 6.36619772367581382433e-1;
const PIO2_1 = 1.57079632673412561417; // first 33 bits of π/2
const PIO2_2 = 6.0771005063039659766e-11; // next 33 bits
const PIO2_3 = 2.0222662487111664558e-21; // next 33 bits

const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.0875723212981748279e-9;
const C6 = -1.13596475577881948265e-11;

function kernelSin(x: number): number {
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  return x + v * (S1 + z * r);
}

function kernelCos(x: number): number {
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  const hz = 0.5 * z;
  const w = 1 - hz;
  return w + (1 - w - hz + z * r);
}

/**
 * Reduce x to r in [−π/4, π/4] with x = r + n·π/2. Accurate to about 1e-16
 * absolute for |x| < 2^20, far beyond any angle this app uses.
 */
function reduce(x: number): [number, number] {
  const n = Math.round(x * INV_PIO2);
  let r = x - n * PIO2_1;
  r -= n * PIO2_2;
  r -= n * PIO2_3;
  return [r, n & 3];
}

export function sin(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  if (Math.abs(x) <= 0.7853981633974483) return kernelSin(x);
  const [r, q] = reduce(x);
  switch (q) {
    case 0:
      return kernelSin(r);
    case 1:
      return kernelCos(r);
    case 2:
      return -kernelSin(r);
    default:
      return -kernelCos(r);
  }
}

export function cos(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  if (Math.abs(x) <= 0.7853981633974483) return kernelCos(x);
  const [r, q] = reduce(x);
  switch (q) {
    case 0:
      return kernelCos(r);
    case 1:
      return -kernelSin(r);
    case 2:
      return -kernelCos(r);
    default:
      return kernelSin(r);
  }
}

// --- exp -------------------------------------------------------------------

const LN2_HI = 6.9314718036912381649e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.442695040888963387;
const P1 = 1.66666666666666019037e-1;
const P2 = -2.77777777770155933842e-3;
const P3 = 6.61375632143793436117e-5;
const P4 = -1.6533902205465251539e-6;
const P5 = 4.13813679705723846039e-8;

export function exp(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  if (Math.abs(x) < 3.725290298461914e-9) return 1 + x;
  const k = Math.round(x * INV_LN2);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const y = 1 - (lo - (r * c) / (2 - c) - hi);
  if (k >= -1021 && k <= 1023) return y * pow2(k);
  // Near the ends of the range, scale in two exact steps.
  return k > 0 ? y * pow2(k - 1) * 2 : y * pow2(k + 1000) * pow2(-1000);
}

// --- log -------------------------------------------------------------------

const LG1 = 6.66666666666673513e-1;
const LG2 = 3.999999999940941908e-1;
const LG3 = 2.857142874366239149e-1;
const LG4 = 2.222219843214978396e-1;
const LG5 = 1.818357216161805012e-1;
const LG6 = 1.531383769920937332e-1;
const LG7 = 1.479819860511658591e-1;
const TWO54 = 1.8014398509481984e16;

/** Natural logarithm. */
export function log(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let k = 0;
  if (x < 2.2250738585072014e-308) {
    // Subnormal: scale up exactly first.
    k -= 54;
    x *= TWO54;
  }
  let hx = highWord(x);
  k += (hx >>> 20) - 1023;
  hx &= 0x000fffff;
  // Normalise the mantissa into [√2/2, √2).
  const i = (hx + 0x95f64) & 0x100000;
  const m = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >>> 20;
  const f = m - 1;
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  const hfsq = 0.5 * f * f;
  return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
}

export const LN10 = 2.302585092994046;

export function log10(x: number): number {
  return log(x) / LN10;
}

export function log2(x: number): number {
  return log(x) / 0.6931471805599453;
}

/** x^y for x > 0 (and x = 0 with y > 0), via exp(y·ln x). */
export function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return NaN;
  if (x === 1) return 1;
  return exp(y * log(x));
}

/** Real cube root, sign-preserving, refined by one Newton step. */
export function cbrt(x: number): number {
  if (x === 0 || !Number.isFinite(x)) return x;
  const a = Math.abs(x);
  let y = exp(log(a) / 3);
  y -= (y * y * y - a) / (3 * y * y);
  return x < 0 ? -y : y;
}

/** tanh(x), computed from exp. */
export function tanh(x: number): number {
  if (x > 20) return 1;
  if (x < -20) return -1;
  const e = exp(2 * x);
  return (e - 1) / (e + 1);
}

// --- small helpers that are exact anyway ----------------------------------

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite smoothstep of x between edges a and b. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Map x from [a, b] to [0, 1], clamped. */
export function unlerp(a: number, b: number, x: number): number {
  return clamp((x - a) / (b - a), 0, 1);
}

/** Frequency in Hz to semitones relative to `refHz`. */
export function semitones(hz: number, refHz: number): number {
  return 12 * log2(hz / refHz);
}
