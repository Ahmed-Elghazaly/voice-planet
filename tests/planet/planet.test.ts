import { describe, expect, it } from 'vitest';
import { analyzeClip } from '../../src/audio/analyze';
import { DEMO_SENTENCES, DEMO_VOICES, speak } from '../../src/demo/voice';
import { growWorld } from '../../src/app/pipeline';
import {
  clampRgb,
  decodeSrgb,
  encodeSrgb,
  labToLinear,
  linearToLab,
  mixLab,
  oklch,
  toHex,
} from '../../src/planet/color';
import { generatePlanet, LAND_RELIEF, SEA_DEPTH, vertexNormals } from '../../src/planet/generate';
import { buildIcosphere, vertexCount, weightedQuantile } from '../../src/planet/icosphere';
import { planetName } from '../../src/planet/names';
import { fbm, noise3, ridged } from '../../src/planet/noise';
import { hueName, landHueFor, noteName, trackDirection, voiceToTraits } from '../../src/planet/traits';

const world = (text: string, voice = 0, level = 5) => growWorld(speak(text, DEMO_VOICES[voice]!).clip, { level });

describe('icosphere', () => {
  it.each([0, 1, 3, 5])('level %i has 10·4ⁿ+2 unit vertices whose areas sum to 1', (level) => {
    const s = buildIcosphere(level);
    expect(s.positions.length / 3).toBe(vertexCount(level));
    expect(s.indices.length / 3).toBe(20 * 4 ** level);
    let sum = 0;
    for (let i = 0; i < s.areas.length; i++) sum += s.areas[i]!;
    expect(sum).toBeCloseTo(1, 12);
    for (let i = 0; i < s.positions.length; i += 3) {
      expect(Math.hypot(s.positions[i]!, s.positions[i + 1]!, s.positions[i + 2]!)).toBeCloseTo(1, 12);
    }
  });

  it('winds every triangle outwards', () => {
    const s = buildIcosphere(2);
    for (let i = 0; i < s.indices.length; i += 3) {
      const [a, b, c] = [s.indices[i]! * 3, s.indices[i + 1]! * 3, s.indices[i + 2]! * 3];
      const p = (k: number): number[] => [s.positions[k]!, s.positions[k + 1]!, s.positions[k + 2]!];
      const [pa, pb, pc] = [p(a), p(b), p(c)];
      const u = pb.map((v, k) => v - pa[k]!);
      const v = pc.map((x, k) => x - pa[k]!);
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      expect(n[0]! * pa[0]! + n[1]! * pa[1]! + n[2]! * pa[2]!).toBeGreaterThan(0);
    }
  });

  it('rejects silly levels; weighted quantiles split area exactly', () => {
    expect(() => buildIcosphere(9)).toThrow();
    const values = Float64Array.from([4, 1, 3, 2]);
    const weights = Float64Array.from([0.25, 0.25, 0.25, 0.25]);
    expect(weightedQuantile(values, weights, 0.5)).toBe(2.5);
    expect(weightedQuantile(values, weights, 0)).toBe(1.5);
    expect(weightedQuantile(values, weights, 1)).toBe(4);
  });
});

describe('noise', () => {
  it('is deterministic, seed-dependent and bounded', () => {
    expect(noise3(1, 0.3, 0.7, 0.1)).toBe(noise3(1, 0.3, 0.7, 0.1));
    expect(noise3(1, 0.3, 0.7, 0.1)).not.toBe(noise3(2, 0.3, 0.7, 0.1));
    expect(noise3(5, 2, 3, 4)).toBe(0); // zero on the lattice
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < 4000; i++) {
      const v = fbm(9, i * 0.137, i * 0.071, i * 0.019, 5);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      const r = ridged(9, i * 0.1, i * 0.2, i * 0.3, 4);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
    }
    expect(lo).toBeGreaterThan(-1.2);
    expect(hi).toBeLessThan(1.2);
    expect(hi - lo).toBeGreaterThan(0.8);
  });
});

