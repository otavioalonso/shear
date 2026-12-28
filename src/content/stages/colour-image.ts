import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../../sim/astro/constants'
import type { Stage } from '../../sim/pipeline/stage'
import { AB_NJY, KIND, fieldName, fieldOf, type ColourImage, type MosaicExposure } from '../products'
import { fromStandard, tangentPlane, toStandard } from '../../sim/sky/projection'

/** Which filters stand for red, green and blue. */
const PALETTES: Record<string, [string, string, string]> = {
  'i r g': ['i', 'r', 'g'], 'z i r': ['z', 'i', 'r'], 'z r g': ['z', 'r', 'g'],
}
/** How much of a filter's light (f_ν) makes white, relative to the others: the SDSS's choice for g, r, i, which makes a galaxy like ours about white; z as i. */
const WEIGHT: Record<string, number> = { g: 7.8, r: 5.7, i: 4.9, z: 4.9 }

/**
 * A colour picture as astronomers make them (Lupton et al. 2004, PASP 116,
 * 133): the brightness I, the mean of the three filters, is stretched by
 * asinh(Q I) / Q, so that faint and bright things both show, and all three
 * colours are scaled alike, so that a star's hue does not fade to white
 * where it is bright. The frames are laid on one grid by their own plate
 * solutions, each pixel the exposure-weighted mean of the frames that cover
 * it; the gaps between the chips stay black unless another frame fills them.
 */
