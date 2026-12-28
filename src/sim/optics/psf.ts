import { ARCSEC } from '../astro/constants'
import { besselJ1 } from './bessel'
import { pixelScaleArcsec, type Instrument } from './instrument'

/**
 * Point-spread function of an instrument: the diffraction pattern of its
 * aperture (Airy, with central obstruction) at the filter's effective
 * wavelength, convolved with a Gaussian for optical aberrations and pointing
 * jitter, then integrated over square pixels.
 *
 * Stars rarely sit at pixel centres, so the PSF is tabulated for S × S
 * sub-pixel offsets, and a star is drawn by interpolating between the four
 * nearest: its centre is then exact, at the cost of a blur of at most
 * 0.5/S pixel, in quadrature (0.1 pixel for S = 5: half a per cent of the
 * size of a 2-pixel star; S = 10, and a quarter of that, for cameras used to
 * measure shapes). Each stamp is (2R + 1)² pixels and sums to 1 (light in
 * the Airy wings beyond R pixels, well under 1 %, is folded back in).
 * Monochromatic: the real pattern blurs over the filter's width.
 *
 * Images that are not round (Instrument.imageShape): the Gaussian's
 * covariance is then s² (1 + δ₁, δ₂; δ₂, 1 − δ₁), and since blurring by a
 * little more covariance dC adds ½ Σ dCij ∂i∂j to an image, the PSF is the
 * round one plus δ₁ and δ₂ times two fixed patterns. What this leaves out
 * is of order δ²: 0.4 % of it at δ = 0.06.
 */
export interface PsfModel {
  radius: number          // R, pixels
  size: number            // 2R + 1
  sub: number             // S
  stamps: Float32Array[]  // [k * S + l] for x offset k, y offset l
  /** What each unit of δ₁ and δ₂ adds, likewise; only for instruments with an imageShape. */
  stretch?: [Float32Array[], Float32Array[]]
  fwhm: number            // arcsec, of the continuous PSF before pixelisation
}

/** Airy intensity (peak 1) at angle theta (rad) for diameter D (m), wavelength λ (m), obstruction ε. */
export function airy(theta: number, D: number, lambda: number, eps = 0): number {
  const x = (Math.PI * D * theta) / lambda
  if (x < 1e-8) return 1
  const a = (2 * besselJ1(x)) / x
  if (eps <= 0) return a * a
  const b = (2 * besselJ1(eps * x)) / (eps * x)
  const amp = (a - eps * eps * b) / (1 - eps * eps)
  return amp * amp
}

const cache = new Map<string, PsfModel>()

