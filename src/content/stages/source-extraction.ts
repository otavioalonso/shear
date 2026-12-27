import type { Stage } from '../../sim/pipeline/stage'
import { MASK } from '../../sim/pipeline/image'
import {
  apertureSum, backgroundMap, centroid, deblend, findComponents, gaussianSmooth, robustStats,
} from '../../sim/pipeline/imageops'
import { addPsf, buildPsf } from '../../sim/optics/psf'
import { gaussian } from '../../sim/random'
import { KIND, imageOf, isCalibratedImage, type SourceCatalog } from '../products'

interface Detection { x: number, y: number, peak: number, area: number, blended: boolean }

/**
 * Find sources: subtract a smooth background, smooth with a kernel about the
 * size of a star (a matched filter), and keep groups of pixels above a
 * threshold in units of the background noise. Groups with several peaks are
 * split into their stars.
 */
function detect(
  img: Float32Array, w: number, h: number, mesh: number, threshold: number, minArea: number, smooth: boolean,
  mask?: Uint8Array,
): { sources: Detection[], sub: Float32Array, noise: number, background: number } {
  const bg = backgroundMap(img, w, h, mesh, mask)
  const sub = img.map((v, i) => v - bg[i])
  const stats = robustStats(sub)
  const filtered = smooth ? gaussianSmooth(sub, w, h, 1) : sub
  // Noise of the filtered image, measured the same way.
  const fNoise = smooth ? robustStats(filtered).sigma : stats.sigma
  const comps = findComponents(filtered, w, h, threshold * fNoise, minArea, mask)
  // Noise of a filtered pixel of value v: background and photon noise, averaged down by the filter.
  const averaged = fNoise / stats.sigma
  const sigmaAt = (v: number) => averaged * Math.sqrt(Math.max(0, v) + stats.sigma ** 2)
  const sources = comps.flatMap(c => {
    const parts = deblend(filtered, w, h, c, sigmaAt, mask).filter(p => p.length >= minArea)
    return parts.map(p => ({ ...centroid(sub, w, p), area: p.length, blended: parts.length > 1 }))
  })
  return { sources, sub, noise: stats.sigma, background: robustStats(bg).median }
}

