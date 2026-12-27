import type { Stage } from '../../sim/pipeline/stage'
import { MASK, type Image } from '../../sim/pipeline/image'
import { robustStats } from '../../sim/pipeline/imageops'
import { KIND, imageOf, isFrame, telescopeOf } from '../products'

/**
 * Detrending (instrument signature removal): subtract the bias, convert to
 * electrons, divide by the flat, and flag pixels not to trust: saturated
 * ones, and cosmic-ray hits, which are sharper than any star the optics can
 * make.
 */
export const stage: Stage = {
  id: 'detrend',
  version: '1',
  name: 'Detrend',
  description:
    'Remove the instrument from a science frame: subtract the master bias, convert to electrons, divide by the '
    + 'master flat, and mask saturated pixels and cosmic-ray hits.',
  inputs: [
    { name: 'science', label: 'Science frame', kind: KIND.IMAGE, accepts: isFrame('science'), group: telescopeOf },
    { name: 'bias', label: 'Master bias', kind: KIND.IMAGE, accepts: isFrame('master-bias'), group: telescopeOf },
    { name: 'flat', label: 'Master flat', kind: KIND.IMAGE, accepts: isFrame('master-flat'), group: telescopeOf },
  ],
  params: {
    maskCosmics: { type: 'boolean', label: 'Find cosmic rays', default: true },
    crSigma: { type: 'number', label: 'Cosmic-ray threshold', default: 5, min: 2, max: 20, step: 0.5, unit: 'σ',
      help: 'How far above its neighbours (in noise units) a pixel must be to count as a hit.' },
    crSharpness: { type: 'number', label: 'Cosmic-ray sharpness', default: 2.5, min: 1, max: 10, step: 0.1,
      help: 'How much sharper than a star a peak must be. Too low and the cores of stars are masked as cosmic rays.' },
  },
  outputKinds: [KIND.IMAGE],
  run(inputs, params) {
    const raw = imageOf(inputs.science[0])
    const bias = imageOf(inputs.bias[0]).pixels
    const flat = imageOf(inputs.flat[0]).pixels
    const { width: w, height: h, header } = raw
    const gain = header.gain
    const rn = header.readNoise
    const e = new Float32Array(w * h)
    const mask = new Uint8Array(w * h)
    for (let i = 0; i < e.length; i++) {
      e[i] = ((raw.pixels[i] - bias[i]) * gain) / Math.max(0.05, flat[i])
      if (raw.pixels[i] >= header.saturation - 1) mask[i] |= MASK.SATURATED
    }
    for (let x = 0; x < w; x++) { mask[x] |= MASK.EDGE; mask[(h - 1) * w + x] |= MASK.EDGE }
    for (let y = 0; y < h; y++) { mask[y * w] |= MASK.EDGE; mask[y * w + w - 1] |= MASK.EDGE }

    const bg = robustStats(e)
    let cosmics = 0
    if (params.maskCosmics) {
      const k = params.crSigma as number
      const sharp = params.crSharpness as number
      const n8 = new Float64Array(8)
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x
          let c = 0
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) n8[c++] = e[i + dy * w + dx]
          n8.sort()
          const med = 0.5 * (n8[3] + n8[4])
          const brightest = n8[7]
          const sigma = Math.sqrt(Math.max(0, e[i]) + rn * rn)
          const excess = e[i] - med
          if (excess > k * sigma && excess > sharp * (brightest - med + sigma)) {
            mask[i] |= MASK.COSMIC
            cosmics++
          }
        }
      }
      // Replace hits with the local median so they do not look like sources.
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (!(mask[i] & MASK.COSMIC)) continue
        const vals: number[] = []
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * w + dx
          if ((dx || dy) && !(mask[j] & MASK.COSMIC)) vals.push(e[j])
        }
        vals.sort((a, b) => a - b)
        e[i] = vals.length ? vals[vals.length >> 1] : bg.median
      }
    }
    let masked = 0
    for (const m of mask) if (m & ~MASK.EDGE) masked++

    const out: Image = { width: w, height: h, unit: 'e-', pixels: e, mask, header: { ...header } }
    return {
      outputs: [{ kind: KIND.IMAGE, data: out }],
      passed: true,
      diagnostics: [
        { type: 'value', label: 'Sky background', value: +bg.median.toFixed(1), unit: 'e⁻/pixel' },
        { type: 'value', label: 'Background noise', value: +bg.sigma.toFixed(2), unit: 'e⁻/pixel',
          help: 'Photon noise of the sky, read noise and dark current together.' },
        { type: 'value', label: 'Cosmic-ray pixels', value: cosmics },
        { type: 'value', label: 'Masked pixels', value: +((100 * masked) / mask.length).toFixed(3), unit: '%' },
      ],
    }
  },
}
