import type { Stage } from '../../sim/pipeline/stage'
import { gaussianSmooth, robustStats, stackMean, stackMedian } from '../../sim/pipeline/imageops'
import type { Image } from '../../sim/pipeline/image'
import { KIND, imageOf, isFrame, telescopeOf } from '../products'

/**
 * Master flat: frames of uniform light record how much each pixel responds
 * (vignetting of the optics, pixel-to-pixel sensitivity). Dividing a science
 * frame by it makes equal light read equal counts everywhere.
 */
export const stage: Stage = {
  id: 'master-flat',
  version: '1',
  name: 'Master flat',
  description:
    'Combine flat-field frames (uniform illumination), bias-subtracted and normalised, into a map of each pixel\'s '
    + 'sensitivity, including the vignetting of the optics.',
  inputs: [
    { name: 'frames', label: 'Flat frames', kind: KIND.IMAGE, min: 3, max: 50, accepts: isFrame('flat'), group: telescopeOf },
    { name: 'bias', label: 'Master bias', kind: KIND.IMAGE, accepts: isFrame('master-bias'), group: telescopeOf },
  ],
  params: {
    method: { type: 'select', label: 'Combine', default: 'median', options: ['median', 'mean'] },
  },
  outputKinds: [KIND.IMAGE],
  run(inputs, params) {
    const bias = imageOf(inputs.bias[0]).pixels
    const frames = inputs.frames.map(imageOf)
    const gain = frames[0].header.gain
    const normalised: Float32Array[] = []
    let meanElectrons = 0
    for (const f of frames) {
      const sub = f.pixels.map((v, i) => v - bias[i])
      const level = robustStats(sub).median
      meanElectrons += (level * gain) / frames.length
      normalised.push(sub.map(v => v / level))
    }
    const pixels = (params.method === 'mean' ? stackMean : stackMedian)(normalised)
    const { width: w, height: h } = frames[0]
    // Pixel-to-pixel non-uniformity: the flat divided by a smoothed copy of itself.
    const smooth = gaussianSmooth(pixels, w, h, 8)
    const prnu = robustStats(pixels.map((v, i) => v / smooth[i] - 1)).sigma
    const centre = robustStats(pixels.subarray(Math.floor(h / 2) * w + Math.floor(w / 2) - 20, Math.floor(h / 2) * w + Math.floor(w / 2) + 20)).median
    const corner = robustStats(pixels.subarray(5 * w + 5, 5 * w + 45)).median
    const photonNoise = 1 / Math.sqrt(meanElectrons * frames.length)
    const enough = frames.length >= 3 && meanElectrons > 5000
    const master: Image = {
      width: w, height: h, unit: 'relative', pixels,
      header: { ...frames[0].header, frame: 'master-flat' },
    }
    return {
      outputs: [{ kind: KIND.IMAGE, data: master }],
      passed: enough,
      diagnostics: [
        { type: 'value', label: 'Frames combined', value: frames.length, pass: frames.length >= 3 },
        { type: 'value', label: 'Mean signal per frame', value: Math.round(meanElectrons), unit: 'e⁻', pass: meanElectrons > 5000,
          help: 'Fewer electrons means the flat adds its own photon noise to every science frame.' },
        { type: 'value', label: 'Photon noise of the master', value: +(100 * photonNoise).toFixed(2), unit: '%' },
        { type: 'value', label: 'Pixel-to-pixel non-uniformity', value: +(100 * prnu).toFixed(2), unit: '%' },
        { type: 'value', label: 'Corner / centre (vignetting)', value: +(corner / centre).toFixed(3) },
      ],
    }
  },
}
