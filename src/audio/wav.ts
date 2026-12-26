import { clipFromChannels, clipFromInt16, type Clip } from './clip';

/**
 * A small, strict WAV reader and writer.
 *
 * WAV files are read here rather than by the browser's decoder because the
 * browser resamples to the audio device's rate, which differs between
 * machines. Reading the samples ourselves keeps "same file, same planet" true
 * everywhere. Other formats (MP3, AAC, Ogg…) go through the browser decoder.
 */

export class WavError extends Error {
  override name = 'WavError';
}

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

interface Format {
  readonly format: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly blockAlign: number;
}

function fourcc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/** True if the bytes start like a RIFF/WAVE file. */
export function looksLikeWav(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 12) return false;
  const view = new DataView(bytes);
  return fourcc(view, 0) === 'RIFF' && fourcc(view, 8) === 'WAVE';
}

export function decodeWav(bytes: ArrayBuffer): Clip {
  if (!looksLikeWav(bytes)) throw new WavError('not a RIFF/WAVE file');
  const view = new DataView(bytes);
  let format: Format | null = null;
  let dataOffset = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = fourcc(view, offset);
    let size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (size < 16) throw new WavError('fmt chunk too short');
      let code = view.getUint16(body, true);
      const bitsPerSample = view.getUint16(body + 14, true);
      if (code === FORMAT_EXTENSIBLE) {
        if (size < 40) throw new WavError('extensible fmt chunk too short');
        // The first two bytes of the sub-format GUID carry the real format code.
        code = view.getUint16(body + 24, true);
      }
      format = {
        format: code,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample,
        blockAlign: view.getUint16(body + 12, true),
      };
    } else if (id === 'data') {
      dataOffset = body;
      // Streaming writers leave the size as 0 or 0xFFFFFFFF: read to the end.
      if (size === 0 || size === 0xffffffff || body + size > bytes.byteLength) size = bytes.byteLength - body;
      dataLength = size;
      if (format) break;
    }
    // Chunks are padded to an even length.
    offset = body + size + (size & 1);
  }

  if (!format) throw new WavError('missing fmt chunk');
  if (dataOffset < 0) throw new WavError('missing data chunk');
  const { channels, sampleRate, bitsPerSample } = format;
  if (channels < 1 || channels > 32) throw new WavError(`unsupported channel count ${channels}`);
  const bytesPerSample = bitsPerSample / 8;
  const isFloat = format.format === FORMAT_FLOAT;
  if (format.format !== FORMAT_PCM && !isFloat) {
    throw new WavError(`unsupported WAV encoding (format code ${format.format})`);
  }
  const supported = isFloat ? bitsPerSample === 32 || bitsPerSample === 64 : [8, 16, 24, 32].includes(bitsPerSample);
  if (!supported) throw new WavError(`unsupported sample size ${bitsPerSample} bits`);
  const blockAlign = format.blockAlign || channels * bytesPerSample;
  if (blockAlign < channels * bytesPerSample) throw new WavError('corrupt block alignment');
  const frames = Math.floor(dataLength / blockAlign);

  // 16-bit mono is already canonical: copy the samples untouched.
  if (!isFloat && bitsPerSample === 16 && channels === 1) {
    const out = new Int16Array(frames);
    for (let i = 0; i < frames; i++) out[i] = view.getInt16(dataOffset + i * blockAlign, true);
    return clipFromInt16(out, sampleRate);
  }

  const data = Array.from({ length: channels }, () => new Float64Array(frames));
  for (let i = 0; i < frames; i++) {
    const frame = dataOffset + i * blockAlign;
    for (let c = 0; c < channels; c++) {
      data[c]![i] = readSample(view, frame + c * bytesPerSample, bitsPerSample, isFloat);
    }
  }
  return clipFromChannels(data, sampleRate);
}

function readSample(view: DataView, at: number, bits: number, isFloat: boolean): number {
  if (isFloat) return bits === 32 ? view.getFloat32(at, true) : view.getFloat64(at, true);
  switch (bits) {
    case 8:
      return (view.getUint8(at) - 128) / 127;
    case 16:
      return view.getInt16(at, true) / 32767;
    case 24: {
      const v = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16);
      return v / 8388607;
    }
    default:
      return view.getInt32(at, true) / 2147483647;
  }
}

/** Write a clip as a 16-bit mono PCM WAV file. */
export function encodeWav(clip: Clip): ArrayBuffer {
  const n = clip.samples.length;
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, FORMAT_PCM, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, clip.sampleRate, true);
  view.setUint32(28, clip.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, clip.samples[i]!, true);
  return buffer;
}
