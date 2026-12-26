import { describe, expect, it } from 'vitest';
import { analyzeClip, NoVoiceError, pitchStats, voicedRuns } from '../../src/audio/analyze';
import { resample } from '../../src/audio/resample';
import { DEMO_SENTENCES, DEMO_VOICES, speak } from '../../src/demo/voice';
import { cents, concat, noise, silence, steadyVowel, toClip } from '../signals';

const SENTENCES = [
  ...DEMO_SENTENCES,
  'Are you ready to see your world?',
  'Hello there, stranger. How are you today?',
  'Hello there, stranger. Did you see the mountains, the rivers, and the long blue sea? Are you ready to see your world?',
];
const cases = DEMO_VOICES.flatMap((voice) => SENTENCES.map((text) => ({ voice, text })));

describe('analysis against speech with known truth (the demo voices)', () => {
  it.each(cases)('$voice.name: “$text”', ({ voice, text }) => {
    const { clip, score, truth } = speak(text, voice, { jitter: 0 });
    const a = analyzeClip(clip);

    // Pitch, on every frame that is the middle of a vowel.
    const errors: number[] = [];
    let missed = 0;
    for (let i = 0; i < truth.vowel.length; i++) {
      if (!truth.vowel[i] || !truth.pitch[i]) continue;
      const est = a.frames.pitch[i] ?? 0;
      if (est === 0) missed++;
      else errors.push(Math.abs(cents(est, truth.pitch[i]!)));
    }
    errors.sort((x, y) => x - y);
    expect(missed / (errors.length + missed)).toBeLessThan(0.02);
    expect(errors[errors.length - 1]!).toBeLessThan(100); // no octave errors, nothing off by a semitone
    expect(errors[errors.length >> 1]!).toBeLessThan(16); // typical error well under a fifth of a semitone

    // Everywhere else too (onsets, offsets, consonants): nothing a semitone and a half off.
    let maxTruth = 0;
    for (let i = 0; i < truth.pitch.length; i++) {
      const est = a.frames.pitch[i] ?? 0;
      maxTruth = Math.max(maxTruth, truth.pitch[i]!);
      if (est > 0 && truth.pitch[i]! > 0) expect(Math.abs(cents(est, truth.pitch[i]!))).toBeLessThan(150);
    }
    // So the planet's highest peak is named after a pitch that was really there.
    expect(cents(a.pitch!.maxHz, maxTruth)).toBeLessThan(100);

    // Pauses: every pause written into the text is found, and nothing else.
    expect(a.pauses).toHaveLength(score.pauses.length);
    a.pauses.forEach((p, k) => {
      const t = score.pauses[k]!;
      // A weak consonant at either edge (h, f, th, a released t) can sit below
      // the speech threshold, so the pause may look up to 0.12 s longer.
      expect(p.end - t.end).toBeLessThan(0.12);
      expect(p.end - t.end).toBeGreaterThan(-0.03);
      expect(t.start - p.start).toBeLessThan(0.12);
      expect(t.start - p.start).toBeGreaterThan(-0.03);
    });

    // Speech starts after the lead-in and ends before the tail.
    expect(a.speechStart).toBeGreaterThan(0.25);
    expect(a.speechStart).toBeLessThan(0.42); // "Hello" starts with a faint h
    expect(score.duration - a.speechEnd).toBeGreaterThan(0.25);

    // Syllables within 20 %.
    expect(Math.abs(a.syllables.length - score.syllableCount)).toBeLessThanOrEqual(
      Math.max(1, Math.round(score.syllableCount * 0.2)),
    );

    // Questions rise at the end, statements don't.
    if (score.question) expect(a.finalRise).toBeGreaterThan(3);
    else expect(a.finalRise).toBeLessThan(3);

    // Median pitch sits near the voice's speaking pitch.
    expect(Math.abs(cents(a.pitch!.medianHz, voice.baseHz))).toBeLessThan(500);
    expect(a.warnings).toEqual([]);
    expect(a.loudness).toBeGreaterThan(-30);
    expect(a.loudness).toBeLessThan(-10);
  });
});

