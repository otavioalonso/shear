/**
 * Shapes of faint galaxies, and how they answer to shear: metacalibration
 * (Huff & Mandelbaum 2017; Sheldon & Huff 2017, ApJ 841, 24), the method of
 * the Dark Energy Survey.
 *
 * A galaxy's picture is divided by the star image in Fourier space, which
 * undoes the telescope's blur, and weighed with a round Gaussian of width σ
 * (which keeps the noise that this division blows up out). From that come,
 * with x north and y east of the centre in units of σ:
 *   F  = ∫ f G,  Q₁ = ∫ f (x² − y²) G,  Q₂ = ∫ f 2xy G,  T = ∫ f (x² + y²) G,
 * its shape e = (Q₁, Q₂) / F and its size T / F (0 for a star). Such an e is
 * not the shear, nor even the ellipticity: what matters is how much it
 * changes when the sky is sheared, the response R, and that can be measured
 * on the galaxy itself: shear its unblurred picture by ±STEP and measure
 * again.
 *
 * Since everything up to the division by F is a sum over the picture's
 * Fourier modes, f̂(k) Ŵ(k), and shearing f by A (β = A θ) turns f̂(k) into
 * f̂(A⁻¹k), the sum can as well be taken over f̂(k) Ŵ(A k): the weight is
 * sheared instead, exactly, with nothing resampled.
 *
 * Real shear acts before the noise is there, but this one shears the noise
 * too. The remedy of Sheldon & Huff: add as much noise again, sheared the
 * other way. It costs a factor √2 in noise.
 */

/** Side of a postage stamp, pixels: 10″ with the mosaic camera. The weight, unblurred, reaches some 6 pixels. */
export const STAMP = 24
const N = 32
/** Artificial shear. */
export const STEP = 0.01
/** The five versions of every galaxy: as it is, and with g₁ and g₂ by ±STEP. */
export const VERSIONS: readonly [number, number][] = [[0, 0], [STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]]
const OPPOSITE = [0, 2, 1, 4, 3]

/** The Fourier modes used, rad per pixel: half of the plane (the other half mirrors it), up to where the weight is nil. */
const REACH = 2.8
const modes: { at: number, mirror: number, kx: number, ky: number, count: number }[] = []
for (let b = -N / 2 + 1; b < N / 2; b++) for (let a = 0; a < N / 2; a++) {
  if (a === 0 && b < 0) continue
  const kx = (2 * Math.PI * a) / N, ky = (2 * Math.PI * b) / N
  if (kx * kx + ky * ky > REACH * REACH) continue
  modes.push({ at: ((b + N) % N) * N + a, mirror: ((N - b) % N) * N + ((N - a) % N), kx, ky, count: a || b ? 2 : 1 })
}
export const MODES = modes.length

const COS = Float64Array.from({ length: N }, (_, k) => Math.cos((2 * Math.PI * k) / N))
const SIN = Float64Array.from({ length: N }, (_, k) => -Math.sin((2 * Math.PI * k) / N))
const REVERSED = Array.from({ length: N }, (_, k) => { let r = 0; for (let b = 1, v = k; b < N; b *= 2, v >>= 1) r = r * 2 + (v & 1); return r })

/** In-place FFT of N values of (re, im), from `start` in steps of `step`. */
function fft(re: Float64Array, im: Float64Array, start: number, step: number) {
  for (let k = 0; k < N; k++) {
    const r = REVERSED[k]
    if (r > k) {
      const a = start + k * step, b = start + r * step
      let t = re[a]; re[a] = re[b]; re[b] = t
      t = im[a]; im[a] = im[b]; im[b] = t
    }
  }
  for (let half = 1; half < N; half *= 2) for (let g = 0; g < N; g += 2 * half) for (let k = 0; k < half; k++) {
    const w = (k * N) / (2 * half), a = start + (g + k) * step, b = a + half * step
    const x = re[b] * COS[w] - im[b] * SIN[w], y = re[b] * SIN[w] + im[b] * COS[w]
    re[b] = re[a] - x; im[b] = im[a] - y
    re[a] += x; im[a] += y
  }
}

export interface Spectrum { re: Float64Array, im: Float64Array }
const blank = (): Spectrum => ({ re: new Float64Array(MODES), im: new Float64Array(MODES) })

const workRe = new Float64Array(N * N), workIm = new Float64Array(N * N)
/**
 * The spectra of two real pictures at once (the trick of putting the second
 * in the imaginary part): of a stamp, STAMP × STAMP pixels with its phases
 * counted from pixel (x, y) of it, and of an N × N field of noise.
 */
