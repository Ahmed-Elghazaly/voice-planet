import { describe, expect, it } from 'vitest';
import { growWorld } from '../src/app/pipeline';
import { classifyMediaError } from '../src/app/Recorder';
import { DEMO_SENTENCES, DEMO_VOICES, speak } from '../src/demo/voice';
import { worldToJson } from '../src/export/data';
import { FILE_ERROR, NO_VOICE_MESSAGES, RECORDER_MESSAGES, WARNING_MESSAGES } from '../src/ui/content';
import { fileName, groupCode, seconds, signed, slug } from '../src/ui/format';

describe('formatting', () => {
  it('uses a real minus sign and readable codes and names', () => {
    expect(signed(-20.94)).toBe('−20.9');
    expect(signed(-0.01)).toBe('0.0');
    expect(signed(3)).toBe('3.0');
    expect(seconds(2.345)).toBe('2.3 s');
    expect(slug('Veloria II')).toBe('veloria-ii');
    expect(slug('***')).toBe('planet');
    expect(fileName('Ýsara IV', '0123456789abcdef', 'glb')).toBe('worldsong-ysara-iv-01234567.glb');
    expect(groupCode('0123456789abcdef')).toBe('0123 4567 89ab cdef');
  });
});

describe('messages', () => {
  it('every error and warning has an explanation that offers a way forward', () => {
    for (const text of [
      ...Object.values(RECORDER_MESSAGES),
      ...Object.values(NO_VOICE_MESSAGES),
      ...Object.values(WARNING_MESSAGES),
      FILE_ERROR,
    ]) {
      expect(text.length).toBeGreaterThan(30);
      expect(text.endsWith('.')).toBe(true);
    }
  });

  it('classifies microphone failures', () => {
    expect(classifyMediaError(new DOMException('x', 'NotAllowedError'))).toBe('denied');
    expect(classifyMediaError(new DOMException('x', 'NotFoundError'))).toBe('no-device');
    expect(classifyMediaError(new DOMException('x', 'NotReadableError'))).toBe('busy');
    expect(classifyMediaError('weird')).toBe('failed');
  });
});

describe('data export', () => {
  it('contains the measurements, the traits and the frame track', () => {
    const w = growWorld(speak(DEMO_SENTENCES[1]!, DEMO_VOICES[2]!).clip, { level: 3 });
    const data = JSON.parse(worldToJson(w, 'test')) as {
      app: string;
      recording: { fingerprint: string };
      voice: { pauses: number[][]; loudnessLufs: number };
      traits: unknown[];
      frames: { pitchHz: number[] };
    };
    expect(data.app).toBe('Worldsong');
    expect(data.recording.fingerprint).toBe(w.analysis.fingerprint);
    expect(data.voice.pauses).toHaveLength(w.analysis.pauses.length);
    expect(data.voice.loudnessLufs).toBeCloseTo(w.analysis.loudness, 1);
    expect(data.traits).toHaveLength(w.traits.facts.length);
    expect(data.frames.pitchHz).toHaveLength(w.analysis.frames.pitch.length);
  });
});
