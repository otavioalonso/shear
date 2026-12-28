import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { angularDistance, comovingDistance, criticalDensity, criticalSurfaceDensity } from '../cosmology/distances'
import { concentrationFrom, haloShape, massFraction, surfaceDensity } from '../cosmology/nfw'
import { LENS_CLUSTERS, haloOf } from './clusters'
import { surveyRedshifts } from './fields'
import { galaxiesInCone } from './galaxies'
import { characteristicMagnitude, clusterMembers, distort, galaxiesSeen, imageOf, lensAt, sheared } from './lensing'

const A1689 = LENS_CLUSTERS.find(c => c.name === 'Abell 1689')!
const centre = radecToVector(A1689.ra * DEG, A1689.dec * DEG, new Vector3())

describe('distances', () => {
  it('agree with published ones (Wright 2006 calculator; H0 70, Ωm 0.3)', () => {
    expect(comovingDistance(1)).toBeCloseTo(3303.8, 0)
    expect(angularDistance(0, 1)).toBeCloseTo(1651.9, 0)
    // 1″ is 3.08 kpc at the redshift of Abell 1689.
    expect(angularDistance(0, 0.183) * 1000 * ARCSEC).toBeCloseTo(3.08, 1)
    expect(criticalDensity(0)).toBeGreaterThan(1.35e11) // 2.775e11 h² = 1.36e11 solar masses per Mpc³
    expect(criticalDensity(0)).toBeLessThan(1.37e11)
    expect(criticalSurfaceDensity(0.3, 0.2)).toBe(Infinity)
  })
})

describe('an NFW halo', () => {
  it('holds M200 inside r200, and in projection what adding up its density along the line of sight gives', () => {
    const h = { m200: 1e15, c200: 5, z: 0.2 }, { r200, rs, rhos } = haloShape(h)
    expect((800 / 3) * Math.PI * criticalDensity(0.2) * r200 ** 3 / 1e15).toBeCloseTo(1, 9)
    expect(4 * Math.PI * rhos * rs ** 3 * massFraction(5, 1) * (Math.log(2) - 0.5) / 1e15).toBeCloseTo(1, 9)
    for (const x of [0.1, 0.7, 1, 1.4, 6]) {
      let s = 0
      const du = 0.002
      for (let u = du / 2; u < 14; u += du) { const l = Math.sinh(u), r = Math.hypot(x, l); s += (2 * Math.cosh(u) * du) / (r * (1 + r) ** 2) }
      expect(surfaceDensity(x).at).toBeCloseTo(s, 4)
      let mean = 0
      for (let k = 0; k < 4000; k++) { const y = ((k + 0.5) / 4000) * x; mean += (2 * y * surfaceDensity(y).at * x) / 4000 / x ** 2 }
      expect(surfaceDensity(x).mean).toBeCloseTo(mean, 3)
    }
  })

  it('has its concentration back from M500 / M200', () => {
    const c = 4, x = concentrationFrom(0.7)
    expect(concentrationFrom(0.7)).toBeGreaterThan(c)
    // Inside r500 the mean density is 500.
    let r = 0
    while (massFraction(r + 1e-4, x) <= 0.7) r += 1e-4
    expect((massFraction(r, x) * 200) / (r / x) ** 3).toBeCloseTo(500, 0)
    for (const cl of LENS_CLUSTERS) { expect(haloOf(cl).c200).toBeGreaterThan(2); expect(haloOf(cl).c200).toBeLessThan(13) }
  })
})