export const stage: Stage = {
  id: 'colour-image',
  version: '1',
  name: 'Colour picture',
  description:
    'Lay exposures of one field in three filters over each other, exactly aligned, the reddest as red and the bluest '
    + 'as blue. Frames pointed slightly apart fill each other\'s gaps.',
  inputs: [{ name: 'exposures', label: 'Exposures of one field', kind: KIND.MOSAIC_EXPOSURE, min: 3, max: 24, accepts: p => !!p.qa?.passed, group: fieldOf }],
  params: {
    palette: { type: 'select', label: 'Red, green, blue', default: 'i r g', options: Object.keys(PALETTES) },
    stretch: { type: 'number', label: 'Brightness', default: 1, min: 0.1, max: 10, step: 0.1,
      help: 'Higher brings out fainter things, and the noise of the sky.' },
    softening: { type: 'number', label: 'Contrast (Q)', default: 8, min: 1, max: 30, step: 1,
      help: 'Higher holds back bright things more.' },
  },
  outputKinds: [KIND.COLOUR_IMAGE],
  run(inputs, params) {
    const filters = PALETTES[params.palette as string]
    const exposures = inputs.exposures.map(p => p.data as MosaicExposure)
    const missing = filters.filter(f => !exposures.some(e => e.header.filter === f))
    if (missing.length) throw new Error(`no exposure in ${missing.join(' or ')} among these`)
    const first = exposures[0]
    const { ra, dec } = first.header.pointing
    const tp = tangentPlane(ra, dec)
    const binning = first.chips[0].preview.binning
    const pixel = first.pixelScale * binning * ARCSEC // rad
    // The field's half width, from where the chips' corners fall on the sky.
    let half = 0
    const v = new Vector3()
    for (const e of exposures) for (const c of e.chips) {
      const t2 = tangentPlane(...c.wcs.crval)
      for (const x of [0, c.width - 1]) for (const y of [0, c.height - 1]) {
        const [xi, eta] = plane(c.wcs, x, y)
        const st = toStandard(tp, fromStandard(t2, xi, eta, v))!
        half = Math.max(half, Math.abs(st[0]), Math.abs(st[1]))
      }
    }
    const n = 2 * Math.ceil(half / pixel)
    const planes = filters.map(() => new Float32Array(n * n))
    const covered = new Float32Array(n * n)
    filters.forEach((f, k) => {
      const sum = planes[k], weight = new Float32Array(n * n)
      for (const e of exposures.filter(x => x.header.filter === f)) for (const c of e.chips) {
        // The chip's pixel for each pixel of the grid: the solution, taken backwards. Both planes are
        // so nearly parallel that a linear map holds to a hundredth of a pixel; fitted at three corners.
        const t2 = tangentPlane(...c.wcs.crval)
        const back = (i: number, j: number) => {
          const st = toStandard(t2, fromStandard(tp, -(i - (n - 1) / 2) * pixel, (j - (n - 1) / 2) * pixel, v))!
          return unplane(c.wcs, st[0], st[1])
        }
        const [ox, oy] = back(0, 0), [ax, ay] = back(n - 1, 0), [bx, by] = back(0, n - 1)
        const p = c.preview, t = e.header.exposure
        const nJy = 10 ** (-0.4 * (c.zeroPoint - AB_NJY)) / t
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const u = i / (n - 1), w = j / (n - 1)
          const x = (ox + (ax - ox) * u + (bx - ox) * w + 0.5) / binning - 0.5
          const y = (oy + (ay - oy) * u + (by - oy) * w + 0.5) / binning - 0.5
          const x0 = Math.floor(x), y0 = Math.floor(y)
          if (x0 < 0 || y0 < 0 || x0 >= p.width - 1 || y0 >= p.height - 1) continue
          const fx = x - x0, fy = y - y0, q = y0 * p.width + x0
          const value = p.lo + p.step * ((1 - fy) * ((1 - fx) * p.pixels[q] + fx * p.pixels[q + 1])
            + fy * ((1 - fx) * p.pixels[q + p.width] + fx * p.pixels[q + p.width + 1]))
          sum[j * n + i] += t * nJy * value
          weight[j * n + i] += t
        }
      }
      for (let i = 0; i < sum.length; i++) if (weight[i] > 0) { sum[i] /= weight[i]; covered[i]++ }
    })
    // Stretch. The unit of brightness: an i surface brightness of 23.5 mag per square arcsecond shows at about half strength.
    const area = (pixel / ARCSEC) ** 2
    const unit = 10 ** (-0.4 * (23.5 - AB_NJY)) * area * WEIGHT.i
    const Q = params.softening as number, gain = (params.stretch as number) / unit
    const rgb = new Uint8Array(3 * n * n)
    let full = 0
    for (let i = 0; i < n * n; i++) {
      if (covered[i] < 3) continue
      full++
      const c = filters.map((f, k) => Math.max(0, planes[k][i] * WEIGHT[f] * gain))
      const I = (c[0] + c[1] + c[2]) / 3
      if (I <= 0) continue
      const s = (0.55 * Math.asinh(Q * I)) / Math.asinh(Q) / I
      const top = Math.max(1, s * Math.max(c[0], c[1], c[2]))
      for (let k = 0; k < 3; k++) rgb[3 * i + k] = Math.round((255 * s * c[k]) / top)
    }
    const data: ColourImage = {
      field: fieldName(first.header), filters, ra, dec, pixelScale: pixel / ARCSEC, width: n, height: n, rgb,
    }
    const deg2 = (full * (pixel / DEG) ** 2)
    return {
      outputs: [{ kind: KIND.COLOUR_IMAGE, data }],
      passed: full > 0,
      diagnostics: [
        { type: 'value', label: 'Red, green, blue', value: filters.join(', ') },
        { type: 'value', label: 'Exposures', value: exposures.length },
        { type: 'value', label: 'Sky in all three', value: +deg2.toFixed(3), unit: 'square degrees',
          help: 'The full Moon, seen from Earth, covers 0.2.' },
      ],
    }
  },
}

type W = MosaicExposure['chips'][number]['wcs']
/** Pixel → standard coordinates, and back, by a chip's plate solution. */
const plane = ({ a, crpix }: W, x: number, y: number): [number, number] => {
  const dx = x - crpix[0], dy = y - crpix[1]
  return [a[0] * dx + a[1] * dy + a[2], a[3] * dx + a[4] * dy + a[5]]
}
const unplane = ({ a, crpix }: W, xi: number, eta: number): [number, number] => {
  const det = a[0] * a[4] - a[1] * a[3], u = xi - a[2], w = eta - a[5]
  return [(a[4] * u - a[1] * w) / det + crpix[0], (a[0] * w - a[3] * u) / det + crpix[1]]
}

