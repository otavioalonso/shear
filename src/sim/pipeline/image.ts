/**
 * Images as data products. Pixels are row-major: pixel (x, y) is
 * pixels[y * width + x], (0, 0) the first pixel.
 */
export interface Image {
  width: number
  height: number
  unit: 'ADU' | 'e-' | 'relative'
  pixels: Float32Array
  /** Non-zero marks a pixel not to be trusted (bit 1 saturated, 2 cosmic ray, 4 hot, 8 edge). */
  mask?: Uint8Array
  header: ImageHeader
}

export const MASK = { SATURATED: 1, COSMIC: 2, HOT: 4, EDGE: 8, BLENDED: 16 } as const

export interface ImageHeader {
  frame: 'science' | 'bias' | 'dark' | 'flat' | 'master-bias' | 'master-dark' | 'master-flat'
  exposure: number          // s
  instrumentId: string
  structureId: string
  jobId: string
  /** What the observer called the field, if anything. */
  target?: string
  startJD: number
  filter: string
  /** Which chip of a mosaic camera; its own pointing is then below. */
  chip?: number
  /** Where the mount says it pointed (deg); not exactly where it did. */
  pointing: { ra: number, dec: number, rotation: number }
  pixelScale: number        // arcsec per pixel, from the design
  gain: number              // e⁻ per ADU
  readNoise: number         // e⁻
  saturation: number        // ADU at full well
  /** Observer's heliocentric position at mid-exposure (ICRS, AU), for parallax work. */
  observerAU: [number, number, number]
  /** The focuser's reading during the exposure, mm (telescopes with a focuser). */
  focuser?: number
}
