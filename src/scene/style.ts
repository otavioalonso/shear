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