export function spectra(stamp: ArrayLike<number>, x: number, y: number, noise?: ArrayLike<number>): [Spectrum, Spectrum] {
  workRe.fill(0)
  if (noise) workIm.set(noise as Float64Array)
  else workIm.fill(0)
  for (let j = 0; j < STAMP; j++) for (let i = 0; i < STAMP; i++) workRe[j * N + i] = stamp[j * STAMP + i]
  for (let j = 0; j < N; j++) fft(workRe, workIm, j * N, 1)
  for (let i = 0; i < N; i++) fft(workRe, workIm, i, N)
  const a = blank(), b = blank()
  modes.forEach((m, q) => {
    const r = workRe[m.at], s = workIm[m.at], u = workRe[m.mirror], v = workIm[m.mirror]
    // The first picture's: (Z(k) + Z*(−k)) / 2; the second's: (Z(k) − Z*(−k)) / 2i.
    const ar = (r + u) / 2, ai = (s - v) / 2, c = Math.cos(m.kx * x + m.ky * y), d = Math.sin(m.kx * x + m.ky * y)
    a.re[q] = ar * c - ai * d; a.im[q] = ar * d + ai * c
    b.re[q] = (s + v) / 2; b.im[q] = (u - r) / 2
  })
  return [a, b]
}
export const NOISE_SIZE = N * N

/** The five weights of a chip: how its pixels lie on the sky decides which mode is which. */
export interface Weights {
  /** For each version: Gaussian × mode count, and A k σ. */
  w: Float64Array[]
  ux: Float64Array[]
  uy: Float64Array[]
  /** k on the sky, rad per arcsec, north and east. */
  kx: Float64Array
  ky: Float64Array
}

/**
 * `toSky`: how far north and east (arcsec) a step of one pixel in x and y
 * goes, [north per x, north per y, east per x, east per y]. `sigma`, arcsec.
 */
export function weightsFor(toSky: readonly [number, number, number, number], sigma: number): Weights {
  const [a, b, c, d] = toSky, det = a * d - b * c
  const kx = new Float64Array(MODES), ky = new Float64Array(MODES)
  // k·x must not change: k on the sky is (Jᵀ)⁻¹ k.
  modes.forEach((m, q) => { kx[q] = (d * m.kx - c * m.ky) / det; ky[q] = (-b * m.kx + a * m.ky) / det })
  const out: Weights = { w: [], ux: [], uy: [], kx, ky }
  for (const [g1, g2] of VERSIONS) {
    const s = sigma / Math.sqrt(1 - g1 * g1 - g2 * g2) // a shear that keeps areas
    const ux = kx.map((v, q) => s * ((1 - g1) * v - g2 * ky[q])), uy = ky.map((v, q) => s * ((1 + g1) * v - g2 * kx[q]))
    out.ux.push(ux); out.uy.push(uy)
    out.w.push(ux.map((u, q) => modes[q].count * Math.exp(-0.5 * (u * u + uy[q] * uy[q]))))
  }
  return out
}

/** One exposure's view of a galaxy. */
export interface View {
  /** Spectrum of the stamp about the galaxy's place, over the star image's. */
  picture: Spectrum
  /** The same of the added noise. */
  noise?: Spectrum
  weights: Weights
  /** Its share in the sum over exposures. */
  share: number
  /** Variance of F from the pixels' noise (the added noise comes on top). */
  variance: number
}

/** Prepare a view. `noise`: r.m.s. of a pixel; `added`: a field of N × N unit normal values, or none. */
export function viewOf(
  stamp: ArrayLike<number>, x: number, y: number, star: Spectrum, weights: Weights, noise: number, share: number, added?: Float64Array,
): View {
  const [picture, extra] = spectra(stamp, x, y, added)
  let variance = 0
  for (let q = 0; q < MODES; q++) {
    const n2 = star.re[q] ** 2 + star.im[q] ** 2, a = star.re[q] / n2, b = -star.im[q] / n2
    let t = picture.re[q]
    picture.re[q] = t * a - picture.im[q] * b; picture.im[q] = t * b + picture.im[q] * a
    t = extra.re[q] * noise
    const u = extra.im[q] * noise
    extra.re[q] = t * a - u * b; extra.im[q] = t * b + u * a
    // White noise has the same power in every mode: N² pixels' worth.
    const w = weights.w[0][q]
    variance += (w * w) / modes[q].count / n2
  }
  return { picture, ...(added ? { noise: extra } : {}), weights, share, variance: variance * noise * noise * N * N }
}

export interface Shape { e1: number, e2: number, size: number, snr: number }

