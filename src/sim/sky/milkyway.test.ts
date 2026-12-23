import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { icrsToGalactic, milkyWayMap, milkyWaySurfaceBrightness as mu } from './milkyway'

describe('the Milky Way', () => {
  it('is calibrated at the poles, and reaches the measured brightness towards the centre', () => {
    // The mean of the two poles (they differ a little: the Sun is 25 pc above the plane).
    const mean = -2.5 * Math.log10((10 ** (-0.4 * mu(0, Math.PI / 2)) + 10 ** (-0.4 * mu(0, -Math.PI / 2))) / 2)
    expect(mean).toBeCloseTo(23.3, 1)
    // Leinert et al. (1998): about 2000 S10(V) units, 19.5 mag/arcsec², in the brightest star clouds near the centre.
    const map = milkyWayMap(180, 90)
    const brightest = Math.min(...map)
    expect(brightest).toBeGreaterThan(19.0)
    expect(brightest).toBeLessThan(20.3)
  })

  it('is brightest towards the centre, and split by dust along the plane there', () => {
    const centre = mu(0, -5 * DEG), anticentre = mu(180 * DEG, -5 * DEG)
    expect(anticentre - centre).toBeGreaterThan(1.5)
    // The dark lane: in the plane itself the dust hides more than a few degrees off it.
    expect(mu(30 * DEG, 0)).toBeGreaterThan(mu(30 * DEG, 3 * DEG))
  })

  it('puts the galactic centre and pole where the sky has them', () => {
    const m = icrsToGalactic()
    const gc = radecToVector(266.40499 * DEG, -28.93617 * DEG).applyMatrix3(m)
    expect(gc.distanceTo(new Vector3(1, 0, 0))).toBeLessThan(1e-6) // the published axes are orthogonal to ~1e-7
    // Deneb (RA 310.358°, Dec 45.280°) is at galactic l = 84.28°, b = 1.99°.
    const deneb = radecToVector(310.35798 * DEG, 45.28034 * DEG).applyMatrix3(m)
    expect(Math.atan2(deneb.y, deneb.x) / DEG).toBeCloseTo(84.28, 1)
    expect(Math.asin(deneb.z) / DEG).toBeCloseTo(2.0, 1)
  })
})
