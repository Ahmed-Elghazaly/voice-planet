# How a voice becomes a planet

[`voiceToTraits()`](../src/planet/traits.ts) turns the analysis into a planet's traits, each from one measurement by a fixed rule. [`generatePlanet()`](../src/planet/generate.ts) builds the mesh. The recording's fingerprint seeds only what has nothing to do with the voice: where the noise puts the coastlines, the name, the tilt, the path's starting longitude.

## The voice track

Time becomes a path on the sphere: from the first word (u = 0) to the last (u = 1), it winds 1.3 times round the planet in longitude while weaving up and down in latitude (±35°). Everything that happens at a moment of the sentence happens at that point of the track, and the growth animation follows it.

## Mountains: pitch

Every 30 ms of voiced speech becomes a knot on the track. Its height is

```
relief × (0.15 + 0.85 × clamp((pitch − p10) / max(3, p90 − p10), 0, 1.5)) × (0.55 + 0.45 × loudness)
```

with pitch in semitones, p10 and p90 the speaker's own 10th and 90th percentiles, and loudness the frame level between the speech threshold and loud speech (0..1). So the ranges rise and fall with the melody relative to the speaker's own range; a frame at the top of the range is almost seven times as high as one at the bottom. Louder moments are also wider (0.045–0.105 chord units).

The terrain takes the **maximum** of the knots' Gaussian bumps, not their sum, so the crest line along the track is exactly the pitch contour. A ridged-noise texture breaks the crest into peaks and passes. Unvoiced sounds have no pitch, so consonants leave gaps: the passes between mountains.

`relief`, the overall height, comes from how much the pitch moves: 0.3 at a standard deviation of 0.8 semitones or less (a monotone), rising to 1 at 4.5 semitones (very expressive).

The **highest peak** is named after the highest pitch (the 99th percentile, so a single stray frame can't name it).

## Seas: pauses

```
ocean share = min(0.85, 0.10 + 2 × pause ratio)
```

So a sentence spoken without a pause still has 10 % sea; a quarter of the time paused gives 60 %.

Each pause digs a basin centred where the track was during the pause. The basins together cover 80 % of the ocean, each in proportion to its pause's length: a basin's area is π·r² for chord radius r (a spherical cap's area equals π times its chord radius squared, exactly), so r = 2√share. The rest of the ocean fills the lowest ground the noise made.

Sea level is then set by an **area-weighted quantile** of the elevations, so the water covers exactly the target share of the surface. Each vertex of the geodesic sphere stands for a third of the area of its triangles, so the measurement is exact to within one vertex (the tests check it is within 2/vertex count).

## Colour and climate

| Trait                | From                           | Rule                                                                                                                                                                                                   |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Land hue             | Median pitch                   | Position of the median between 80 and 320 Hz (log scale), mapped to rust → amber → olive → green (30°–160°), then violet → rose (290°–350°). The blue–cyan band is skipped because the seas live there |
| Sea hue and ice caps | Brightness (spectral centroid) | Position between 350 and 1800 Hz (log scale). Ice caps start at \|sin latitude\| = 1 − 0.42 × that; seas move from deep blue towards turquoise                                                         |
| Snow line            | Brightness                     | Peaks above 0.82 − 0.35 × brightness of the highest land are snowy                                                                                                                                     |
| Clouds               | Clarity (HNR)                  | 8 % cover at 18 dB or clearer, up to 68 % at 8 dB (breathy)                                                                                                                                            |
| Atmosphere           | Loudness (LUFS)                | Glow strength from −38 LUFS (thin) to −14 LUFS (thick)                                                                                                                                                 |
| Dryness              | Loudness                       | Quiet voices give arid land, loud ones lush                                                                                                                                                            |
| Terrain detail       | Speaking rate                  | Detail noise frequency 2 at 2 syllables/s to 6 at 6.5 syllables/s                                                                                                                                      |
| Roughness            | Loudness range                 | Spread of momentary loudness, 2–12 LU                                                                                                                                                                  |

Within those, the biome of each vertex comes from its height (beach, lowland, highland, rock, snow), a moisture noise field, its slope (steep ground is bare rock) and latitude (polar ice), mixed in OKLab so blends stay vivid.

## Moons and rings

- **Moons:** one for every phrase after the first (up to four), sized by that phrase's length. Each appears when its phrase begins during the growth.
- **Rings:** when the voice rises 3 semitones or more at the very end, like a question. Wider for a bigger rise.

## Day length

The recording's length in seconds is the planet's day in hours. (This one is just for fun.)

## What is seeded, and what isn't

The seed is the first 32 bits of the recording's fingerprint. It picks the track's starting longitude and weave, the continents' and coastlines' noise, the moons' orbits, the axial tilt (5°–33°) and the name. Two recordings that differ in a single sample therefore get different coastlines and names, but if they sound the same, their mountains, seas, colours, moons and rings are the same.
