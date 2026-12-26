import { analyzeClip, type VoiceAnalysis } from '../audio/analyze';
import type { Clip } from '../audio/clip';
import { generatePlanet, type PlanetMesh } from '../planet/generate';
import { voiceToTraits, type PlanetTraits } from '../planet/traits';

/** Everything the app shows for one recording. */
export interface World {
  readonly analysis: VoiceAnalysis;
  readonly traits: PlanetTraits;
  readonly mesh: PlanetMesh;
}

export const DEFAULT_LEVEL = 7;

/** Recording → analysis → traits → mesh. Pure; runs in a worker in the app. */
export function growWorld(clip: Clip, options: { truncated?: boolean; level?: number } = {}): World {
  const analysis = analyzeClip(clip, { truncated: options.truncated ?? false });
  const traits = voiceToTraits(analysis);
  const mesh = generatePlanet(traits, options.level ?? DEFAULT_LEVEL);
  return { analysis, traits, mesh };
}
