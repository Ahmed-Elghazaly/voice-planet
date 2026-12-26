import { pow } from '../math/detmath';

/**
 * Text → a timed list of speech sounds with a pitch contour: the "score"
 * the demo voice performs.
 *
 * This is not text-to-speech. It is a set of simple, documented rules that
 * turn a sentence into speech-like sound with the rhythm and melody of real
 * speech: one syllable per vowel group, a pause at each comma or full stop,
 * pitch accents on content words, a gentle fall across each phrase
 * (declination), a fall at a full stop and a rise at a question mark. The
 * words themselves are not intelligible; the prosody is what matters here,
 * because prosody is what the planet is made of.
 */

export type PhoneKind = 'vowel' | 'nasal' | 'liquid' | 'fricative' | 'stop' | 'silence';

export interface Phone {
  readonly kind: PhoneKind;
  /** Grapheme-ish label ("a", "s", "sh", "t", …). */
  readonly label: string;
  readonly start: number;
  readonly duration: number;
  /** Vocal folds vibrating? */
  readonly voiced: boolean;
  /** Index of the syllable this phone belongs to (−1 for pauses). */
  readonly syllable: number;
}

export interface Score {
  readonly phones: readonly Phone[];
  /** Pitch target points (time s, Hz); the voice interpolates between them. */
  readonly pitchPoints: ReadonlyArray<readonly [number, number]>;
  readonly duration: number;
  /** Ground truth for tests: the pauses written into the text. */
  readonly pauses: ReadonlyArray<{ readonly start: number; readonly end: number }>;
  readonly syllableCount: number;
  /** True when the text ends with a question mark. */
  readonly question: boolean;
}

export interface VoiceProfile {
  /** Speaking pitch at the start of a phrase, Hz. */
  readonly baseHz: number;
  /** Size of accents, semitones. */
  readonly accent: number;
  /** Speed multiplier (1 = normal). */
  readonly tempo: number;
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
const FUNCTION_WORDS = new Set(
  'a an the of to in on at by for and or but is are was were be am i you he she it we they my your his her its our their this that with as from so if not do does did can will just'.split(
    ' ',
  ),
);

export const LEAD_IN = 0.3;
export const TAIL = 0.35;
const PAUSES: Record<string, number> = { ',': 0.32, ';': 0.42, ':': 0.42, '-': 0.36, '.': 0.6, '!': 0.6, '?': 0.6 };
export const MAX_TEXT_LENGTH = 240;

interface Token {
  readonly word?: string;
  readonly mark?: string;
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const normal = text
    .slice(0, MAX_TEXT_LENGTH)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2014\u2013]/g, ' - ')
    .replace(/\u2026|\.\.\./g, '.');
  const re = /([a-z']+)|([,;:.!?-])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normal))) {
    if (m[1]) {
      const word = m[1].replace(/'/g, '');
      if (word) tokens.push({ word });
    } else if (m[2]) tokens.push({ mark: m[2] });
  }
  return tokens;
}

/** Split a word into syllables of [onset, nucleus, coda] letter groups. */
export function syllabify(word: string): Array<[string, string, string]> {
  // A 'y' at the start of a word is a consonant ("yes").
  const isVowel = (i: number): boolean => VOWELS.has(word[i]!) && !(word[i] === 'y' && i === 0);
  const groups: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < word.length;) {
    if (isVowel(i)) {
      let j = i;
      while (j < word.length && isVowel(j)) j++;
      groups.push({ start: i, end: j });
      i = j;
    } else i++;
  }
  // A final silent 'e' ("make", "time") is not a syllable of its own, unless
  // it's the only vowel ("the", "be").
  const lastGroup = groups[groups.length - 1];
  if (
    groups.length > 1 &&
    lastGroup &&
    lastGroup.end === word.length &&
    word.slice(lastGroup.start) === 'e' &&
    !word.endsWith('le')
  ) {
    groups.pop();
  }
  if (groups.length === 0) return [['', word, '']]; // "hmm", "shh": the whole word is the nucleus
  const syllables: Array<[string, string, string]> = [];
  let cursor = 0;
  groups.forEach((g, k) => {
    const next = groups[k + 1];
    // Consonants between two vowel groups: one goes with the next syllable.
    const codaEnd = next ? Math.max(g.end, next.start - 1) : word.length;
    syllables.push([word.slice(cursor, g.start), word.slice(g.start, g.end), word.slice(g.end, codaEnd)]);
    cursor = codaEnd;
  });
  return syllables;
}

