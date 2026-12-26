import { describe, expect, it } from 'vitest';
import { buildScore, consonants, LEAD_IN, MAX_TEXT_LENGTH, pitchAt, syllabify, tokenize } from '../../src/demo/prosody';
import { DEMO_VOICES, levelsOf, rosenberg, speak } from '../../src/demo/voice';

const voice = DEMO_VOICES[0]!;

describe('text to prosody', () => {
  it('tokenises words and punctuation, folding accents and dashes', () => {
    expect(tokenize('Café — yes... "OK"?')).toEqual([
      { word: 'cafe' },
      { mark: '-' },
      { word: 'yes' },
      { mark: '.' },
      { word: 'ok' },
      { mark: '?' },
    ]);
    expect(tokenize('x'.repeat(MAX_TEXT_LENGTH + 50))[0]!.word!.length).toBe(MAX_TEXT_LENGTH);
  });

  it('splits words into syllables by vowel groups, with silent final e', () => {
    expect(syllabify('planet').map((s) => s.join('|'))).toEqual(['pl|a|', 'n|e|t']);
    expect(syllabify('make').map((s) => s.join('|'))).toEqual(['m|a|ke']);
  });

  it('counts syllables the way the rules say', () => {
    const count = (w: string): number => syllabify(w).length;
    expect(count('time')).toBe(1);
    expect(count('the')).toBe(1);
    expect(count('mountains')).toBe(2);
    expect(count('yes')).toBe(1);
    expect(count('hmm')).toBe(1);
    expect(count('little')).toBe(2);
    expect(count('beautiful')).toBe(3);
  });

  it('maps letters to sound classes', () => {
    expect(consonants('sh').map((c) => c.label)).toEqual(['sh']);
    expect(consonants('ght').map((c) => c.label)).toEqual(['t']);
    expect(consonants('wh').map((c) => c.kind)).toEqual(['liquid']);
    expect(consonants('ckx').map((c) => c.label)).toEqual(['k', 'k', 's']);
    expect(consonants('ngph').map((c) => c.label)).toEqual(['n', 'f']);
    expect(consonants('mmbz').map((c) => [c.kind, c.voiced])).toEqual([
      ['nasal', true],
      ['stop', true],
      ['fricative', true],
    ]);
    expect(consonants('qcjv').map((c) => c.label)).toEqual(['k', 's', 'j', 'v']);
  });

  it('puts a pause at each comma and full stop, and none at the end', () => {
    const s = buildScore('One, two. Three', voice);
    expect(s.pauses).toHaveLength(2);
    expect(s.pauses[1]!.end - s.pauses[1]!.start).toBeGreaterThan(s.pauses[0]!.end - s.pauses[0]!.start);
    expect(s.phones[0]!.start).toBe(LEAD_IN);
    expect(s.syllableCount).toBe(3);
    expect(s.question).toBe(false);
  });

  it('rises at a question mark and falls at a full stop', () => {
    const q = buildScore('Are you there?', voice);
    const st = buildScore('You are there.', voice);
    expect(q.question).toBe(true);
    const last = (s: typeof q): number =>
      s.pitchPoints[s.pitchPoints.length - 1]![1] / s.pitchPoints[s.pitchPoints.length - 2]![1];
    expect(last(q)).toBeGreaterThan(1.4);
    expect(last(st)).toBeLessThan(1);
  });

  it('interpolates pitch in semitones', () => {
    const points = [
      [0, 100],
      [1, 400],
    ] as const;
    expect(pitchAt(points, 0.5)).toBeCloseTo(200, 9);
    expect(pitchAt(points, -1)).toBe(100);
    expect(pitchAt(points, 2)).toBe(400);
    expect(pitchAt([], 1)).toBe(0);
  });
});

describe('demo voice', () => {
  it('is deterministic and peaks near −3 dBFS', () => {
    const a = speak('Hello world.', voice);
    const b = speak('Hello world.', voice);
    expect(Buffer.from(a.clip.samples.buffer).equals(Buffer.from(b.clip.samples.buffer))).toBe(true);
    let peak = 0;
    for (const v of a.clip.samples) peak = Math.max(peak, Math.abs(v));
    expect(peak / 32767).toBeGreaterThan(0.68);
    expect(peak / 32767).toBeLessThan(0.75);
    expect(a.clip.sampleRate).toBe(24000);
    expect(a.clip.samples.length).toBe(Math.ceil(a.score.duration * 24000));
  });

  it('Rosenberg pulses rise, fall and close', () => {
    expect(rosenberg(0, 0.6)).toBe(0);
    expect(rosenberg(0.42, 0.6)).toBeCloseTo(1, 9);
    expect(rosenberg(0.9, 0.6)).toBe(0);
  });

  it('stops have a closure, then a burst', () => {
    const t = { kind: 'stop' as const, label: 't', start: 0, duration: 0.1, voiced: false, syllable: 0 };
    expect(levelsOf(t, 0.2)).toEqual({ voiced: 0, noise: 0 });
    expect(levelsOf(t, 0.5).noise).toBeGreaterThan(0);
    expect(levelsOf({ ...t, kind: 'silence' }, 0.5)).toEqual({ voiced: 0, noise: 0 });
  });
});
