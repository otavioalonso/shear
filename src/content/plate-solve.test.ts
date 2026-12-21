import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ASTEROID, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import { radecToVector } from '../sim/astro/frames'
import { DEG } from '../sim/astro/constants'
import { synthesize } from '../sim/optics/synthesize'
import { runStage } from '../sim/pipeline/stage'
import type { Job } from '../sim/world'
import { firstLightData, stageContext, testSky } from '../testing/fixtures'
import type { CalibratedCatalog, SourceCatalog } from './products'
import { instruments, stages } from './registry'
import { plateReferences, plateToSky, scorePlate } from './stages/plate-solve'
import { fromStandard, tangentPlane } from '../sim/sky/projection'

const data = firstLightData()
const cat = data.sources.data as SourceCatalog
const auto = data.solved.data as CalibratedCatalog // the automatic solution, for the known pairs
const run = (pairs: [number, string][], params: Record<string, unknown> = {}) =>
  runStage(stages.get('plate-solve')!, { sources: [data.sources] }, { pairs: JSON.stringify(pairs), ...params } as never,
    stageContext(), { createdBy: 'p', createdTick: 0 })

/** Pairs a player would pick: the brightest matched star in each of a 3 × 3 grid of the frame. */
function spreadPairs(): [number, string][] {
  const best = new Map<number, number>()
  for (let i = 0; i < cat.x.length; i++) {
    if (!auto.match[i]) continue
    const cell = Math.floor((3 * cat.y[i]) / cat.height) * 3 + Math.floor((3 * cat.x[i]) / cat.width)
    if (!best.has(cell) || cat.flux[i] > cat.flux[best.get(cell)!]) best.set(cell, i)
  }
  return [...best.values()].map(i => [i, auto.match[i]] as [number, string])
}

describe('plate solving by hand', () => {
  const pairs = spreadPairs()

  it('solves the frame from nine good pairs: the centre lands where the camera really pointed', () => {
    expect(pairs.length).toBe(9)
    const r = run(pairs)
    expect(r.qa.passed, JSON.stringify(r.qa.diagnostics)).toBe(true)
    const solved = r.products[0].data as CalibratedCatalog
    // The truth: where the mount really pointed (the frame's hidden pointing).
    const job: Job = { id: 'sci', kind: 'observation', owner: 'p', structureId: 'scope', startTick: 1000, endTick: 1000,
      request: { frame: 'science', exposure: 10, ra: 83.8, dec: -5.4, rotation: 10 } }
    const truth = synthesize({ universe: UNIVERSE_DEFAULTS, body: ASTEROID, structureId: 'scope', job,
      instrument: instruments.get('starter-camera')!, sky: testSky() }).truth
    // The frame's centre, solved from the pairs, against where the camera really pointed.
    const refs = new Map(plateReferences(testSky(), cat.header, cat.width, cat.height).map(r => [r.id, r]))
    const cx = (cat.width - 1) / 2, cy = (cat.height - 1) / 2
    const fit = scorePlate(pairs.map(([i, id]) => ({ x: cat.x[i], y: cat.y[i], xi: refs.get(id)!.xi, eta: refs.get(id)!.eta })),
      'linear', cx, cy).fit!
    const [xi, eta] = plateToSky(fit, cx, cy)
    const centre = fromStandard(tangentPlane(cat.header.pointing.ra, cat.header.pointing.dec), xi, eta, new Vector3())
    const sep = (Math.acos(Math.min(1, centre.dot(radecToVector(truth.ra * DEG, truth.dec * DEG)))) / DEG) * 3600
    const reported = (Math.acos(Math.min(1, radecToVector(cat.header.pointing.ra * DEG, cat.header.pointing.dec * DEG)
      .dot(radecToVector(truth.ra * DEG, truth.dec * DEG)))) / DEG) * 3600
    expect(reported).toBeGreaterThan(300) // the mount was off by minutes of arc
    expect(sep).toBeLessThan(5)           // the solution finds the true centre to a fifth of a 25″ pixel
    expect(solved.match.filter(Boolean).length).toBeGreaterThan(30) // pairs plus confirmations
  })

  it('catches overfitting: a quadratic model on seven pairs fits them, and predicts them badly', () => {
    const refs = new Map(plateReferences(testSky(), cat.header, cat.width, cat.height).map(r => [r.id, r]))
    const pts = pairs.slice(0, 7).map(([i, id]) => ({ x: cat.x[i], y: cat.y[i], xi: refs.get(id)!.xi, eta: refs.get(id)!.eta }))
    const lin = scorePlate(pts, 'linear', (cat.width - 1) / 2, (cat.height - 1) / 2)
    const quad = scorePlate(pts, 'quadratic', (cat.width - 1) / 2, (cat.height - 1) / 2)
    expect(quad.rms).toBeLessThan(lin.rms) // more freedom always fits better
    expect(quad.loo / quad.rms).toBeGreaterThan(2) // and predicts worse than it fits
    expect(lin.loo).toBeLessThan(0.5)
  })

  it('shows a wrong pairing as the worst pair, fails, and passes once it is removed', () => {
    const wrong: [number, string][] = pairs.map(([i, id], k) => [i, k === 4 ? pairs[5][1] : id])
    const bad = run(wrong)
    expect(bad.qa.passed).toBe(false)
    const worst = bad.qa.diagnostics.find(d => d.label === 'Worst pair')
    expect(String(worst && 'value' in worst ? worst.value : '')).toContain(pairs[5][1])
    expect(run(wrong.filter((_, k) => k !== 4)).qa.passed).toBe(true)
  })

  it('needs enough pairs', () => {
    expect(run(pairs.slice(0, 4)).qa.passed).toBe(false)
  })
})