describe('colour', () => {
  it('round-trips OKLab and matches its reference white and sRGB encoding', () => {
    const white = linearToLab([1, 1, 1]);
    expect(white[0]).toBeCloseTo(1, 4);
    expect(Math.abs(white[1])).toBeLessThan(1e-4);
    const lab = oklch(0.6, 0.1, 140);
    const back = linearToLab(labToLinear(lab));
    lab.forEach((v, i) => {
      expect(back[i]).toBeCloseTo(v, 7);
    }); // the published matrices have 10 digits
    expect(encodeSrgb(decodeSrgb(0.5))).toBeCloseTo(0.5, 12);
    expect(toHex([1, 0, 0])).toBe('#ff0000');
    expect(toHex([2, -1, 0.2158605])).toBe('#ff0080');
    expect(clampRgb([2, -1, 0.5])).toEqual([1, 0, 0.5]);
    expect(mixLab([0, 0, 0], [1, 1, 1], 0.25)).toEqual([0.25, 0.25, 0.25]);
  });
});

describe('voice → traits', () => {
  const a = analyzeClip(speak('Hello there, stranger. How are you today?', DEMO_VOICES[1]!).clip);
  const t = voiceToTraits(a);

  it('oceans cover 10 % plus twice the time spent pausing', () => {
    expect(t.oceanShare).toBeCloseTo(0.1 + 2 * a.pauseRatio, 12);
  });

  it('one basin per pause, together 80 % of the ocean, each sized by its pause', () => {
    expect(t.basins).toHaveLength(a.pauses.length);
    const area = t.basins.reduce((s, b) => s + (Math.PI * b.radius * b.radius) / (4 * Math.PI), 0);
    expect(area).toBeCloseTo(0.8 * t.oceanShare, 9);
    const [b0, b1] = t.basins;
    expect(b0!.radius / b1!.radius).toBeCloseTo(Math.sqrt(b0!.seconds / b1!.seconds), 9);
  });

  it('a moon for every phrase after the first; rings for a question', () => {
    expect(t.moons).toHaveLength(a.phrases.length - 1);
    expect(a.finalRise).toBeGreaterThan(3);
    expect(t.rings).not.toBeNull();
    const statement = voiceToTraits(analyzeClip(speak('This is my planet.', DEMO_VOICES[1]!).clip));
    expect(statement.rings).toBeNull();
    expect(statement.moons).toHaveLength(0);
  });

  it('mountain knots follow the pitch: the highest knot is at the highest pitch', () => {
    const top = t.track.reduce((best, k) => (k.height > best.height ? k : best));
    const span = a.speechEnd - a.speechStart;
    const time = a.speechStart + top.u * span;
    const frame = Math.round(time / a.hop);
    const nearby = Array.from(a.frames.pitch.slice(Math.max(0, frame - 2), frame + 3)).filter((f) => f > 0);
    expect(Math.max(...nearby)).toBeGreaterThan(a.pitch!.p90Hz * 0.97);
  });

  it('knots lie on the unit sphere along the track, in time order', () => {
    for (let i = 1; i < t.track.length; i++) expect(t.track[i]!.u).toBeGreaterThanOrEqual(t.track[i - 1]!.u);
    for (const k of t.track) expect(Math.hypot(...k.dir)).toBeCloseTo(1, 12);
    expect(trackDirection(0.5, 7)).toEqual(trackDirection(0.5, 7));
  });

  it('explains every trait in plain words', () => {
    expect(t.facts.map((f) => f.id)).toEqual([
      'ocean',
      'peak',
      'relief',
      'land',
      'ice',
      'clouds',
      'air',
      'detail',
      'moons',
      'rings',
      'day',
    ]);
    for (const f of t.facts) expect(f.because.length).toBeGreaterThan(20);
  });

  it('helpers', () => {
    expect(noteName(440)).toBe('A4');
    expect(noteName(261.63)).toBe('C4');
    expect(noteName(27.5)).toBe('A0');
    expect(landHueFor(0)).toBe(30);
    expect(landHueFor(0.6)).toBe(160);
    expect(landHueFor(1)).toBe(350);
    for (let u = 0; u <= 1; u += 0.01) {
      const h = landHueFor(u);
      expect(h < 165 || h >= 290).toBe(true); // never the colour of the sea
    }
    expect(['Rust red', 'Amber', 'Ochre', 'Olive', 'Green', 'Jade', 'Teal', 'Blue', 'Violet', 'Rose']).toEqual(
      [40, 60, 90, 120, 150, 180, 210, 240, 300, 330].map(hueName),
    );
    expect(planetName(1)).toBe(planetName(1));
    expect(new Set(Array.from({ length: 50 }, (_, i) => planetName(i))).size).toBeGreaterThan(45);
  });
});

