import { Vector3 } from 'three'
import { DEG } from '../sim/astro/constants'
import { vectorToRadec } from '../sim/astro/frames'
import { fillTime, type Instrument } from '../sim/optics/instrument'
import { apparentDirection } from '../sim/sky/apparent'
import type { SkyModel } from '../sim/sky/model'

export interface StarTarget {
  id: string
  label: string
  ra: number       // deg, at the given date (proper motion applied)
  dec: number
  /** An exposure that fills its brightest pixel a third of the way, s. */
  exposure: number
}

/** Shortest exposure the shutter makes, s. */
export const MIN_EXPOSURE = 0.1

/**
 * Nearby stars to point at by name, for parallax work: those this telescope
 * can photograph without flooding, nearest first.
 */
export function nearbyStars(sky: SkyModel, jd: number, instrument: Instrument): StarTarget[] {
  const dir = new Vector3()
  return sky.nearby()
    .map(s => ({ s, exposure: fillTime(instrument, s.vmag) / 3 }))
    .filter(({ exposure }) => exposure >= MIN_EXPOSURE)
    .sort((a, b) => b.s.parallax - a.s.parallax)
    .map(({ s, exposure }) => {
      const { ra, dec } = vectorToRadec(apparentDirection(s.ra, s.dec, s.pmra, s.pmdec, 0, jd, null, dir))
      return {
        id: s.id, ra: ra / DEG, dec: dec / DEG, exposure: +Math.min(exposure, 60).toPrecision(1),
        label: `${s.id}, V ${s.vmag.toFixed(1)}, ${(1000 / s.parallax).toFixed(1)} pc`,
      }
    })
}
