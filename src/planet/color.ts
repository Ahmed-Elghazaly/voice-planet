import { cbrt, cos, pow, sin } from '../math/detmath';

/**
 * Colour mixing in OKLab (Björn Ottosson, 2020), a perceptual colour space:
 * equal steps look like equal changes, so blends between biomes stay vivid
 * instead of turning muddy as they do in RGB. Hues are given in degrees of
 * OKLCh. Output is linear-light sRGB, which is what WebGL lighting expects.
 */

export type Rgb = readonly [number, number, number];
export type Lab = readonly [number, number, number];

export function oklch(l: number, c: number, hueDegrees: number): Lab {
  const h = (hueDegrees * Math.PI) / 180;
  return [l, c * cos(h), c * sin(h)];
}

/** OKLab → linear sRGB (may fall outside 0..1; see {@link clampRgb}). */
export function labToLinear([l, a, b]: Lab): Rgb {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ * l_ * l_;
  const M = m_ * m_ * m_;
  const S = s_ * s_ * s_;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

/** Linear sRGB → OKLab. */
export function linearToLab([r, g, b]: Rgb): Lab {
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function mixLab(a: Lab, b: Lab, t: number): Lab {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function clampRgb([r, g, b]: Rgb): Rgb {
  const c = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
  return [c(r), c(g), c(b)];
}

/** sRGB transfer curve (IEC 61966-2-1): linear → display-encoded. */
export function encodeSrgb(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1 / 2.4) - 0.055;
}

export function decodeSrgb(x: number): number {
  return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4);
}

/** A display colour as #rrggbb, from linear sRGB. */
export function toHex(rgb: Rgb): string {
  return (
    '#' +
    clampRgb(rgb)
      .map((v) =>
        Math.round(encodeSrgb(v) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
