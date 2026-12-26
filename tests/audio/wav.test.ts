import { describe, expect, it } from 'vitest';
import {
  clipDuration,
  clipFingerprint,
  clipFromChannels,
  clipPeak,
  clipToFloat,
  MAX_SECONDS,
  toInt16,
} from '../../src/audio/clip';
import { decodeWav, encodeWav, looksLikeWav, WavError } from '../../src/audio/wav';

/** Build a WAV by hand. */
function wav(opts: {
  format?: number;
  channels?: number;
  rate?: number;
  bits?: number;
  frames: number[][];
  extensible?: boolean;
  extra?: boolean;
  streaming?: boolean;
}): ArrayBuffer {
  const channels = opts.channels ?? 1;
  const bits = opts.bits ?? 16;
  const rate = opts.rate ?? 16000;
  const bytes = bits / 8;
  const dataSize = opts.frames.length * channels * bytes;
  const fmtSize = opts.extensible ? 40 : 16;
  const extra = opts.extra ? 10 : 0; // an odd-sized junk chunk, padded
  const buf = new ArrayBuffer(12 + 8 + fmtSize + (extra ? 8 + extra + 1 : 0) + 8 + dataSize);
  const v = new DataView(buf);
  const s = (o: number, t: string): void => {
    for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i));
  };
  s(0, 'RIFF');
  v.setUint32(4, buf.byteLength - 8, true);
  s(8, 'WAVE');
  let o = 12;
  if (extra) {
    s(o, 'LIST');
    v.setUint32(o + 4, 9, true);
    o += 8 + 10;
  }
  s(o, 'fmt ');
  v.setUint32(o + 4, fmtSize, true);
  v.setUint16(o + 8, opts.extensible ? 0xfffe : (opts.format ?? 1), true);
  v.setUint16(o + 10, channels, true);
  v.setUint32(o + 12, rate, true);
  v.setUint32(o + 16, rate * channels * bytes, true);
  v.setUint16(o + 20, channels * bytes, true);
  v.setUint16(o + 22, bits, true);
  if (opts.extensible) {
    v.setUint16(o + 24, 22, true);
    v.setUint16(o + 32, opts.format ?? 1, true);
  }
  o += 8 + fmtSize;
  s(o, 'data');
  v.setUint32(o + 4, opts.streaming ? 0xffffffff : dataSize, true);
  o += 8;
  for (const frame of opts.frames) {
    for (const x of frame) {
      if (opts.format === 3) {
        if (bits === 32) v.setFloat32(o, x, true);
        else v.setFloat64(o, x, true);
      } else if (bits === 8) v.setUint8(o, x);
      else if (bits === 16) v.setInt16(o, x, true);
      else if (bits === 24) {
        v.setUint8(o, x & 0xff);
        v.setUint8(o + 1, (x >> 8) & 0xff);
        v.setInt8(o + 2, x >> 16);
      } else v.setInt32(o, x, true);
      o += bytes;
    }
  }
  return buf;
}