export const stage: Stage = {
  id: 'source-extraction',
  version: '2',
  name: 'Source extraction',
  description:
    'Find the stars in a calibrated frame and measure their positions and fluxes. Fake stars are planted to '
    + 'measure how faint you can still find them, and the negative image shows how many detections are noise.',
  inputs: [{ name: 'image', label: 'Calibrated frame', kind: KIND.IMAGE, accepts: isCalibratedImage }],
  params: {
    threshold: { type: 'number', label: 'Detection threshold', default: 5, min: 1.5, max: 50, step: 0.5, unit: 'σ',
      help: 'Lower finds fainter stars, and more noise.' },
    minArea: { type: 'number', label: 'Minimum area', default: 3, min: 1, max: 50, step: 1, unit: 'pixels' },
    smooth: { type: 'boolean', label: 'Matched filter', default: true,
      help: 'Smooth with a star-sized kernel before thresholding: faint stars stand out from pixel noise.' },
    mesh: { type: 'number', label: 'Background mesh', default: 64, min: 8, max: 512, step: 8, unit: 'pixels' },
    aperture: { type: 'number', label: 'Aperture radius', default: 3, min: 1, max: 15, step: 0.5, unit: 'pixels' },
    fakes: { type: 'number', label: 'Fake stars to plant', default: 300, min: 0, max: 3000, step: 50 },
  },
  outputKinds: [KIND.SOURCE_CATALOG],
  run(inputs, params, ctx) {
    const product = inputs.image[0]
    const img = imageOf(product)
    const { width: w, height: h, header } = img
    const threshold = params.threshold as number
    const minArea = params.minArea as number
    const smooth = params.smooth as boolean
    const mesh = params.mesh as number
    const r = params.aperture as number

    const found = detect(img.pixels, w, h, mesh, threshold, minArea, smooth, img.mask)
    const cat: SourceCatalog = {
      image: product.id, header, width: w, height: h,
      x: [], y: [], flux: [], fluxErr: [], peak: [], area: [], flags: [],
      apertureRadius: r, background: found.background, noise: found.noise,
    }
    for (const s of found.sources) {
      const ap = apertureSum(found.sub, w, h, s.x, s.y, r, img.mask)
      const edge = s.x < r || s.y < r || s.x > w - 1 - r || s.y > h - 1 - r
      cat.x.push(+s.x.toFixed(3))
      cat.y.push(+s.y.toFixed(3))
      cat.flux.push(+ap.sum.toFixed(2))
      cat.fluxErr.push(+Math.sqrt(Math.max(0, ap.sum) + ap.n * found.noise ** 2).toFixed(2))
      cat.peak.push(+s.peak.toFixed(2))
      cat.area.push(s.area)
      cat.flags.push(ap.flagged | (edge ? MASK.EDGE : 0) | (s.blended ? MASK.BLENDED : 0))
    }

    // False detections: the same search on the negated image finds only noise.
    const negated = img.pixels.map(v => -v + 2 * found.background)
    const falseCount = detect(negated, w, h, mesh, threshold, minArea, smooth, img.mask).sources.length

    // Completeness: plant fake stars through the instrument's PSF, look again.
    const inst = ctx.instrument(header.instrumentId)
    const nFakes = params.fakes as number
    const bins = 12
    const lo = Math.log10(Math.max(1, 3 * found.noise))
    const hi = lo + 3.5
    const planted = new Array(bins).fill(0)
    const recovered = new Array(bins).fill(0)
    if (inst && nFakes > 0) {
      const psf = buildPsf(inst)
      const withFakes = Float32Array.from(img.pixels)
      const fakes: { x: number, y: number, bin: number }[] = []
      const added = new Float32Array(w * h)
      for (let k = 0; k < nFakes; k++) {
        const x = 10 + ctx.random() * (w - 20)
        const y = 10 + ctx.random() * (h - 20)
        const bin = Math.floor(ctx.random() * bins)
        const flux = Math.pow(10, lo + ((bin + ctx.random()) * (hi - lo)) / bins)
        addPsf(psf, added, w, h, x, y, flux)
        fakes.push({ x, y, bin })
        planted[bin]++
      }
      for (let i = 0; i < added.length; i++) {
        if (added[i] > 0) withFakes[i] += added[i] + Math.sqrt(added[i]) * gaussian(ctx.random)
      }
      const again = detect(withFakes, w, h, mesh, threshold, minArea, smooth, img.mask).sources
      // Grid lookup of detections near each fake.
      const cell = 4
      const gw = Math.ceil(w / cell)
      const grid = new Map<number, Detection[]>()
      for (const d of again) {
        const key = Math.floor(d.y / cell) * gw + Math.floor(d.x / cell)
        grid.set(key, [...(grid.get(key) ?? []), d])
      }
      for (const f of fakes) {
        const cx = Math.floor(f.x / cell), cy = Math.floor(f.y / cell)
        let hit = false
        for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) {
          for (const d of grid.get((cy + dy) * gw + cx + dx) ?? []) {
            if (Math.hypot(d.x - f.x, d.y - f.y) < 1.5) { hit = true; break }
          }
        }
        if (hit) recovered[f.bin]++
      }
    }
    const fluxes = planted.map((_, b) => Math.pow(10, lo + ((b + 0.5) * (hi - lo)) / bins))
    const completeness = planted.map((n, b) => (n ? recovered[b] / n : 0))
    let half: number | null = null
    for (let b = 0; b < bins; b++) if (completeness[b] >= 0.5) { half = fluxes[b]; break }

    const n = cat.x.length
    const falseFraction = n ? falseCount / n : 1
    const passed = n >= 30 && falseFraction < 0.1
    return {
      outputs: [{ kind: KIND.SOURCE_CATALOG, data: cat }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Sources found', value: n, pass: n >= 30 },
        { type: 'value', label: 'False detections (negative image)', value: falseCount,
          pass: falseFraction < 0.1, help: 'Detections in the negated frame: pure noise. Keep them under 10 % of the sources.' },
        { type: 'value', label: 'Background', value: +found.background.toFixed(1), unit: 'e⁻/pixel' },
        { type: 'value', label: 'Background noise', value: +found.noise.toFixed(2), unit: 'e⁻/pixel' },
        ...(half !== null ? [{ type: 'value' as const, label: '50 % completeness', value: Math.round(half), unit: 'e⁻' }] : []),
        ...(nFakes > 0 && inst ? [{
          type: 'curve' as const, label: 'Completeness (planted fake stars)', x: fluxes.map(f => +f.toFixed(1)),
          y: completeness.map(c => +c.toFixed(3)), xLabel: 'flux (e⁻)', yLabel: 'fraction found', logX: true,
        }] : []),
      ],
    }
  },
}
