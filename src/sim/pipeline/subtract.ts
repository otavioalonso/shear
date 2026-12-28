import { gaussianSmooth, robustStats } from './imageops'

/**
 * Taking one picture of a field from another, to see what is new, and
 * measuring a source against a galaxy that lies under it.
 *
 * Both rest on comparing light in the same amount of blur. Smoothing an
 * image whose stars are σ wide with a Gaussian of width √(T² − σ²) leaves
 * them T wide, whatever σ was, and every galaxy just as it would look
 * through a telescope of blur T. (Star images are taken as Gaussian here.
 * Their faint outskirts are alike in all frames of one telescope, and what
 * little that leaves is measured on stars.)
 */

/** Blur at which light is compared, σ in pixels: 1.7 times that of a sharp frame, so that a poor one can still be matched. */
export const COMMON_BLUR = 1.6
const weightWidth = (sigma: number) => Math.sqrt(Math.max(0.6, COMMON_BLUR ** 2 - sigma ** 2))

/** Light at (x, y) of an image, through the common blur: the total of a star there, and for a galaxy its brightness there times 2πT². Null if part of it lies outside. */
export function lightAt(img: ArrayLike<number>, w: number, h: number, x: number, y: number, sigma: number): number | null {
  const s = weightWidth(sigma), r = Math.ceil(4 * s), cx = Math.round(x), cy = Math.round(y)
  if (cx - r < 0 || cy - r < 0 || cx + r >= w || cy + r >= h) return null
  // Weights that add up to one on the pixels themselves: where in its pixel the centre lies then makes no difference to the sky or a wide galaxy.
  const wx: number[] = [], wy: number[] = []
  let sx = 0, sy = 0
  for (let d = -r; d <= r; d++) { sx += wx[d + r] = Math.exp(-0.5 * ((cx + d - x) / s) ** 2); sy += wy[d + r] = Math.exp(-0.5 * ((cy + d - y) / s) ** 2) }
  let sum = 0
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) sum += (img[(cy + j) * w + cx + i] * wx[i + r] * wy[j + r]) / (sx * sy)
  return sum * 2 * Math.PI * COMMON_BLUR ** 2
}
/** What noise of 1 in every pixel makes in lightAt. */
export const lightNoise = (sigma: number) => (Math.sqrt(Math.PI) * COMMON_BLUR ** 2) / weightWidth(sigma)
/** Variance that a source of a given light adds through its own photons, over the light times the light of one electron: Σ P W² / (Σ P W)², P the star's image. */
export function ownNoise(sigma: number): number {
  const s = weightWidth(sigma)
  return (COMMON_BLUR ** 4 / s ** 4) * ((s * s) / 2 / (sigma ** 2 + (s * s) / 2))
}

/** A picture with its place on the sky. Pixels in nJy, sky subtracted. */
export interface Sheet {
  w: number
  h: number
  pixels: Float32Array
  /** Non-zero: not to be trusted. */
  mask?: Uint8Array
  /** σ of star images, pixels. */
  sigma: number
  /** nJy a pixel of the sky that was subtracted: what makes the noise. */
  sky: number
  /** deg */
  toSky(x: number, y: number): [number, number]
  toPixel(ra: number, dec: number): [number, number]
}

const LANCZOS = 3
const lanczos = (x: number) => (x === 0 ? 1 : Math.abs(x) >= LANCZOS ? 0 : (LANCZOS * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / LANCZOS)) / (Math.PI * x) ** 2)
/** Pixels between the points where the place on the other sheet is worked out; straight in between (a flat chip on a flat patch of sky: good to 0.001 pixels). */
const STEP = 64

