import { describe, it, expect } from 'vitest'
import { BANDS, FILTERS, abPhotons, galaxyColour, starColour } from './photometry'

describe('the four filters', () => {
  it('count photons as the AB system defines: 3631 Jy is magnitude 0 (Oke & Gunn 1983)', () => {
    // N = f_ν / (h λ), photons per second, m² and nanometre.
    expect(abPhotons(466) / (3631e-26 / (6.62607e-34 * 466))).toBeCloseTo(1, 2)
    for (const b of BANDS) expect(FILTERS[b].name).toBe(b)
  })
})

describe('star colours', () => {
  const at = (bv: number, a: string, b: string) => starColour(bv, a) - starColour(bv, b)
  it('are the Sun\'s for its B − V: g − r 0.44, r − i 0.11, i − z 0.03 (SDSS)', () => {
    // To 0.06: each type here is one library star, and stars of a type differ by some hundredths (its G2 V has r − i = 0.16).
    expect(Math.abs(at(0.653, 'g', 'r') - 0.44)).toBeLessThan(0.06)
    expect(Math.abs(at(0.653, 'r', 'i') - 0.11)).toBeLessThan(0.06)
    expect(Math.abs(at(0.653, 'i', 'z') - 0.03)).toBeLessThan(0.06)
  })
  it('agree with Jordi et al. 2006 (A&A 460, 339): V − g and g − r from B − V', () => {
    // g − V = 0.63 (B − V) − 0.124; r = V − 0.42 (B − V) + 0.11 (Jester et al. 2005) for stars of B − V under 1.1.
    for (const bv of [0.2, 0.5, 0.8, 1.0]) {
      expect(Math.abs(starColour(bv, 'g') - (0.63 * bv - 0.124))).toBeLessThan(0.05)
      expect(Math.abs(starColour(bv, 'r') - (-0.42 * bv + 0.11))).toBeLessThan(0.05)
    }
  })
  it('are zero in V, and redder for redder stars', () => {
    expect(starColour(0.9, 'V')).toBe(0)
    expect(at(1.4, 'r', 'z')).toBeGreaterThan(at(0.6, 'r', 'z') + 0.5)
  })
})

describe('galaxy colours', () => {
  it('jump when the 400 nm step passes from g into r: an elliptical\'s g − r peaks near z = 0.4', () => {
    const gr = (z: number) => galaxyColour(0, z, 'g') - galaxyColour(0, z, 'r')
    expect(gr(0.4)).toBeGreaterThan(gr(0) + 0.7)
    // And r − i follows as it reaches 700 nm, z = 0.75.
    const ri = (z: number) => galaxyColour(0, z, 'r') - galaxyColour(0, z, 'i')
    expect(ri(0.75)).toBeGreaterThan(ri(0.3) + 0.4)
  })
})
