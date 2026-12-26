import { describe, expect, it } from 'vitest';
import { segment, speechThreshold, totalDuration } from '../../src/audio/segments';
import { findSyllableNuclei, prominence, smoothLevels } from '../../src/audio/syllables';

/** Frame levels from a list of [seconds, dB] runs at 10 ms per frame. */
function levels(...runs: Array<[number, number]>): Float64Array {
  const out: number[] = [];
  for (const [seconds, db] of runs) for (let i = 0; i < Math.round(seconds * 100); i++) out.push(db);
  return Float64Array.from(out);
}

describe('speech threshold', () => {
  it('sits 35 % of the way up from the background, within 12–35 dB of loud speech', () => {
    expect(speechThreshold(-60, -20)).toBeCloseTo(-46, 9);
    expect(speechThreshold(-120, -20)).toBe(-55); // studio silence: capped at 35 dB below
    expect(speechThreshold(-26, -20)).toBe(-32); // no real silence: at least 12 dB below
  });
});

describe('segmentation', () => {
  it('finds phrases and the pause between them to the frame', () => {
    const s = segment(levels([0.3, -70], [1.2, -20], [0.45, -70], [0.8, -22], [0.3, -70]));
    expect(s.phrases).toHaveLength(2);
    expect(s.phrases[0]!.start).toBeCloseTo(0.3, 9);
    expect(s.phrases[0]!.end).toBeCloseTo(1.5, 9);
    expect(s.pauses).toHaveLength(1);
    expect(s.pauses[0]!.start).toBeCloseTo(1.5, 9);
    expect(s.pauses[0]!.end).toBeCloseTo(1.95, 9);
    expect(totalDuration(s.pauses)).toBeCloseTo(0.45, 9);
  });

  it('does not call gaps shorter than 200 ms pauses, and leading/trailing silence never counts', () => {
    const s = segment(levels([0.5, -70], [0.5, -20], [0.15, -70], [0.5, -20], [1, -70]));
    expect(s.phrases).toHaveLength(1);
    expect(s.pauses).toHaveLength(0);
    expect(s.phrases[0]!.start).toBeCloseTo(0.5, 9);
  });

  it('treats clicks shorter than 50 ms as silence', () => {
    const s = segment(levels([0.5, -70], [0.03, -15], [0.5, -70], [1, -20], [0.5, -70]));
    expect(s.phrases).toHaveLength(1);
    expect(s.phrases[0]!.start).toBeCloseTo(1.03, 9);
  });

  it('uses hysteresis, so a level wobbling around the threshold does not chatter', () => {
    const wobble: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) wobble.push([0.01, i % 2 ? -44 : -47]);
    const s = segment(levels([0.4, -70], [0.5, -20], ...wobble, [0.5, -20], [0.4, -70]));
    // −47 dB is within 3 dB of the −46 dB threshold: it stays speech.
    expect(s.phrases).toHaveLength(1);
  });

  it('copes with an empty or silent track', () => {
    const s = segment(new Float64Array(0));
    expect(s.phrases).toHaveLength(0);
    expect(segment(levels([1, -140])).phrases).toHaveLength(0);
  });
});

describe('syllable nuclei', () => {
  it('counts one nucleus per voiced, prominent loudness peak', () => {
    // Three syllables: peaks at 0.15, 0.45, 0.75 s, with dips of 6 dB between.
    const n = 100;
    const lv = new Float64Array(n);
    for (let i = 0; i < n; i++) lv[i] = -30 + 6 * Math.cos((2 * Math.PI * (i - 15)) / 30);
    const voiced = new Float64Array(n).fill(120);
    const speech = new Uint8Array(n).fill(1);
    const peaks = findSyllableNuclei(lv, voiced, speech, -45);
    expect(peaks).toEqual([15, 45, 75]);
  });

  it('ignores unvoiced peaks (consonant bursts), shallow wiggles and quiet peaks', () => {
    const n = 60;
    const lv = new Float64Array(n);
    for (let i = 0; i < n; i++) lv[i] = -30 + 6 * Math.cos((2 * Math.PI * (i - 15)) / 30);
    const voiced = new Float64Array(n).fill(120);
    voiced.fill(0, 35, 55); // second peak unvoiced
    expect(findSyllableNuclei(lv, voiced, new Uint8Array(n).fill(1), -45)).toEqual([15]);
    const shallow = lv.map((_, i) => -30 + 0.5 * Math.cos((2 * Math.PI * i) / 10));
    expect(findSyllableNuclei(shallow, new Float64Array(n).fill(120), new Uint8Array(n).fill(1), -45)).toEqual([]);
    expect(findSyllableNuclei(lv, new Float64Array(n).fill(120), new Uint8Array(n).fill(1), -20)).toEqual([]);
  });

  it('prominence and smoothing behave', () => {
    expect(prominence(Float64Array.from([0, 5, 2, 8, 1]), 1)).toBe(3);
    expect(prominence(Float64Array.from([0, 5, 2, 8, 1]), 3)).toBe(7);
    const s = smoothLevels(Float64Array.from([0, 3, -Infinity, 3, 0]), 3);
    expect(s[2]).toBe(3);
    expect(s[0]).toBe(1.5);
  });
});
