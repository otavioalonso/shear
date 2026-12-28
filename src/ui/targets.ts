import { Vector3 } from 'three'
import { DEG } from '../sim/astro/constants'
import { vectorToRadec } from '../sim/astro/frames'
import { fillTime, type Instrument } from '../sim/optics/instrument'
import { apparentDirection } from '../sim/sky/apparent'
import { clearOfSun, nextUp, type ProgrammeTarget } from '../sim/programme'
import { LENS_CLUSTERS, aimAt } from '../sim/sky/clusters'
import { DEEP_FIELDS, type DeepField } from '../sim/sky/fields'
import { RESOLVED } from '../sim/sky/resolved'
import { brightest } from '../sim/sky/variables'
import { bodyOf, worldTime, type WorldState } from '../sim/world'
import type { SkyModel } from '../sim/sky/model'

export interface StarTarget {
  id: string
  label: string
  ra: number       // deg, at the given date (proper motion applied)
  dec: number
  /** An exposure that fills its brightest pixel a third of the way, s. */
  exposure: number
}

/** Something to put in an observing programme. */
export interface ProgrammeChoice extends ProgrammeTarget {
  /** What the old catalogs say of it. */
  note: string
}

/** Galaxies whose Cepheids need the big telescope (a mirror over 2 m): at V = 21 the 0.9 m would need hours a visit. */
const GALAXY_APERTURE = 2
/** Seconds for one visit to a galaxy: in 120 s the 4 m measures stars of V = 22 to about 0.05 mag. */
const GALAXY_EXPOSURE = 120

/**
 * What this telescope can follow in a programme from here, now: the charted
 * Cepheids it can photograph without flooding, shortest period first, and
 * for the big one the galaxies it can resolve into stars.
 */
export function programmeChoices(world: WorldState, structureId: string, sky: SkyModel, instrument: Instrument): ProgrammeChoice[] {
  const s = world.structures[structureId]
  const body = bodyOf(world, s.bodyId), t = worldTime(world)
  const visible = (g: ProgrammeTarget) => clearOfSun(body, world.universe.epochJD, t, g.ra, g.dec)
    && nextUp(body, s.site, g.ra, g.dec, t, g.exposure) !== null
  const stars = sky.variables().filter(v => !v.galaxy)
    .map(v => ({ v, exposure: fillTime(instrument, brightest(v)) / 3 }))
    .filter(({ exposure }) => exposure >= MIN_EXPOSURE)
    .sort((a, b) => a.v.period - b.v.period)
    .map(({ v, exposure }) => ({
      name: v.name, ra: v.ra, dec: v.dec, exposure: +Math.min(exposure, 60).toPrecision(2),
      note: `V ${v.vmag.toFixed(1)}, ${v.period < 8 ? 'quick' : v.period < 20 ? 'slow' : 'very slow'}`,
    }))
  const galaxies = instrument.aperture < GALAXY_APERTURE ? [] : RESOLVED.map(g => ({
    name: g.name, ra: g.ra, dec: g.dec, exposure: GALAXY_EXPOSURE, note: 'a galaxy you can see star by star',
  }))
  return [...galaxies, ...stars].filter(visible)
}

/** What to point a mosaic camera at: `rises`, seconds until it is up. */
export interface FieldChoice extends DeepField { rises: number, cluster: boolean }
const FIELDS = [
  ...DEEP_FIELDS.map(f => ({ ...f, cluster: false })),
  ...LENS_CLUSTERS.map(c => ({ name: c.name, note: `${c.note}, redshift ${c.redshift}`, ...aimAt(c), cluster: true })),
]

/** The deep fields, then the clusters of galaxies; of each, those up now first, then in the order they rise. Those too close to the Sun or never up are left out. */
export function mosaicFields(world: WorldState, structureId: string): FieldChoice[] {
  const s = world.structures[structureId]
  const body = bodyOf(world, s.bodyId), t = worldTime(world)
  return FIELDS.filter(f => clearOfSun(body, world.universe.epochJD, t, f.ra, f.dec)).flatMap(f => {
    const up = nextUp(body, s.site, f.ra, f.dec, t, DEEP_FIELD_TIME)
    return up === null ? [] : [{ ...f, rises: Math.max(0, up - t) }]
  }).sort((a, b) => +a.cluster - +b.cluster || a.rises - b.rises)
}
/** Seconds a field should stay up: four filters of two minutes. */
const DEEP_FIELD_TIME = 700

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
