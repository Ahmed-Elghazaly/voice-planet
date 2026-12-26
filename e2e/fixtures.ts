import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { encodeWav } from '../src/audio/wav';
import { DEMO_VOICES, speak } from '../src/demo/voice';

/** The speech the browser tests feed in as a file and as a fake microphone. */
export const FIXTURE_TEXT = 'Hello there, stranger. Did you hear me? I am growing a world for you.';

export function fixtureClip() {
  return speak(FIXTURE_TEXT, DEMO_VOICES[2]!, { sampleRate: 48000 }).clip;
}

export function writeFixture(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(encodeWav(fixtureClip())));
}
