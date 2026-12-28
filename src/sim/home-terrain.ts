import type { TerrainParams } from './terrain'

/**
 * The home world's ground (its physics: home.ts). Rolling hills, old ridged
 * uplands, large craters and ices; and, at the scale of a walk, block
 * mountains, small craters and hummocks (relief.ts). The ranges' layout is
 * chosen so that one stands seven kilometres from where a new player
 * wakes: at 3 to 4 km high its peaks show over the horizon, which is only
 * √(2Rh) ≈ 2 km away at eye height.
 *
 * Nitrogen lies in the lowest tenth of the plains; Sputnik Planitia alone is
 * a twentieth of Pluto.
 *
 * Small craters are given the density of an old surface, N(>D) = 0.02 D⁻²,
 * a few times below the saturation seen on the Moon (Gault 1970). Pluto has
 * fewer small ones than this (Singer et al. 2019); how many a body like this
 * collects depends on where it has been, which is ours to choose.
 */
export const HOME_TERRAIN: TerrainParams = {
  seed: 'home', smooth: true,
  // The octaves stop at 22 m; the hummocks carry on from there.
  roughness: 420, baseFrequency: 24, octaves: 12, lacunarity: 2, gain: 0.5,
  mountains: { amplitude: 1400, baseFrequency: 10, octaves: 8, gain: 0.5, coverage: 0.4 },
  craters: { density: 0.003, minDiameter: 1500, maxDiameter: 120000, transitionDiameter: 10000 },
  ices: { nitrogenBelow: -140, nitrogenWander: 60, methaneAbove: 1600, tholinBelt: 30 },
  relief: {
    massifs: { seed: 'm32', amplitude: 2000, wavelength: 13000, octaves: 11, gain: 0.48, region: 60000, coverage: 0.42 },
    craters: { density: 0.02, minDiameter: 4, maxDiameter: 1500 },
    hummocks: { amplitude: 0.5, wavelength: 24, octaves: 6, gain: 0.5 },
  },
  // One over 6 cm in every 20 m² of plain, and the 2.5 power law up from there.
  boulders: { min: 0.6, max: 6, density: 0.05 * 0.06 ** 2.5 },
}
