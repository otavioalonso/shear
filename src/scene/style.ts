import { settings } from './settings'

/**
 * How the view departs from what the simulation says, if at all. `natural`
 * draws colours, haze and glare as they are; `vivid` is bolder: saturated
 * colour, brighter haze, bigger glare. Every exaggeration is a named factor
 * here. Nothing in src/sim/ or src/content/ uses this file: images,
 * measurements and data are never stylised.
 */
export interface Style {
  /** Colour saturation of the ground (1 = as measured). */
  saturation: number
  /** Brightness of the haze's glow in the sky (1 = single scattering). */
  hazeBoost: number
  /** Haze between you and the land: how many times the real one's extinction (1 = as it is, about 2 % over the whole sky). */
  aerialPerspective: number
  /**
   * Light of the night on the land, as irradiance in scene units (the Sun's is 3): what the dark-adapted eye makes
   * of starlight, which is really a hundred-thousandth of sunlight and would be black on any screen.
   */
  nightLight: number
  /** Light scattered in the lens and eye: the share that goes into the glow. */
  bloom: number
  /** Brightness of the Milky Way, as perceived (see MilkyWay.tsx). */
  milkyWay: number
  /** Colour grade after the film curve: saturation (1 = none added) and contrast (1 = none added). */
  gradeSaturation: number
  gradeContrast: number
}
const STYLES: Record<'natural' | 'vivid', Style> = {
  // The film curve (AgX) greys what is bright and flattens contrast; the grade gives back what it took.
  natural: { saturation: 1, hazeBoost: 1, aerialPerspective: 1, nightLight: 0.08, bloom: 0.035, milkyWay: 1, gradeSaturation: 1.18, gradeContrast: 1.12 },
  vivid: { saturation: 1.75, hazeBoost: 4, aerialPerspective: 40, nightLight: 0.1, bloom: 0.08, milkyWay: 1.6, gradeSaturation: 1.45, gradeContrast: 1.15 },
}
export const style = (): Style => STYLES[settings.look]

/**
 * The colours of the surface materials, as seen (linear RGB, before albedo):
 * tholins are red-brown, nitrogen ice white with a hint of blue, methane
 * frost white with a pinkish cast, water ice bedrock blue-grey (New Horizons
 * MVIC colour images of Pluto). Scaled by each material's albedo
 * (src/sim/terrain.ts MATERIAL_ALBEDO).
 */
export const PALETTE: Record<'tholin' | 'nitrogen' | 'methane' | 'water', [number, number, number]> = {
  tholin: [1.0, 0.5, 0.27],
  nitrogen: [0.97, 0.98, 1.0],
  methane: [1.0, 0.9, 0.92],
  water: [0.82, 0.9, 1.0],
}