export function buildPsf(inst: Instrument, sub = inst.imageShape ? 10 : 5): PsfModel {
  const key = JSON.stringify([inst.aperture, inst.obstruction, inst.focalLength, inst.filter.lambdaEff,
    inst.opticalBlur, inst.pointingJitter, inst.detector.pixelSize, sub, !!inst.imageShape])
  const hit = cache.get(key)
  if (hit) return hit

  const p = pixelScaleArcsec(inst)
  const lambda = inst.filter.lambdaEff * 1e-9
  const lOverD = lambda / inst.aperture / ARCSEC // arcsec
  const sigma = Math.hypot(inst.opticalBlur, inst.pointingJitter)
  let h = Math.min(p / 6, lOverD / 4, sigma > 0 ? sigma / 2 : Infinity)
  const R = Math.max(2, Math.ceil((3 * lOverD + 4 * sigma) / p))
  let M = Math.ceil(((R + 1) * p) / h)
  let G = 2 * M + 1

  // Airy pattern on the fine grid.
  let grid = new Float64Array(G * G)
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const r = Math.hypot(i - M, j - M) * h * ARCSEC
      grid[j * G + i] = airy(r, inst.aperture, lambda, inst.obstruction)
    }
  }

  // Where the blur is much wider than the diffraction core (a large
  // telescope), the grid need not stay that fine: sum it in blocks an eighth
  // of the blur's σ wide. That widens the image's variance by a twelfth of a
  // block squared: σ by under 0.1 %.
  const block = 2 * Math.floor((sigma / 8 / h - 1) / 2) + 1 // odd, so that the centre stays a sample
  if (block > 1) {
    const M2 = Math.ceil(M / block), G2 = 2 * M2 + 1
    const coarse = new Float64Array(G2 * G2)
    for (let j = 0; j < G; j++) {
      const jj = Math.round((j - M) / block) + M2
      for (let i = 0; i < G; i++) coarse[jj * G2 + Math.round((i - M) / block) + M2] += grid[j * G + i]
    }
    grid = coarse; h *= block; M = M2; G = G2
  }

  // Separable Gaussian convolution.
  if (sigma > 0) {
    const kr = Math.ceil((4 * sigma) / h)
    const kernel = new Float64Array(2 * kr + 1)
    let ks = 0
    for (let k = -kr; k <= kr; k++) ks += (kernel[k + kr] = Math.exp(-0.5 * ((k * h) / sigma) ** 2))
    for (let k = 0; k < kernel.length; k++) kernel[k] /= ks
    const tmp = new Float64Array(G * G)
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        let s = 0
        for (let k = -kr; k <= kr; k++) {
          const ii = i + k
          if (ii >= 0 && ii < G) s += kernel[k + kr] * grid[j * G + ii]
        }
        tmp[j * G + i] = s
      }
    }
    const out = new Float64Array(G * G)
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        let s = 0
        for (let k = -kr; k <= kr; k++) {
          const jj = j + k
          if (jj >= 0 && jj < G) s += kernel[k + kr] * tmp[jj * G + i]
        }
        out[j * G + i] = s
      }
    }
    grid = out
  }

  // FWHM from the profile along a row through the centre.
  const peak = grid[M * G + M]
  let half = M
  while (half < G - 1 && grid[M * G + half] > peak / 2) half++
  // Between the last sample above half the peak and the next.
  const above = grid[M * G + half - 1], below = grid[M * G + half]
  const fwhm = 2 * (half - 1 - M + (above - peak / 2) / (above - below)) * h

  // Pixel-integrated stamps for each sub-pixel offset. A sample of the fine
  // grid stands for a square of side h: where a pixel edge crosses it, its
  // light is shared between the two pixels in proportion.
  const size = 2 * R + 1
  const share = (k: number) => Array.from({ length: G }, (_, i) => {
    const lo = -0.5 + (k + 0.5) / sub + ((i - M - 0.5) * h) / p + 0.5 // the sample's lower edge, in pixels from pixel 0's lower edge
    const at = Math.floor(lo)
    return { at: at + R, here: Math.min(1, ((at + 1 - lo) * p) / h) }
  })
  const shares = Array.from({ length: sub }, (_, k) => share(k))
  /** The stamps of an image on the fine grid, each divided by its `norm` (or its own sum). */
  const pixelise = (grid: Float64Array, norm?: number[]) => {
    const stamps: Float32Array[] = [], sums: number[] = []
    for (const sx of shares) {
      // Along x first, then along y.
      const rows = new Float64Array(G * size)
      for (let j = 0; j < G; j++) {
        for (let i = 0; i < G; i++) {
          const { at, here } = sx[i], v = grid[j * G + i]
          if (at >= 0 && at < size) rows[j * size + at] += v * here
          if (at + 1 >= 0 && at + 1 < size) rows[j * size + at + 1] += v * (1 - here)
        }
      }
      for (const sy of shares) {
        const stamp = new Float64Array(size * size)
        for (let j = 0; j < G; j++) {
          const { at, here } = sy[j]
          for (let x = 0; x < size; x++) {
            const v = rows[j * size + x]
            if (at >= 0 && at < size) stamp[at * size + x] += v * here
            if (at + 1 >= 0 && at + 1 < size) stamp[(at + 1) * size + x] += v * (1 - here)
          }
        }
        let total = 0
        for (const v of stamp) total += v
        sums.push(total)
        if (norm) total = norm[sums.length - 1]
        stamps.push(Float32Array.from(stamp, (v) => v / total))
      }
    }
    return { stamps, sums }
  }
  const { stamps, sums } = pixelise(grid)
  const model: PsfModel = { radius: R, size, sub, stamps, fwhm }
  if (inst.imageShape) {
    // ½ s² (∂xx − ∂yy) and s² ∂xy of the image, by differences.
    const d1 = new Float64Array(G * G), d2 = new Float64Array(G * G), q = (sigma / h) ** 2
    for (let j = 1; j < G - 1; j++) for (let i = 1; i < G - 1; i++) {
      const k = j * G + i
      d1[k] = 0.5 * q * (grid[k + 1] + grid[k - 1] - grid[k + G] - grid[k - G])
      d2[k] = 0.25 * q * (grid[k + G + 1] + grid[k - G - 1] - grid[k + G - 1] - grid[k - G + 1])
    }
    model.stretch = [pixelise(d1, sums).stamps, pixelise(d2, sums).stamps]
  }
  cache.set(key, model)
  return model
}

/**
 * Add `flux` spread by the PSF, centred at pixel (x, y), into a row-major
 * image of width w and height h. `shape`: how far from round it is there
 * (imageShapeAt).
 */
export function addPsf(psf: PsfModel, img: Float32Array | Float64Array, w: number, h: number, x: number, y: number, flux: number, shape?: readonly [number, number]): void {
  // Stamps sit at pixel offsets −0.5 + (k + 0.5)/S: number them on across pixels, and split between neighbours.
  const S = psf.sub, R = psf.radius
  const u = (x + 0.5) * S - 0.5, v = (y + 0.5) * S - 0.5
  const u0 = Math.floor(u), v0 = Math.floor(v)
  for (const [un, wu] of [[u0, 1 - (u - u0)], [u0 + 1, u - u0]]) {
    const cx = Math.floor(un / S), k = un - cx * S
    for (const [vn, wv] of [[v0, 1 - (v - v0)], [v0 + 1, v - v0]]) {
      const cy = Math.floor(vn / S), l = vn - cy * S
      const part = flux * wu * wv
      if (part === 0) continue
      const stamp = psf.stamps[k * S + l]
      const bent = shape && psf.stretch, s1 = bent?.[0][k * S + l], s2 = bent?.[1][k * S + l]
      for (let j = 0; j < psf.size; j++) {
        const yy = cy + j - R
        if (yy < 0 || yy >= h) continue
        for (let i = 0; i < psf.size; i++) {
          const xx = cx + i - R
          if (xx < 0 || xx >= w) continue
          const q = j * psf.size + i
          img[yy * w + xx] += part * (bent ? stamp[q] + shape[0] * s1![q] + shape[1] * s2![q] : stamp[q])
        }
      }
    }
  }
}
