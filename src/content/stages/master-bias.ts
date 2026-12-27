import type { Stage } from '../../sim/pipeline/stage'
import { robustStats, stackMean, stackMedian } from '../../sim/pipeline/imageops'
import type { Image } from '../../sim/pipeline/image'
import { KIND, imageOf, isFrame, telescopeOf } from '../products'

/**
 * Master bias: combine zero-second frames into one estimate of the
 * detector's offset, including its fixed column pattern. Every other frame
 * has this subtracted first.
 */
export const stage: Stage = {
  id: 'master-bias',
  version: '1',
  name: 'Master bias',
  description:
    'Combine bias frames (zero-second exposures) into the detector\'s offset pattern. '
    + 'More frames average down the read noise.',
  inputs: [{ name: 'frames', label: 'Bias frames', kind: KIND.IMAGE, min: 3, max: 50, accepts: isFrame('bias'), group: telescopeOf }],
  params: {
    method: { type: 'select', label: 'Combine', default: 'median', options: ['median', 'mean'],
      help: 'Median rejects cosmic rays and outliers; mean averages noise down slightly better.' },
  },
  outputKinds: [KIND.IMAGE],
  run(inputs, params) {
    const frames = inputs.frames.map(imageOf)
    const first = frames[0]
    const pixels = (params.method === 'mean' ? stackMean : stackMedian)(frames.map(f => f.pixels))
    const diff = first.pixels.map((v, i) => v - frames[1].pixels[i])
    const readNoise = (robustStats(diff).sigma / Math.SQRT2) * first.header.gain
    const level = robustStats(pixels).median
    const master: Image = {
      width: first.width, height: first.height, unit: 'ADU', pixels,
      header: { ...first.header, frame: 'master-bias', exposure: 0 },
    }
    return {
      outputs: [{ kind: KIND.IMAGE, data: master }],
      passed: frames.length >= 3,
      diagnostics: [
        { type: 'value', label: 'Frames combined', value: frames.length, pass: frames.length >= 3 },
        { type: 'value', label: 'Bias level', value: +level.toFixed(1), unit: 'ADU' },
        { type: 'value', label: 'Read noise (from two frames)', value: +readNoise.toFixed(2), unit: 'e⁻',
          help: 'The spread of the difference of two bias frames, divided by √2, times the gain.' },
      ],
    }
  },
}