describe('WAV reading', () => {
  it('reads 16-bit mono exactly', () => {
    const clip = decodeWav(wav({ frames: [[0], [1], [-32768], [32767], [-5]] }));
    expect(clip.sampleRate).toBe(16000);
    expect(Array.from(clip.samples)).toEqual([0, 1, -32768, 32767, -5]);
  });

  it('round-trips encodeWav byte for byte', () => {
    const clip = { sampleRate: 44100, samples: Int16Array.from([0, 100, -100, 32767, -32767, 7]) };
    const bytes = encodeWav(clip);
    expect(looksLikeWav(bytes)).toBe(true);
    const again = decodeWav(bytes);
    expect(again.sampleRate).toBe(44100);
    expect(Array.from(again.samples)).toEqual(Array.from(clip.samples));
    expect(clipFingerprint(again)).toBe(clipFingerprint(clip));
    expect(new Uint8Array(encodeWav(again))).toEqual(new Uint8Array(bytes));
  });

  it('mixes stereo to mono by averaging', () => {
    const clip = decodeWav(
      wav({
        channels: 2,
        frames: [
          [1000, 3000],
          [-32767, 32767],
        ],
      }),
    );
    expect(Array.from(clip.samples)).toEqual([2000, 0]);
  });

  it('reads 8, 24 and 32-bit integer and 32/64-bit float data', () => {
    expect(Array.from(decodeWav(wav({ bits: 8, frames: [[128], [255], [1]] })).samples)).toEqual([0, 32767, -32767]);
    expect(Array.from(decodeWav(wav({ bits: 24, frames: [[0], [8388607], [-8388607], [4194304]] })).samples)).toEqual([
      0, 32767, -32767, 16384,
    ]);
    expect(Array.from(decodeWav(wav({ bits: 32, frames: [[2147483647], [-1073741824]] })).samples)).toEqual([
      32767, -16384,
    ]);
    expect(Array.from(decodeWav(wav({ format: 3, bits: 32, frames: [[0.5], [-2], [0]] })).samples)).toEqual([
      16384, -32767, 0,
    ]);
    expect(Array.from(decodeWav(wav({ format: 3, bits: 64, frames: [[0.25]] })).samples)).toEqual([8192]);
  });

  it('handles WAVE_FORMAT_EXTENSIBLE, odd-sized extra chunks and streaming sizes', () => {
    expect(Array.from(decodeWav(wav({ extensible: true, frames: [[5], [6]] })).samples)).toEqual([5, 6]);
    expect(Array.from(decodeWav(wav({ extra: true, frames: [[9]] })).samples)).toEqual([9]);
    expect(Array.from(decodeWav(wav({ streaming: true, frames: [[1], [2], [3]] })).samples)).toEqual([1, 2, 3]);
  });

  it('rejects what it cannot read, with a reason', () => {
    expect(() => decodeWav(new ArrayBuffer(4))).toThrow(WavError);
    expect(() => decodeWav(wav({ format: 2, frames: [[0]] }))).toThrow(/format code 2/);
    expect(() => decodeWav(wav({ bits: 12, frames: [] }))).toThrow(/sample size/);
    expect(() => decodeWav(wav({ rate: 4000, frames: [[0]] }))).toThrow(/sample rate/);
    const noData = wav({ frames: [] });
    new DataView(noData).setUint8(36, 'x'.charCodeAt(0));
    expect(() => decodeWav(noData)).toThrow(/data chunk/);
    const noFmt = wav({ frames: [[1]] });
    new DataView(noFmt).setUint8(12, 'x'.charCodeAt(0));
    expect(() => decodeWav(noFmt)).toThrow(/fmt/);
  });
});

describe('clips', () => {
  it('quantises symmetrically and clips to ±32767', () => {
    expect(toInt16(1)).toBe(32767);
    expect(toInt16(-1.5)).toBe(-32767);
    expect(toInt16(0.5)).toBe(16384);
    expect(toInt16(-0.5)).toBe(-16384);
    expect(toInt16(NaN)).toBe(0);
  });

  it('cuts at the length limit and measures itself', () => {
    const long = new Float32Array(16000 * (MAX_SECONDS + 2)).fill(0.25);
    const clip = clipFromChannels([long], 16000);
    expect(clipDuration(clip)).toBe(MAX_SECONDS);
    expect(clipPeak(clip)).toBeCloseTo(0.25, 4);
    expect(clipToFloat(clip)[0]).toBeCloseTo(0.25, 4);
    expect(() => clipFromChannels([], 16000)).toThrow();
  });

  it('fingerprints depend on every sample and on the rate', () => {
    const a = { sampleRate: 16000, samples: Int16Array.from([1, 2, 3, 4, 5]) };
    const b = { sampleRate: 16000, samples: Int16Array.from([1, 2, 3, 4, 6]) };
    const c = { sampleRate: 22050, samples: a.samples };
    expect(clipFingerprint(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(clipFingerprint(a)).not.toBe(clipFingerprint(b));
    expect(clipFingerprint(a)).not.toBe(clipFingerprint(c));
    expect(clipFingerprint(a)).toBe(clipFingerprint({ sampleRate: 16000, samples: Int16Array.from([1, 2, 3, 4, 5]) }));
  });
});
