import { Vector3 } from 'three'
import { DEG } from '../sim/astro/constants'
import { vectorToRadec } from '../sim/astro/frames'
import { apparentDirection } from '../sim/sky/apparent'
import type { SkyModel } from '../sim/sky/model'

export interface StarTarget {
  id: string
  label: string
  ra: number     // deg, at the given date (proper motion applied)
  dec: number
}

/**
 * Named stars worth pointing at by name, for parallax work: the nearest ones
 * in the reference catalog (parallax above 50 mas, within 20 pc), nearest
 * first, leaving out those brighter than V = 5.5, which saturate a long-focus
 * telescope even in a tenth of a second.
 */
export function nearbyStars(sky: SkyModel, jd: number, limit = 60): StarTarget[] {
  const dir = new Vector3()
  return sky.reference({ ra: 0, dec: 0, radius: Math.PI, magLimit: 8 })
    .filter(s => s.parallax >= 50 && s.vmag >= 5.5)
    .sort((a, b) => b.parallax - a.parallax)
    .slice(0, limit)
    .map(s => {
      const { ra, dec } = vectorToRadec(apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, 0, jd, null, dir))
      return {
        id: s.id, ra: ra / DEG, dec: dec / DEG,
        label: `${s.id}, V ${s.vmag.toFixed(1)}, ${(1000 / s.parallax).toFixed(1)} pc`,
      }
    })
}
