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
 * sub-pixel offsets; each stamp is (2R + 1)² pixels and sums to 1 (light in
 * the Airy wings beyond R pixels, well under 1 %, is folded back in).
 * Monochromatic: the real pattern blurs over the filter's width.
 */
export interface PsfModel {
  radius: number          // R, pixels
  size: number            // 2R + 1
  sub: number             // S
  stamps: Float32Array[]  // [k * S + l] for x offset k, y offset l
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

export function buildPsf(inst: Instrument, sub = 5): PsfModel {
  const key = JSON.stringify([inst.aperture, inst.obstruction, inst.focalLength, inst.filter.lambdaEff,
    inst.opticalBlur, inst.pointingJitter, inst.detector.pixelSize, sub])
  const hit = cache.get(key)
  if (hit) return hit

  const p = pixelScaleArcsec(inst)
  const lambda = inst.filter.lambdaEff * 1e-9
  const lOverD = lambda / inst.aperture / ARCSEC // arcsec
  const sigma = Math.hypot(inst.opticalBlur, inst.pointingJitter)
  const h = Math.min(p / 6, lOverD / 4, sigma > 0 ? sigma / 2 : Infinity)
  const R = Math.max(2, Math.ceil((3 * lOverD + 4 * sigma) / p))
  const M = Math.ceil(((R + 1) * p) / h)
  const G = 2 * M + 1

  // Airy pattern on the fine grid.
  let grid = new Float64Array(G * G)
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const r = Math.hypot(i - M, j - M) * h * ARCSEC
      grid[j * G + i] = airy(r, inst.aperture, lambda, inst.obstruction)
    }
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
  const fwhm = 2 * (half - M) * h

  // Pixel-integrated stamps for each sub-pixel offset.
  const size = 2 * R + 1
  const stamps: Float32Array[] = []
  for (let k = 0; k < sub; k++) {
    for (let l = 0; l < sub; l++) {
      const fx = -0.5 + (k + 0.5) / sub
      const fy = -0.5 + (l + 0.5) / sub
      const stamp = new Float64Array(size * size)
      for (let j = 0; j < G; j++) {
        const py = Math.round(fy + ((j - M) * h) / p) + R
        if (py < 0 || py >= size) continue
        for (let i = 0; i < G; i++) {
          const px = Math.round(fx + ((i - M) * h) / p) + R
          if (px < 0 || px >= size) continue
          stamp[py * size + px] += grid[j * G + i]
        }
      }
      let total = 0
      for (const v of stamp) total += v
      stamps.push(Float32Array.from(stamp, (v) => v / total))
    }
  }

  const model: PsfModel = { radius: R, size, sub, stamps, fwhm }
  cache.set(key, model)
  return model
}

/**
 * Add `flux` spread by the PSF, centred at pixel (x, y), into a row-major
 * image of width w and height h.
 */
export function addPsf(psf: PsfModel, img: Float32Array | Float64Array, w: number, h: number, x: number, y: number, flux: number): void {
  const cx = Math.round(x)
  const cy = Math.round(y)
  const k = Math.min(psf.sub - 1, Math.max(0, Math.floor((x - cx + 0.5) * psf.sub)))
  const l = Math.min(psf.sub - 1, Math.max(0, Math.floor((y - cy + 0.5) * psf.sub)))
  const stamp = psf.stamps[k * psf.sub + l]
  const R = psf.radius
  for (let j = 0; j < psf.size; j++) {
    const yy = cy + j - R
    if (yy < 0 || yy >= h) continue
    for (let i = 0; i < psf.size; i++) {
      const xx = cx + i - R
      if (xx < 0 || xx >= w) continue
      img[yy * w + xx] += flux * stamp[j * psf.size + i]
    }
  }
}