/** Letters → consonant phones, with the common English digraphs. */
export function consonants(letters: string): Array<{ label: string; kind: PhoneKind; voiced: boolean }> {
  const out: Array<{ label: string; kind: PhoneKind; voiced: boolean }> = [];
  for (let i = 0; i < letters.length; i++) {
    const pair = letters.slice(i, i + 2);
    if (pair === 'gh') {
      i++; // silent, as in "high", "night"
      continue;
    }
    if (pair === 'wh') {
      out.push({ label: 'w', kind: 'liquid', voiced: true }); // "when", "what"
      i++;
      continue;
    }
    if (pair === 'sh' || pair === 'ch' || pair === 'th' || pair === 'ph' || pair === 'ng' || pair === 'ck') {
      if (pair === 'ng') out.push({ label: 'n', kind: 'nasal', voiced: true });
      else if (pair === 'ck') out.push({ label: 'k', kind: 'stop', voiced: false });
      else if (pair === 'ph') out.push({ label: 'f', kind: 'fricative', voiced: false });
      else out.push({ label: pair, kind: 'fricative', voiced: false });
      i++;
      continue;
    }
    const c = letters[i]!;
    if (c === letters[i - 1]) continue; // double letters are one sound
    switch (c) {
      case 'm':
      case 'n':
        out.push({ label: c, kind: 'nasal', voiced: true });
        break;
      case 'l':
      case 'r':
      case 'w':
      case 'y':
        out.push({ label: c, kind: 'liquid', voiced: true });
        break;
      case 's':
      case 'f':
      case 'h':
      case 'c':
        out.push({ label: c === 'c' ? 's' : c, kind: 'fricative', voiced: false });
        break;
      case 'z':
      case 'v':
      case 'j':
        out.push({ label: c, kind: 'fricative', voiced: true });
        break;
      case 'x':
        out.push({ label: 'k', kind: 'stop', voiced: false }, { label: 's', kind: 'fricative', voiced: false });
        break;
      case 'p':
      case 't':
      case 'k':
      case 'q':
        out.push({ label: c === 'q' ? 'k' : c, kind: 'stop', voiced: false });
        break;
      case 'b':
      case 'd':
      case 'g':
        out.push({ label: c, kind: 'stop', voiced: true });
        break;
      default:
        break;
    }
  }
  return out;
}

const CONSONANT_SECONDS: Record<PhoneKind, number> = {
  vowel: 0,
  nasal: 0.065,
  liquid: 0.06,
  fricative: 0.09,
  stop: 0.075,
  silence: 0,
};