/** `from`'s light on the pixels of `on`; NaN where there is none to be trusted. Lanczos's interpolation: the sharpest there is without ringing far. */
export function layOver(from: Sheet, on: Sheet, into: Float32Array = new Float32Array(on.w * on.h).fill(NaN)): Float32Array {
  const gx = Math.ceil(on.w / STEP) + 1, gy = Math.ceil(on.h / STEP) + 1, px = new Float64Array(gx * gy), py = new Float64Array(gx * gy)
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) [px[j * gx + i], py[j * gx + i]] = from.toPixel(...on.toSky(i * STEP, j * STEP))
  const kx = new Float64Array(2 * LANCZOS), ky = new Float64Array(2 * LANCZOS)
  for (let y = 0; y < on.h; y++) for (let x = 0; x < on.w; x++) {
    const i = Math.floor(x / STEP), j = Math.floor(y / STEP), u = x / STEP - i, v = y / STEP - j, k = j * gx + i
    const mix = (a: Float64Array) => (1 - v) * ((1 - u) * a[k] + u * a[k + 1]) + v * ((1 - u) * a[k + gx] + u * a[k + gx + 1])
    const X = mix(px), Y = mix(py), ix = Math.floor(X), iy = Math.floor(Y)
    if (ix < LANCZOS - 1 || iy < LANCZOS - 1 || ix + LANCZOS >= from.w || iy + LANCZOS >= from.h) continue
    let sx = 0, sy = 0, sum = 0, bad = false
    for (let d = 0; d < 2 * LANCZOS; d++) { sx += kx[d] = lanczos(X - (ix + d - LANCZOS + 1)); sy += ky[d] = lanczos(Y - (iy + d - LANCZOS + 1)) }
    for (let b = 0; b < 2 * LANCZOS && !bad; b++) {
      const row = (iy + b - LANCZOS + 1) * from.w + ix - LANCZOS + 1
      let line = 0
      for (let a = 0; a < 2 * LANCZOS; a++) { line += kx[a] * from.pixels[row + a]; if (from.mask?.[row + a]) bad = true }
      sum += line * ky[b]
    }
    if (!bad) into[y * on.w + x] = sum / (sx * sy)
  }
  return into
}

export interface NewLight { x: number, y: number, flux: number, err: number }

/** Pixels around anything masked that are not searched either. */
const GROW = 4

/**
 * What is in `after` and not in `before` (already laid over it): peaks of
 * the difference, both at the common blur, `threshold` times their error
 * high. The error: the noise on empty sky, as it is found; the photons of
 * what was there before; and `leftover` of its light, for no star subtracts
 * perfectly. `flux` is off by what the stars' outskirts do not share with a
 * Gaussian (calibrate it with lightAt on stars).
 */
export function findNew(after: Sheet, before: Float32Array, sigmaBefore: number, threshold: number, leftover: number): { lights: NewLight[], difference: Float32Array, noise: number } {
  const { w, h } = after, n = w * h, bad = new Uint8Array(n)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (!(after.mask?.[i]) && !Number.isNaN(before[i])) continue
    for (let v = Math.max(0, y - GROW); v <= Math.min(h - 1, y + GROW); v++) for (let u = Math.max(0, x - GROW); u <= Math.min(w - 1, x + GROW); u++) bad[v * w + u] = 1
  }
  const old = Float32Array.from(before, v => (Number.isNaN(v) ? 0 : v)), difference = after.pixels.map((v, i) => (Number.isNaN(before[i]) ? 0 : v - old[i]))
  const a = gaussianSmooth(after.pixels, w, h, weightWidth(after.sigma)), b = gaussianSmooth(old, w, h, weightWidth(sigmaBefore))
  const area = 2 * Math.PI * COMMON_BLUR ** 2, d = a.map((v, i) => (v - b[i]) * area)
  const noise = robustStats(d.filter((_, i) => !bad[i])).sigma
  const errAt = (i: number) => Math.sqrt(noise ** 2 * (1 + Math.max(0, a[i] + b[i]) / 2 / after.sky) + (leftover * area * Math.max(0, b[i])) ** 2)
  const lights: NewLight[] = []
  for (let y = 5; y < h - 5; y++) for (let x = 5; x < w - 5; x++) {
    const i = y * w + x, v = d[i]
    if (bad[i] || v < threshold * noise) continue
    const err = errAt(i)
    if (v < threshold * err) continue
    // The highest around; and what was moved, not added, leaves a hole beside the hill.
    let top = true, hole = 0
    for (let q = -4; q <= 4 && top; q++) for (let p = -4; p <= 4; p++) {
      const o = d[i + q * w + p]
      if (o > v || (o === v && (q < 0 || (q === 0 && p < 0)))) { top = false; break }
      if (o < hole) hole = o
    }
    if (!top || -hole > 0.4 * v) continue
    // One pixel alone is a hot pixel or a cosmic ray: a star's brightest has at most a quarter of its light.
    let near = 0, most = 0
    for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const o = difference[i + q * w + p]; near += o; most = Math.max(most, o) }
    if (most > 0.45 * near) continue
    // The middle, by a parabola through the peak and its neighbours.
    const mid = (l: number, r: number) => (0.5 * (l - r)) / (l - 2 * v + r)
    lights.push({ x: x + mid(d[i - 1], d[i + 1]), y: y + mid(d[i - w], d[i + w]), flux: v, err })
  }
  return { lights: lights.sort((p, q) => q.flux / q.err - p.flux / p.err), difference, noise }
}