describe('analysis', () => {
  it('is deterministic: the same clip gives identical results', () => {
    const { clip } = speak(DEMO_SENTENCES[0]!, DEMO_VOICES[1]!);
    expect(analyzeClip(clip)).toEqual(analyzeClip({ sampleRate: clip.sampleRate, samples: clip.samples.slice() }));
  });

  it('gives (nearly) the same answer whatever the recording’s sample rate', () => {
    const original = speak(DEMO_SENTENCES[1]!, DEMO_VOICES[0]!, { sampleRate: 48000 }).clip;
    const signal = Float64Array.from(original.samples, (v) => v / 32767);
    const at48 = analyzeClip(original);
    const at24 = analyzeClip(toClip(resample(signal, 48000, 24000), 24000));
    const at441 = analyzeClip(toClip(resample(signal, 48000, 44100), 44100));
    expect(Math.abs(cents(at441.pitch!.medianHz, at48.pitch!.medianHz))).toBeLessThan(1);
    expect(Math.abs(at441.loudness - at48.loudness)).toBeLessThan(0.02);
    expect(Math.abs(cents(at24.pitch!.medianHz, at48.pitch!.medianHz))).toBeLessThan(5);
    expect(at24.pauses.length).toBe(at48.pauses.length);
    expect(Math.abs(at24.pauseRatio - at48.pauseRatio)).toBeLessThan(0.02);
    expect(Math.abs(at24.loudness - at48.loudness)).toBeLessThan(0.05);
    expect(at24.fingerprint).not.toBe(at48.fingerprint);
  });

  it('a steady 150 Hz vowel with a known pause', () => {
    const rate = 16000;
    const clip = toClip(
      concat(
        silence(rate, 0.3),
        steadyVowel(150, rate, 1),
        silence(rate, 0.5),
        steadyVowel(150, rate, 1),
        silence(rate, 0.3),
      ),
      rate,
    );
    const a = analyzeClip(clip);
    expect(a.pitch!.medianHz).toBeCloseTo(150, 1);
    expect(a.pitch!.rangeSemitones).toBeLessThan(0.05);
    expect(a.pauses).toHaveLength(1);
    expect(a.pauses[0]!.start).toBeCloseTo(1.3, 1);
    expect(a.pauses[0]!.end - a.pauses[0]!.start).toBeCloseTo(0.5, 1);
    expect(a.pauseRatio).toBeCloseTo(0.5 / 2.5, 1);
    expect(a.voicedRatio).toBeGreaterThan(0.95);
    expect(a.hnr).toBeGreaterThan(20);
    expect(a.syllables.length).toBe(2);
    expect(voicedRuns(a.frames.pitch).length).toBe(2);
  });

  it('refuses silence, noise and too-short sounds, with a reason', () => {
    expect(() => analyzeClip(toClip(silence(16000, 2), 16000))).toThrow(NoVoiceError);
    const noisy = concat(silence(16000, 0.5), noise(16000, 1, 0.1), silence(16000, 0.5));
    expect(() => analyzeClip(toClip(noisy, 16000))).toThrow(/No voice/);
    const blip = concat(silence(16000, 0.5), steadyVowel(150, 16000, 0.15), silence(16000, 0.5));
    expect(() => analyzeClip(toClip(blip, 16000))).toThrow(/too little speech/);
  });

  it('warns about clipping, quiet recordings, noise and truncation', () => {
    const loud = steadyVowel(150, 16000, 1, 3).map((v) => Math.max(-1, Math.min(1, v)));
    const a = analyzeClip(toClip(concat(silence(16000, 0.3), loud, silence(16000, 0.3)), 16000), { truncated: true });
    expect(a.warnings).toContain('clipped');
    expect(a.warnings).toContain('truncated');
    const quiet = analyzeClip(
      toClip(concat(silence(16000, 0.3), steadyVowel(150, 16000, 1, 0.005), silence(16000, 0.3)), 16000),
    );
    expect(quiet.warnings).toContain('quiet');
    const vowel = steadyVowel(150, 16000, 2, 0.3);
    const hiss = noise(16000, 2, 0.05, 7);
    const noisy = analyzeClip(
      toClip(
        vowel.map((v, i) => v + hiss[i]!),
        16000,
      ),
    );
    expect(noisy.warnings).toContain('noisy');
  });

  it('pitch statistics', () => {
    expect(pitchStats([])).toBeNull();
    const s = pitchStats([100, 200])!;
    expect(s.stdSemitones).toBeCloseTo(6, 9);
    expect(s.medianHz).toBe(150);
  });
});
