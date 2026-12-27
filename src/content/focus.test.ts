import { describe, it, expect } from 'vitest'
import { defocusSigma } from '../sim/optics/condition'
import { runStage } from '../sim/pipeline/stage'
import { FOCUS_TRUTH, focusFrames, stageContext } from '../testing/fixtures'
import type { FocusCurve } from './products'
import { instruments, stages } from './registry'

describe('focusing the telescope', () => {
  const frames = focusFrames()
  const result = runStage(stages.get('focus-curve')!, { frames }, {}, stageContext(), { createdBy: 'p', createdTick: 0 })
  const curve = result.products[0].data as FocusCurve
  const camera = instruments.get('prime-focus')!

  it('finds best focus to a few hundredths of a millimetre, within its stated error', () => {
    if (process.env.SHOW_DIAGNOSTICS) console.log(curve)
    expect(result.qa.passed).toBe(true)
    expect(Math.abs(curve.best - FOCUS_TRUTH)).toBeLessThan(0.04)
    expect(Math.abs(curve.best - FOCUS_TRUTH)).toBeLessThan(3 * curve.bestErr)
  })

  it('sees stars grow as geometric optics says: FWHM² rises by (2.355 · δ/4N)²', () => {
    const at = (k: number) => curve.fwhm[k] ** 2
    const nearest = curve.focuser.map(f => Math.abs(f - FOCUS_TRUTH)).indexOf(Math.min(...curve.focuser.map(f => Math.abs(f - FOCUS_TRUTH))))
    // ±0.4 mm: far enough out to see the growth, near enough that plenty of stars are measured.
    for (const k of [1, curve.focuser.length - 2]) {
      const delta = (curve.focuser[k] - FOCUS_TRUTH) * 1e-3
      const d0 = (curve.focuser[nearest] - FOCUS_TRUTH) * 1e-3
      const expected = (2.3548 * defocusSigma(camera, delta)) ** 2 - (2.3548 * defocusSigma(camera, d0)) ** 2
      const measured = at(k) - at(nearest)
      expect(measured / expected).toBeGreaterThan(0.8)
      expect(measured / expected).toBeLessThan(1.2)
    }
  })

  it('needs four different settings or more', () => {
    const three = [frames[2], frames[3], frames[4], frames[4]]
    const r = runStage(stages.get('focus-curve')!, { frames: three }, {}, stageContext(), { createdBy: 'p', createdTick: 0 })
    expect(r.qa.passed).toBe(false)
  })
})