/** Turn text into a score for a voice. Pure and deterministic. */
export function buildScore(text: string, voice: VoiceProfile): Score {
  const tokens = tokenize(text);
  const phones: Phone[] = [];
  const pitchPoints: Array<[number, number]> = [];
  const pauses: Array<{ start: number; end: number }> = [];
  const tempo = 1 / Math.max(0.5, Math.min(1.8, voice.tempo));
  let t = LEAD_IN;
  let syllable = 0;
  let phraseStartSyllable = 0;
  let phraseIndex = 0;
  const lastMark = [...tokens].reverse().find((tk) => tk.word || tk.mark);
  const question = lastMark?.mark === '?';

  // Split into phrases at punctuation; each gets its own declination.
  const phrases: Array<{ words: string[]; mark: string }> = [];
  let current: string[] = [];
  for (const tk of tokens) {
    if (tk.word) current.push(tk.word);
    else if (tk.mark && current.length) {
      phrases.push({ words: current, mark: tk.mark });
      current = [];
    }
  }
  if (current.length) phrases.push({ words: current, mark: '.' });

  const semis = (hz: number, st: number): number => hz * pow(2, st / 12);

  phrases.forEach((phrase, p) => {
    const sylls = phrase.words.map((w) => syllabify(w));
    const phraseSyllables = sylls.reduce((n, s) => n + s.length, 0);
    phraseStartSyllable = syllable;
    const isLast = p === phrases.length - 1;
    // Each new phrase resets a little lower, as people do in a long sentence.
    const phraseBase = semis(voice.baseHz, -0.8 * phraseIndex);

    sylls.forEach((wordSylls, w) => {
      const word = phrase.words[w]!;
      const content = !FUNCTION_WORDS.has(word);
      wordSylls.forEach(([onset, nucleus, coda], s) => {
        const stressed = content && s === 0;
        const position = (syllable - phraseStartSyllable) / Math.max(1, phraseSyllables - 1);
        // Declination: −2.5 semitones from the start to the end of a phrase.
        let st = -2.5 * position;
        if (stressed) st += voice.accent;
        const finalSyllable = syllable - phraseStartSyllable === phraseSyllables - 1;

        for (const c of consonants(onset)) {
          const d = CONSONANT_SECONDS[c.kind] * tempo;
          phones.push({ kind: c.kind, label: c.label, start: t, duration: d, voiced: c.voiced, syllable });
          t += d;
        }
        const vowelLabel = nucleus.match(/[aeiouy]/)?.[0] ?? 'schwa';
        const vowelSeconds = (stressed ? 0.17 : 0.11) * (finalSyllable ? 1.45 : 1) * tempo;
        const vStart = t;
        phones.push({ kind: 'vowel', label: vowelLabel, start: t, duration: vowelSeconds, voiced: true, syllable });
        t += vowelSeconds;

        const startHz = semis(phraseBase, st);
        if (finalSyllable && isLast && question) {
          // A question rises through its last syllable.
          pitchPoints.push([vStart, startHz], [t, semis(phraseBase, st + 7)]);
        } else if (finalSyllable && (phrase.mark === '.' || phrase.mark === '!')) {
          pitchPoints.push([vStart, startHz], [t, semis(phraseBase, st - 3)]);
        } else if (finalSyllable) {
          // Continuation rise before a comma.
          pitchPoints.push([vStart, startHz], [t, semis(phraseBase, st + 2)]);
        } else {
          pitchPoints.push([vStart + vowelSeconds * 0.4, startHz]);
        }

        for (const c of consonants(coda)) {
          const d = CONSONANT_SECONDS[c.kind] * tempo;
          phones.push({ kind: c.kind, label: c.label, start: t, duration: d, voiced: c.voiced, syllable });
          t += d;
        }
        syllable++;
      });
      // A tiny gap between words (shorter than any pause).
      t += 0.025 * tempo;
    });

    if (!isLast) {
      const pause = (PAUSES[phrase.mark] ?? 0.35) * tempo;
      phones.push({ kind: 'silence', label: phrase.mark, start: t, duration: pause, voiced: false, syllable: -1 });
      pauses.push({ start: t, end: t + pause });
      t += pause;
    }
    phraseIndex++;
  });

  return { phones, pitchPoints, duration: t + TAIL, pauses, syllableCount: syllable, question };
}

/** Pitch at time t, interpolated in semitones between the score's points. */
export function pitchAt(points: ReadonlyArray<readonly [number, number]>, t: number): number {
  if (points.length === 0) return 0;
  if (t <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [t1, f1] = points[i]!;
    if (t <= t1) {
      const [t0, f0] = points[i - 1]!;
      const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
      // Geometric interpolation = linear in semitones.
      return f0 * pow(f1 / f0, u);
    }
  }
  return points[points.length - 1]![1];
}