describe('planet mesh', () => {
  const w = world(DEMO_SENTENCES[0]!, 0, 6);
  const m = w.mesh;

  it('oceans cover exactly the share the pauses asked for', () => {
    expect(Math.abs(m.oceanCoverage - w.traits.oceanShare)).toBeLessThan(2 / m.vertexCount);
  });

  it('heights span −1 … 1 and radii stay within the relief limits', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < m.vertexCount; i++) {
      lo = Math.min(lo, m.heights[i]!);
      hi = Math.max(hi, m.heights[i]!);
      const r = Math.hypot(m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!);
      expect(r).toBeGreaterThanOrEqual(1 - SEA_DEPTH - 1e-6);
      expect(r).toBeLessThanOrEqual(1 + LAND_RELIEF + 1e-6);
      expect(m.birth[i]).toBeGreaterThanOrEqual(0);
      expect(m.birth[i]).toBeLessThanOrEqual(1);
      for (let c = 0; c < 3; c++) {
        expect(m.colors[i * 3 + c]).toBeGreaterThanOrEqual(0);
        expect(m.colors[i * 3 + c]).toBeLessThanOrEqual(1);
      }
    }
    expect(lo).toBe(-1);
    expect(hi).toBe(1);
  });

  it('the sea floor is where the pauses were: basin centres are under water', () => {
    for (const b of w.traits.basins) {
      let best = 0;
      let bestDot = -2;
      for (let i = 0; i < m.vertexCount; i++) {
        const d =
          m.positions[i * 3]! * b.dir[0] + m.positions[i * 3 + 1]! * b.dir[1] + m.positions[i * 3 + 2]! * b.dir[2];
        if (d > bestDot) {
          bestDot = d;
          best = i;
        }
      }
      expect(m.heights[best]).toBeLessThan(0);
    }
  });

  it('normals are unit length and point outwards', () => {
    for (let i = 0; i < m.vertexCount; i += 97) {
      const n = [m.normals[i * 3]!, m.normals[i * 3 + 1]!, m.normals[i * 3 + 2]!];
      expect(Math.hypot(...n)).toBeCloseTo(1, 5);
      expect(
        n[0]! * m.positions[i * 3]! + n[1]! * m.positions[i * 3 + 1]! + n[2]! * m.positions[i * 3 + 2]!,
      ).toBeGreaterThan(0);
    }
    expect(vertexNormals(Float32Array.of(0, 0, 0), new Uint32Array(0))[0]).toBe(0);
  });

  it('is deterministic down to the byte', () => {
    const again = generatePlanet(w.traits, 6);
    expect(again.code).toBe(m.code);
    expect(Buffer.from(again.positions.buffer).equals(Buffer.from(m.positions.buffer))).toBe(true);
  });

  it('matches the recorded fingerprints (catches any change in the maths)', () => {
    // If one of these changes, every saved recording grows a different planet.
    expect(w.analysis.fingerprint).toBe('40f851e1c66ec97e');
    expect(m.code).toBe('4a6ad797b9a6eae1');
  });

  it('different voices grow different planets', () => {
    const other = world(DEMO_SENTENCES[0]!, 1, 4);
    expect(other.mesh.code).not.toBe(world(DEMO_SENTENCES[0]!, 0, 4).mesh.code);
    expect(other.traits.landHue).not.toBe(w.traits.landHue);
  });
});