describe('a cluster as a lens', () => {
  it('Abell 1689 has the Einstein radius measured: 47″ for z = 2 (Coe et al. 2010)', () => {
    const e = imageOf(A1689, 1e-9, 2) / ARCSEC
    expect(e).toBeGreaterThan(30) // An NFW fit to the outskirts gives somewhat less than the lumpy cluster.
    expect(e).toBeLessThan(60)
    const { kappa, gamma } = lensAt(A1689, e * ARCSEC, 2)
    expect(kappa + gamma).toBeCloseTo(1, 4)
  })

  it('stretches shapes as mapping their outline back does', () => {
    // An ellipse seen through the lens equation β = A θ, A = (1 − g1, −g2; −g2, 1 + g1).
    const e = 0.3, phi = 0.7, g1 = 0.12, g2 = -0.2
    const [e1, e2] = sheared(e * Math.cos(2 * phi), e * Math.sin(2 * phi), g1, g2)
    const det = 1 - g1 * g1 - g2 * g2
    let xx = 0, yy = 0, xy = 0
    // Second moments of the image of a uniform ellipse.
    for (let k = 0; k < 360; k++) {
      const t = k * DEG, u = Math.cos(t) * (1 + e), v = Math.sin(t) * (1 - e)
      const bx = u * Math.cos(phi) - v * Math.sin(phi), by = u * Math.sin(phi) + v * Math.cos(phi)
      const x = ((1 + g1) * bx + g2 * by) / det, y = (g2 * bx + (1 - g1) * by) / det
      xx += x * x; yy += y * y; xy += x * y
    }
    const d = xx + yy + 2 * Math.sqrt(xx * yy - xy * xy)
    expect(e1).toBeCloseTo((xx - yy) / d, 6)
    expect(e2).toBeCloseTo((2 * xy) / d, 6)
  })

  it('keeps surface brightness: area and light grow alike', () => {
    const [g] = galaxiesInCone('x', centre, 0.05 * DEG, 24, 'i')
    const d = distort(g, 0.2, 0.1, 2), area = (q: typeof g) => { const e = Math.hypot(q.e1, q.e2); return (q.discScale ** 2 * (1 - e)) / (1 + e) }
    expect(area(d) / area(g)).toBeCloseTo(2, 6)
    expect(10 ** (-0.4 * (d.imag - g.imag))).toBeCloseTo(2, 6)
  })

  it('aligns the galaxies behind it along circles by the reduced shear, and not those in front', () => {
    const seen = galaxiesSeen('lens-test', centre, 0.25 * DEG, 25.5, 'i')
    const mean = (pick: (z: number) => boolean) => {
      let t = 0, x = 0, want = 0, n = 0
      for (const g of seen) {
        if (g.id.startsWith('cl:') || !pick(g.redshift)) continue
        const dx = Math.sin(g.ra - A1689.ra * DEG) * Math.cos(g.dec), dy = g.dec - A1689.dec * DEG, r = Math.hypot(dx, dy)
        if (r < 2 * 60 * ARCSEC || r > 0.25 * DEG) continue
        const c2 = (dy * dy - dx * dx) / r ** 2, s2 = (2 * dx * dy) / r ** 2
        t -= g.e1 * c2 + g.e2 * s2; x += g.e1 * s2 - g.e2 * c2; n++
        if (g.redshift > A1689.redshift) { const { kappa, gamma } = lensAt(A1689, r, g.redshift); want += gamma / (1 - kappa) }
      }
      return { t: t / n, x: x / n, want: want / n, err: 0.28 / Math.sqrt(n), n }
    }
    const behind = mean(z => z > 0.25)
    expect(behind.n).toBeGreaterThan(20000)
    expect(behind.t).toBeGreaterThan(10 * behind.err)
    // The mean of (e + g)/(1 + g e*) over random e is g.
    expect(Math.abs(behind.t - behind.want)).toBeLessThan(4 * behind.err)
    expect(Math.abs(behind.x)).toBeLessThan(4 * behind.err)
    const front = mean(z => z < 0.18)
    expect(Math.abs(front.t)).toBeLessThan(4 * front.err)
  })
})

describe('a cluster\'s own galaxies', () => {
  const all = clusterMembers('lens-test', A1689)
  it('are as many as Lin et al. (2004) count, around its redshift, the brightest in the middle', () => {
    const star = characteristicMagnitude(A1689.redshift)
    expect(star).toBeCloseTo(17.8, 0)
    const bright = all.filter(g => g.imag < star + 3)
    // 36 × 15.0^0.87 = 380 within r500, and more out to r200.
    expect(bright.length).toBeGreaterThan(380)
    expect(bright.length).toBeLessThan(700)
    expect(Math.min(...all.map(g => g.imag))).toBe(all[0].imag)
    const z = all.reduce((s, g) => s + g.redshift, 0) / all.length
    expect(z).toBeCloseTo(A1689.redshift, 3)
  })
  it('are the same every time, and in no field without a cluster', () => {
    const list = (g: unknown) => JSON.stringify(g)
    expect(list(galaxiesSeen('lens-test', centre, 0.003, 24, 'i'))).toBe(list(galaxiesSeen('lens-test', centre, 0.003, 24, 'i')))
    const empty = radecToVector(150.12 * DEG, 2.2 * DEG, new Vector3())
    expect(list(galaxiesSeen('lens-test', empty, 0.003, 24, 'i'))).toBe(list(galaxiesInCone('lens-test', empty, 0.003, 24, 'i')))
  })
  it('and those behind have redshifts on record', () => {
    const n = surveyRedshifts('lens-test', A1689.ra * DEG, A1689.dec * DEG, 0.25 * DEG)
    expect(n.length).toBeGreaterThan(200)
    expect(n.length).toBeLessThan(3000)
  })
})
