import { describe, expect, it } from 'vitest'
import { gaussian, seedRandom } from '../random'
import { amplitude } from '../sky/salt'
import { collapseCurve, drawColour, drawStretch, supernovaFlux, type Supernova } from '../sky/supernovae'
import { fitSalt, objections } from './lightcurve'

const host = { id: '', ra: 0, dec: 0, imag: 22 }, noise: Record<string, number> = { g: 60, r: 70, i: 90, z: 300 }
/** A visit every 5 days in four filters, each filter's reference off by its own error. */
function watch(n: Supernova, rng: () => number, offset = 30) {
  const jd: number[] = [], band: string[] = [], flux: number[] = [], err: number[] = []
  const off = Object.fromEntries('griz'.split('').map(b => [b, offset * gaussian(rng)]))
  for (let d = -40 + 5 * rng(); d < 80; d += 5) for (const b of 'griz') {
    const f = supernovaFlux(n, b, n.peakJD + d), e = Math.hypot(noise[b], 0.01 * f)
    jd.push(n.peakJD + d); band.push(b); err.push(e); flux.push(f + e * gaussian(rng) + off[b])
  }
  return { jd, band, flux, err, offset: Object.fromEntries('griz'.split('').map(b => [b, offset])) }
}

describe('the light-curve fit', () => {
  it('finds what each supernova was made with, and knows how well', () => {
    const rng = seedRandom('fits'), pulls = { mB: [] as number[], x1: [] as number[], c: [] as number[], t0: [] as number[] }
    let chi = 0, dof = 0, good = 0
    for (let k = 0; k < 150; k++) {
      const x1 = drawStretch(rng), c = drawColour(rng), z = 0.15 + 0.5 * rng(), mB = 19.6 + 5 * Math.log10(z / 0.2) - 0.15 * x1 + 3.1 * c + 0.8
      const n: Supernova = { id: '', type: 'Ia', ra: 0, dec: 0, redshift: z, peakJD: 2461000, host, salt: { x0: amplitude(mB), x1, c, mB } }
      const f = fitSalt(watch(n, rng), z)
      if (!f) continue
      chi += f.chi2; dof += f.dof
      if (!objections(f).length) good++
      pulls.mB.push((f.mB - mB) / Math.sqrt(f.cov[0][0])); pulls.x1.push((f.x1 - x1) / Math.sqrt(f.cov[1][1]))
      pulls.c.push((f.c - c) / Math.sqrt(f.cov[2][2])); pulls.t0.push((f.t0 - n.peakJD) / f.t0Err)
    }
    expect(pulls.mB.length).toBeGreaterThan(145)
    expect(good).toBeGreaterThan(120)
    expect(chi / dof).toBeCloseTo(1, 1)
    for (const p of Object.values(pulls)) {
      const mean = p.reduce((a, v) => a + v, 0) / p.length, rms = Math.sqrt(p.reduce((a, v) => a + v * v, 0) / p.length)
      expect(Math.abs(mean)).toBeLessThan(0.3)
      expect(rms).toBeGreaterThan(0.8)
      expect(rms).toBeLessThan(1.25)
    }
  })
  it('is seldom taken in by the other kind', () => {
    const rng = seedRandom('others')
    let taken = 0
    for (let k = 0; k < 100; k++) {
      const type = k % 2 ? 'II' : 'Ibc', z = 0.1 + 0.3 * rng()
      const n: Supernova = { id: '', type, ra: 0, dec: 0, redshift: z, peakJD: 2461000, host, peakR: 21.5 + 1.5 * rng() }
      const f = fitSalt(watch(n, rng), z)
      if (f && !objections(f).length) taken++
    }
    expect(collapseCurve('II', 50).below).toBeLessThan(0.5) // the plateau
    expect(taken).toBeLessThan(15)
  })
})
