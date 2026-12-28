import { pixelScaleArcsec, withFilter } from '../../sim/optics/instrument'
import { drawSheared, shearBias } from '../../sim/pipeline/shearsim'
import type { Stage } from '../../sim/pipeline/stage'
import { KIND, type ShapeCatalog, type ShearTest } from '../products'

/** Shear put in: enough to see over the noise, little enough that shapes answer in proportion. */
const SHEAR = 0.02
/** Star image σ, arcsec, for a rough idea of how faint galaxies need be drawn. */
const STAR = 0.4
/** Of the shear itself: cluster masses are proportional to it, and other errors are ten times this. */
const MOST = 0.02

/**
 * The test of the shape measurement (sim/pipeline/shearsim.ts): galaxies like
 * those of the sky are drawn with a shear we choose, through this camera and
 * with these exposures' noise, and measured with the same settings. What
 * comes out is (1 + m) times what went in, plus c. Every survey stands on
 * such simulations (e.g. MacCrann et al. 2022, MNRAS 509, 3371, for DES).
 */
export const stage: Stage = {
  id: 'shear-test',
  version: '1',
  name: 'Test on made-up galaxies',
  description:
    'How do you know your shapes are right, when nobody knows the true ones? Draw galaxies whose shear you choose yourself, '
    + 'as your camera would see them, noise and all, measure them the same way, and compare.',
  requires: ['photometric-redshifts'],
  inputs: [{ name: 'shapes', label: 'Galaxy shapes, for their settings', kind: KIND.SHAPE_CATALOG }],
  params: {
    count: { type: 'number', label: 'Galaxies to draw', default: 8000, min: 500, max: 60000, step: 500, help: 'Each one four times: turned, and sheared both ways. More take longer and tell more.' },
  },
  outputKinds: [KIND.SHEAR_TEST],
  run(inputs, params, ctx) {
    const product = inputs.shapes[0], s = product.data as ShapeCatalog
    const camera = ctx.instrument(s.frame.instrumentId)
    if (!camera) throw new Error(`there is no camera ${s.frame.instrumentId} here`)
    const inst = withFilter(camera, s.frame.filter), scale = pixelScaleArcsec(inst)
    // The faintest worth drawing have half the light that the cut asks for of a point (noise doubled, as metacalibration does).
    const inWindow = s.frame.noise * Math.sqrt(2 * 4 * Math.PI) * Math.hypot(s.weight, STAR) / scale
    const faint = -2.5 * Math.log10((0.5 * s.cuts.snr * inWindow) / s.frame.zeroElectrons)
    const drawn = drawSheared({
      instrument: inst, zeroElectrons: s.frame.zeroElectrons, noise: s.frame.noise, bright: Math.min(20, faint - 2), faint,
      weight: s.weight, shear: SHEAR, count: Math.round(params.count as number),
    }, ctx.random)
    const b = shearBias(drawn, SHEAR, s.cuts)
    const data: ShearTest = { shapes: product.id, field: s.field, m: b.m, mErr: b.mError, c: b.c, cErr: b.cError }
    const clear = b.mError < MOST / 2, right = Math.abs(b.m) < MOST + b.mError
    const percent = (v: number, e: number) => `${(100 * v).toFixed(2)} ± ${(100 * e).toFixed(2)}`
    return {
      outputs: [{ kind: KIND.SHEAR_TEST, data }],
      passed: clear && right,
      diagnostics: [
        { type: 'value', label: 'Shear put in', value: 100 * SHEAR, unit: '%' },
        { type: 'value', label: 'Galaxies that passed the cuts', value: Math.round(b.used / 2) },
        { type: 'value', label: 'Answer too large by (m)', value: percent(b.m, b.mError), unit: '%', pass: clear && right,
          help: `Within ${100 * MOST} % it is far below the other errors of a cluster's mass. If the error is too large, draw more galaxies.` },
        { type: 'value', label: 'Shear seen where there is none (c)', value: percent(b.c, b.cError), unit: '%' },
        { type: 'value', label: 'Shown without the correction', value: `${(100 * (b.response + b.selection)).toFixed(0)} %`,
          help: 'What share of the true shear the plain mean of the shapes shows, before dividing by the response.' },
      ],
    }
  },
}
