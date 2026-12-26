import { mix32, Random } from '../math/random';

/**
 * Planet names from a seed: two or three syllables from small consonant and
 * vowel sets, sometimes with a catalogue numeral, e.g. "Veloria II".
 * Same seed, same name.
 */

const STARTS = [
  'V',
  'K',
  'T',
  'S',
  'M',
  'N',
  'L',
  'R',
  'D',
  'Z',
  'Th',
  'Kh',
  'Br',
  'Gl',
  'Pr',
  'Sh',
  'Qu',
  'Ys',
  'Or',
  'El',
  'As',
  'Ul',
];
const MIDDLES = ['a', 'e', 'i', 'o', 'u', 'ae', 'io', 'ea', 'ou', 'ai'];
const LINKS = ['l', 'r', 'n', 'm', 'v', 's', 'th', 'nd', 'rr', 'x', 'q', 'lv', 'rd'];
const ENDINGS = ['a', 'is', 'on', 'ia', 'us', 'ar', 'ex', 'yn', 'or', 'eth', 'ara', 'ion'];
const NUMERALS = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'IX', 'XII'];

export function planetName(seed: number): string {
  const r = new Random(mix32(seed ^ 0xa11ce));
  let name = r.pick(STARTS) + r.pick(MIDDLES);
  if (r.next() < 0.6) name += r.pick(LINKS) + r.pick(MIDDLES).slice(0, 1);
  name += r.pick(LINKS) + r.pick(ENDINGS);
  if (r.next() < 0.35) name += ' ' + r.pick(NUMERALS);
  return name;
}
