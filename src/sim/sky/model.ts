import { radecToVector } from '../astro/frames'
import type { StarCatalog } from './catalog'
import { SYNTHETIC_BRIGHT, syntheticStarsInCone } from './synthetic'

/**
 * The sky: what stars exist (`stars`) and what the player can look up
 * (`reference`). One interface, so real catalogs (Gaia tiles) can replace the
 * simulated part without touching image synthesis or the pipeline.
 *
 * Today: the real catalog brighter than its limit (V = 8), simulated stars
 * fainter than that (sky/synthetic.ts). Only the real ones are in the
 * reference catalog: they are what the seed "knows" at the start.
 */
export interface SkyStar {
  id: string
  ra: number        // rad, ICRS J2000
  dec: number       // rad
  vmag: number
  bv: number
  pmra: number      // mas/yr, includes cos dec
  pmdec: number     // mas/yr
  parallax: number  // mas, 0 if unknown
  source: 'catalog' | 'simulated'
}

export interface ConeQuery {
  ra: number        // rad
  dec: number       // rad
  radius: number    // rad
  magLimit: number
}

export interface SkyModel {
  stars(q: ConeQuery): SkyStar[]
  reference(q: ConeQuery): SkyStar[]
}

export function createSkyModel(catalog: StarCatalog, seed: string): SkyModel {
  const fromCatalog = (q: ConeQuery): SkyStar[] => {
    const c = radecToVector(q.ra, q.dec)
    const cosR = Math.cos(q.radius)
    const out: SkyStar[] = []
    const u = catalog.unit
    for (let i = 0; i < catalog.count; i++) {
      if (catalog.vmag[i] >= q.magLimit) continue
      if (u[3 * i] * c.x + u[3 * i + 1] * c.y + u[3 * i + 2] * c.z < cosR) continue
      out.push({
        id: catalog.hip[i] > 0 ? `HIP ${catalog.hip[i]}` : `cat:${i}`,
        ra: catalog.ra[i], dec: catalog.dec[i], vmag: catalog.vmag[i], bv: catalog.bv[i],
        pmra: catalog.pmra[i], pmdec: catalog.pmdec[i], parallax: catalog.parallax[i], source: 'catalog',
      })
    }
    return out
  }

  return {
    reference: fromCatalog,
    stars(q) {
      const out = fromCatalog(q)
      if (q.magLimit > SYNTHETIC_BRIGHT) {
        const c = radecToVector(q.ra, q.dec)
        for (const s of syntheticStarsInCone(seed, c, q.radius, q.magLimit)) {
          out.push({
            id: s.id, ra: Math.atan2(s.unit.y, s.unit.x), dec: Math.asin(s.unit.z), vmag: s.vmag, bv: s.bv,
            pmra: s.pmra, pmdec: s.pmdec, parallax: s.parallax, source: 'simulated',
          })
        }
      }
      return out
    },
  }
}