/** The five versions' shapes of a galaxy seen in one or more exposures, or null if its middle cannot be found. */
export function measure(views: View[]): Shape[] | null {
  const out: Shape[] = []
  let dx = 0, dy = 0, variance = 0
  for (const v of views) variance += v.share ** 2 * v.variance * (v.noise ? 2 : 1)
  for (let s = 0; s < VERSIONS.length; s++) {
    let F = 0, Q1 = 0, Q2 = 0, R = 0
    // Its middle: where the weighted x and y vanish, by Newton's method; then the moments about it.
    for (let round = 0; ; round++) {
      F = Q1 = Q2 = R = 0
      let X = 0, Y = 0, xx = 0, xy = 0, yx = 0, yy = 0
      for (const { picture, noise, weights: { w, ux, uy, kx, ky }, share } of views) {
        const o = OPPOSITE[s], ws = w[s], xs = ux[s], ys = uy[s], wo = w[o], xo = ux[o], yo = uy[o]
        for (let q = 0; q < MODES; q++) {
          const phase = kx[q] * dx + ky[q] * dy, c = share * Math.cos(phase), d = share * Math.sin(phase)
          let re = (picture.re[q] * c - picture.im[q] * d) * ws[q], im = (picture.re[q] * d + picture.im[q] * c) * ws[q]
          for (let part = 0; part < 2; part++) {
            const a = part ? xo[q] : xs[q], b = part ? yo[q] : ys[q]
            F += re; Q1 -= re * (a * a - b * b); Q2 -= 2 * re * a * b; R += re * (a * a + b * b)
            X -= im * a; Y -= im * b
            xx -= re * a * kx[q]; xy -= re * a * ky[q]; yx -= re * b * kx[q]; yy -= re * b * ky[q]
            if (!noise) break
            re = (noise.re[q] * c - noise.im[q] * d) * wo[q]; im = (noise.re[q] * d + noise.im[q] * c) * wo[q]
          }
        }
      }
      const det = xx * yy - xy * yx, mx = -(yy * X - xy * Y) / det, my = -(xx * Y - yx * X) / det
      if (Math.hypot(mx, my) < 1e-4) break
      dx += mx; dy += my
      if (round > 12 || !(Math.hypot(dx, dy) < 1)) return null
    }
    if (!(F > 0)) return null
    out.push({ e1: Q1 / F, e2: Q2 / F, size: (2 * F - R) / F, snr: F / Math.sqrt(variance) })
  }
  return out
}

/** A galaxy's response: how much e₁ and e₂ change per unit of shear (the mean of the two directions' own). */
export const responseOf = (s: Shape[]): [number, number] => [(s[1].e1 - s[2].e1) / (2 * STEP), (s[3].e2 - s[4].e2) / (2 * STEP)]

/**
 * Which galaxies to use: least signal to noise and least size (0 is a star). The cuts are soft, a weight that rises from 0 to 1 around
 * each: with hard ones the few galaxies that hop over them when sheared
 * would add more noise than all the rest.
 */
export interface Cuts { snr: number, size: number }
const rise = (v: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t) }
export const weightOf = (s: Shape, c: Cuts) =>
  rise(s.snr, 0.8 * c.snr, 1.2 * c.snr) * rise(s.size, c.size - 0.1, c.size + 0.1)

export interface MeanShear {
  g1: number, g2: number, error: number
  /** Galaxies with any weight, and how many of full weight they are worth: (Σw)² / Σw². */
  n: number, effective: number
  /** Response of the shapes, and of the selection. */
  shape: number, selection: number
}

/**
 * The shear of many galaxies: their mean e over their mean response. The
 * selection responds too: a galaxy just under a cut may pass once sheared.
 * So the weights are worked out again for each sheared version, and the
 * change of the mean (unsheared) e between them is added to the response.
 */
export function meanShear(all: Shape[][], cuts: Cuts): MeanShear {
  const mean = (version: number, of: (s: Shape[]) => number) => {
    let sum = 0, n = 0
    for (const s of all) { const w = weightOf(s[version], cuts); if (w > 0) { sum += w * of(s); n += w } }
    return sum / Math.max(1e-9, n)
  }
  const shape = 0.5 * (mean(0, s => responseOf(s)[0]) + mean(0, s => responseOf(s)[1]))
  const selection = 0.5 * ((mean(1, s => s[0].e1) - mean(2, s => s[0].e1)) + (mean(3, s => s[0].e2) - mean(4, s => s[0].e2))) / (2 * STEP)
  let n = 0, w1 = 0, w2 = 0
  for (const s of all) { const w = weightOf(s[0], cuts); if (w > 0) { n++; w1 += w; w2 += w * w } }
  const effective = w2 > 0 ? (w1 * w1) / w2 : 0, R = shape + selection
  const scatter = Math.sqrt(mean(0, s => (s[0].e1 ** 2 + s[0].e2 ** 2) / 2))
  return { g1: mean(0, s => s[0].e1) / R, g2: mean(0, s => s[0].e2) / R, error: scatter / Math.sqrt(Math.max(1, effective)) / Math.abs(R), n, effective, shape, selection }
}
