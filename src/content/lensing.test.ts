import { describe, it, expect } from 'vitest'
import { runStage } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { LENS_CLUSTERS } from '../sim/sky/clusters'
import { CLUSTER, lensingData, stageContext } from '../testing/fixtures'
import type { MassMap, ShapeCatalog, ShearTest } from './products'
import { stages } from './registry'

const run = (id: string, inputs: Record<string, DataProduct[]>, params = {}) =>
  runStage(stages.get(id)!, inputs, params, stageContext(), { createdBy: 'p', createdTick: 0 })
const value = (r: ReturnType<typeof run>, label: string) => r.qa.diagnostics.find(d => d.label === label && d.type === 'value') as { value: number }

/** The whole chain on photographs of Abell 1689, with a quarter of the camera. */
describe('from photographs of a cluster to its dark matter', () => {
  it('learns the star images, and sees that one for the whole field will not do', () => {
    const { deep } = lensingData()
    const plain = run('psf-model', { exposures: deep }, { order: 0 }), bent = run('psf-model', { exposures: deep }, { order: 2 })
    // The camera's astigmatism is 8 % at the corners, and grows with the square of the distance.
    expect(value(plain, 'Stretch left in them').value).toBeGreaterThan(0.015)
    expect(plain.qa.passed).toBe(false)
    expect(value(bent, 'Stretch left in them').value).toBeLessThan(0.005)
    expect(bent.qa.passed).toBe(true)
  }, 120_000)
  it('measures shapes that answer to shear as made-up galaxies prove', () => {
    const { shapes, test } = lensingData(), s = shapes.data as ShapeCatalog, t = test.data as ShearTest
    expect(shapes.qa!.passed).toBe(true)
    // Ten to the square arcminute, as ground-based surveys get.
    expect(s.ra.length / s.area).toBeGreaterThan(10)
    expect(Math.abs(t.m)).toBeLessThan(0.02 + 2 * t.mErr)
    expect(t.mErr).toBeLessThan(0.01)
    expect(Math.abs(t.c)).toBeLessThan(4 * t.cErr)
  }, 120_000)
  it('finds the mass that the sky was made with, and nothing in the pattern turned by 45°', () => {
    const { shapes, test, redshifts, picture } = lensingData()
    const r = run('dark-matter-map', { shapes: [shapes], test: [test], redshifts: [redshifts], picture: [picture] }, { inner: 1 }), d = r.products[0].data as MassMap
    const truth = LENS_CLUSTERS.find(c => c.name === CLUSTER.name)!
    expect(d.cluster).toBe(truth.name)
    expect(value(r, 'How sure it is there').value).toBeGreaterThan(3)
    expect(value(r, 'The same turned by 45° (χ² per ring)').value).toBeLessThan(2.5)
    // Within twice the error it gives itself.
    const e = Math.log(d.m200 / truth.m200) / (Math.log(d.m200High / d.m200Low) / 2)
    expect(Math.abs(e)).toBeLessThan(2)
    expect(value(r, 'Densest place from the brightest galaxy').value).toBeLessThan(1.5)
  }, 120_000)
})
