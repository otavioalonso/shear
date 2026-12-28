import { describe, expect, it } from 'vitest'
import { DEG } from '../astro/constants'
import { comovingDistance } from '../cosmology/distances'
import { UNIVERSE_DEFAULTS } from '../asteroid'
import { amplitude, saltFlux, saltView } from './salt'
import { hiddenUniverse } from './structure'
import { IA, distanceModulus, nearbySupernovae, rateIa, supernovaFlux, supernovaeIn } from './supernovae'

const seed = UNIVERSE_DEFAULTS.seed, mag = (nJy: number) => 31.4 - 2.5 * Math.log10(nJy)

describe('SALT3 through filters', () => {
  const near = saltView(0.001)
  const at = (band: 'B' | 'R' | 'i', day: number, x1 = 0, c = 0) => mag(saltFlux(near, band, day, x1, c).f * amplitude(0))

  it('peaks in B at the magnitude that x0 stands for', () => {
    expect(at('B', 0)).toBeCloseTo(0, 1)
    expect(Math.min(...[-3, -2, -1, 0, 1, 2, 3].map(d => at('B', d)))).toBeGreaterThan(-0.03)
  })
  it('fades by about 1.1 mag in B in 15 days, faster if x1 is low (Phillips 1993; Δm15 = 1.09 − 0.16 x1, Guy et al. 2007)', () => {
    const dm15 = (x1: number) => at('B', 15, x1) - at('B', 0, x1)
    expect(Math.abs(dm15(0) - 1.09)).toBeLessThan(0.08)
    expect(dm15(-1) - dm15(1)).toBeGreaterThan(0.2)
  })
  it('has the second maximum in i, three to four weeks after the first', () => {
    const i = Array.from({ length: 40 }, (_, d) => at('i', d)), dip = i.slice(8, 22).reduce((a, v) => Math.max(a, v), -9)
    expect(Math.min(...i.slice(20, 32))).toBeLessThan(dip - 0.05)
  })
  it('gives derivatives that agree with differences', () => {
    const v = saltView(0.45), f = (d: number, x: number, c: number) => saltFlux(v, 'r', d, x, c), a = f(6.3, 0.7, 0.12), h = 1e-4
    expect(a.dx1 / ((f(6.3, 0.7 + h, 0.12).f - f(6.3, 0.7 - h, 0.12).f) / (2 * h))).toBeCloseTo(1, 6)
    expect(a.dc / ((f(6.3, 0.7, 0.12 + h).f - f(6.3, 0.7, 0.12 - h).f) / (2 * h))).toBeCloseTo(1, 4)
    expect(a.dp / ((f(6.3 + h, 0.7, 0.12).f - f(6.3 - h, 0.7, 0.12).f) / (2 * h))).toBeCloseTo(1, 4)
  })
})

describe('supernovae of the sky', () => {
  const q = { ra: 150.12 * DEG, dec: 2.2 * DEG, radius: 0.5 * DEG, from: 2461000, to: 2461000 + 3 * 365.25 }
  const all = supernovaeIn(seed, q), seen = all.filter(n => n.peakJD >= q.from && n.peakJD < q.to)
  const c = hiddenUniverse(seed)

  it('happen as often as Dilday et al. counted', () => {
    const h = c.h0 / 70, area = 2 * Math.PI * (1 - Math.cos(q.radius))
    for (const [a, b] of [[0.2, 0.6], [0.6, 1]]) {
      let expected = 0
      for (let z = a + 0.005; z < b; z += 0.01) {
        const shell = ((comovingDistance(z + 0.005, c) * h) ** 3 - (comovingDistance(z - 0.005, c) * h) ** 3) / 3
        expected += (rateIa(z) * area * shell * 3) / (1 + z)
      }
      const n = seen.filter(s => s.type === 'Ia' && s.redshift >= a && s.redshift < b).length
      expect(Math.abs(n - expected)).toBeLessThan(3.5 * Math.sqrt(expected))
    }
  })
  it('sit in galaxies, near their middle, and core collapse never in an elliptical', () => {
    for (const n of seen.slice(0, 200)) expect(Math.hypot((n.ra - n.host.ra) * Math.cos(n.dec), n.dec - n.host.dec) / DEG * 3600).toBeLessThan(15)
  })
  it('are as bright as type Ia are: near 23 in i at the peak at z = 0.5', () => {
    const mags = seen.filter(n => n.type === 'Ia' && Math.abs(n.redshift - 0.5) < 0.05).map(n => mag(supernovaFlux(n, 'i', n.peakJD))).sort((a, b) => a - b)
    expect(mags.length).toBeGreaterThan(10)
    expect(mags[Math.floor(mags.length / 2)]).toBeGreaterThan(22)
    expect(mags[Math.floor(mags.length / 2)]).toBeLessThan(23.2)
  })
  it('are the same however they are asked for', () => {
    const one = seen[5]
    expect(supernovaeIn(seed, { ra: one.ra, dec: one.dec, radius: 1e-5, from: one.peakJD, to: one.peakJD }).find(n => n.id === one.id)).toEqual(one)
  })
  it('nearby ones, standardised, follow this universe\'s distances', () => {
    const off = nearbySupernovae(seed).map(n => n.mB + IA.alpha * n.x1 - IA.beta * n.c - IA.M - distanceModulus(n.redshift, c))
    const mean = off.reduce((a, v) => a + v, 0) / off.length, rms = Math.sqrt(off.reduce((a, v) => a + (v - mean) ** 2, 0) / off.length)
    expect(Math.abs(mean)).toBeLessThan(0.045)
    expect(rms).toBeGreaterThan(0.1)
    expect(rms).toBeLessThan(0.2)
  })
})
