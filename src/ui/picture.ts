import { mosaicPicture } from '../content/mosaic'
import { KIND, imageOf, type ColourImage, type MassMap, type MosaicExposure, type ShearFields } from '../content/products'
import { robustStats } from '../sim/pipeline/imageops'
import type { DataProduct } from '../sim/products'

/** A product that is itself a picture, ready to draw: how big, and the colour of each pixel (0–255), row 0 at the bottom. */
export interface Picture {
  width: number
  height: number
  /** Colour of the pixel at index k, into `out`. */
  paint(k: number, out: [number, number, number]): void
}

export const isPicture = (p: DataProduct) =>
  p.kind === KIND.IMAGE || p.kind === KIND.MOSAIC_EXPOSURE || isColour(p)
/** Its colours are its own. */
export const isColour = (p: DataProduct) => p.kind === KIND.COLOUR_IMAGE || p.kind === KIND.MASS_MAP || p.kind === KIND.SHEAR_FIELDS

/**
 * Pixels of one filter are stretched with an inverse hyperbolic sine from
 * just below the background to far above it: faint and bright stars both
 * visible. Colour images were stretched when they were made.
 */
export function pictureOf(p: DataProduct): Picture | null {
  if (isColour(p)) {
    const { width, height, rgb } = p.kind !== KIND.COLOUR_IMAGE ? (p.data as MassMap | ShearFields).picture : p.data as ColourImage
    return { width, height, paint: (k, out) => { out[0] = rgb[3 * k]; out[1] = rgb[3 * k + 1]; out[2] = rgb[3 * k + 2] } }
  }
  if (!isPicture(p)) return null
  const { width, height, pixels } = p.kind === KIND.IMAGE ? imageOf(p) : mosaicPicture(p.data as MosaicExposure)
  if (!pixels.length) return null
  const { median, sigma } = robustStats(pixels.some(Number.isNaN) ? pixels.filter(v => !Number.isNaN(v)) : pixels, 50000)
  const lo = median - 2 * sigma, soft = Math.max(1e-6, 3 * sigma), hi = median + 400 * sigma
  const norm = Math.asinh((hi - lo) / soft)
  return {
    width, height,
    paint(k, out) {
      const v = pixels[k] // NaN between a mosaic's chips: black
      const s = v > lo ? Math.min(1, Math.asinh((v - lo) / soft) / norm) : 0
      out[0] = out[1] = out[2] = Math.round(255 * s)
    },
  }
}
