import type { World } from '../app/pipeline';

/**
 * The analysis as JSON: every number the planet was made from, plus the
 * frame-by-frame pitch and level, so the mapping can be checked or reused.
 */
export function worldToJson(world: World, source: string): string {
  const { analysis: a, traits: t, mesh: m } = world;
  const round = (x: number, d = 3): number => Math.round(x * 10 ** d) / 10 ** d;
  const data = {
    app: 'Worldsong',
    format: 1,
    source,
    recording: { fingerprint: a.fingerprint, sampleRate: a.sourceRate, seconds: round(a.duration) },
    planet: { name: t.name, code: m.code, vertices: m.vertexCount, oceanCoverage: round(m.oceanCoverage, 4) },
    voice: {
      speechStart: round(a.speechStart),
      speechEnd: round(a.speechEnd),
      pauseRatio: round(a.pauseRatio, 4),
      pauses: a.pauses.map((p) => [round(p.start), round(p.end)]),
      phrases: a.phrases.map((p) => [round(p.start), round(p.end)]),
      pitchHz: a.pitch && {
        median: round(a.pitch.medianHz, 2),
        p10: round(a.pitch.p10Hz, 2),
        p90: round(a.pitch.p90Hz, 2),
        min: round(a.pitch.minHz, 2),
        max: round(a.pitch.maxHz, 2),
        rangeSemitones: round(a.pitch.rangeSemitones, 2),
        stdSemitones: round(a.pitch.stdSemitones, 2),
      },
      loudnessLufs: Number.isFinite(a.loudness) ? round(a.loudness, 2) : null,
      loudnessRangeLu: round(a.loudnessRange, 2),
      syllables: a.syllables.length,
      articulationRate: round(a.articulationRate, 2),
      brightnessHz: round(a.brightnessHz, 1),
      spectralFlatness: round(a.flatness, 6),
      hnrDb: round(a.hnr, 2),
      finalRiseSemitones: round(a.finalRise, 2),
      voicedRatio: round(a.voicedRatio, 3),
      warnings: a.warnings,
    },
    traits: t.facts.map((f) => ({ trait: f.label, value: f.value, because: f.because })),
    frames: {
      hopSeconds: a.hop,
      pitchHz: Array.from(a.frames.pitch, (v) => round(v, 2)),
      levelDb: Array.from(a.frames.levels, (v) => round(v, 1)),
      speech: Array.from(a.frames.speech),
    },
  };
  return JSON.stringify(data, null, 1);
}
