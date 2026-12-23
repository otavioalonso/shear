/**
 * Art direction: where the view deliberately exaggerates what the
 * simulation says, so the world reads bolder and warmer (saturated colour,
 * brighter haze, bigger glare). Every exaggeration is a named factor here.
 * Nothing in src/sim/ or src/content/ uses this file: images, measurements
 * and data are never stylised.
 */
export const STYLE = {
  /** Colour saturation of surface materials (1 = as measured). */
  saturation: 1.75,
  /** Brightness of the haze glow (1 = single-scattering estimate). */
  hazeBoost: 4,
  /** Size of the Sun's glare, in solar radii. */
  sunGlare: 400,
  /** Strength of the glow around bright things (bloom; 0 = none). */
  bloom: 0.55,
  /** How bright (after the eye's exposure, before the tone curve) something must be to glow. */
  bloomThreshold: 1.1,
  /**
   * Aerial perspective: distant ground fades into the haze this many times
   * faster than the real haze's extinction would make it (about 2 % over
   * the whole sky at this pressure, too little to see).
   */
  aerialPerspective: 40,
  /** Brightness of the Milky Way, as perceived (see MilkyWay.tsx). */
  milkyWay: 1.6,
  /** Colour grade after the tone curve: saturation added (0 = none, 1 = double). */
  gradeSaturation: 0.22,
  /** Colour grade: contrast added (0 = none). */
  gradeContrast: 0.08,
}

/**
 * The colours of the surface materials, as seen (linear RGB, before albedo):
 * tholins are red-brown, nitrogen ice white with a hint of blue, methane
 * frost white with a pinkish cast, water ice bedrock blue-grey (New Horizons
 * MVIC colour images of Pluto). Scaled by each material's albedo
 * (src/sim/terrain.ts MATERIAL_ALBEDO) and then saturated by STYLE.
 */
export const PALETTE: Record<'tholin' | 'nitrogen' | 'methane' | 'water', [number, number, number]> = {
  tholin: [1.0, 0.5, 0.27],
  nitrogen: [0.97, 0.98, 1.0],
  methane: [1.0, 0.9, 0.92],
  water: [0.82, 0.9, 1.0],
}
