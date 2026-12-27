import { Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { contentHash } from '../hash'
import { galaxiesInCone } from './galaxies'

/**
 * Deep fields: the places where Earth's telescopes looked longest, chosen
 * for having no bright stars and little of the Milky Way's dust in the way.
 * In them spectrographs measured the redshifts of thousands of faint
 * galaxies, which is what surveys test and train their photometric
 * redshifts on.
 */
export interface DeepField {
  name: string
  ra: number    // deg, ICRS
  dec: number   // deg
  note: string
}

export const DEEP_FIELDS: readonly DeepField[] = [
  { name: 'XMM-LSS', ra: 36.45, dec: -4.6, note: 'in Cetus' },
  { name: 'Chandra Deep Field South', ra: 53.12, dec: -27.8, note: 'in Fornax' },
  { name: 'COSMOS', ra: 150.12, dec: 2.2, note: 'in Sextans' },
  { name: 'Hubble Deep Field North', ra: 189.23, dec: 62.22, note: 'in Ursa Major' },
  { name: 'Extended Groth Strip', ra: 214.8, dec: 52.8, note: 'in Boötes' },
  { name: 'Boötes Field', ra: 218.0, dec: 34.3, note: 'in Boötes' },
  { name: 'SA22', ra: 334.4, dec: 0.2, note: 'in Aquarius' },
  { name: 'ELAIS-S1', ra: 9.0, dec: -43.5, note: 'in Phoenix' },
]

/** deg: how far from a field's centre its redshift survey reaches. */
export const SURVEY_RADIUS = 0.5
/** Its limit and completeness, those of the VIMOS VLT Deep Survey: i (AB) to 24, one galaxy in four (Le Fèvre et al. 2005, A&A 439, 845). */
export const SURVEY_DEPTH = 24
export const SURVEY_SAMPLING = 0.25

export interface SurveyRedshift {
  ra: number        // rad
  dec: number       // rad
  redshift: number
  imag: number
}

/**
 * The redshifts surveyed within `radius` (rad) of a position: of the
 * galaxies the simulated sky holds there, so that they fit what a telescope
 * sees. Errors of real ones, about 0.001, and the few per cent that are
 * plain wrong, are left out.
 */
export function surveyRedshifts(seed: string, ra: number, dec: number, radius: number): SurveyRedshift[] {
  const c = radecToVector(ra, dec, new Vector3())
  const reach = Math.cos(SURVEY_RADIUS * DEG)
  const fields = DEEP_FIELDS.map(f => radecToVector(f.ra * DEG, f.dec * DEG)).filter(f => f.angleTo(c) < radius + SURVEY_RADIUS * DEG)
  if (!fields.length) return []
  return galaxiesInCone(seed, c, radius, SURVEY_DEPTH, 'i').filter(g => {
    const u = radecToVector(g.ra, g.dec)
    return fields.some(f => f.dot(u) >= reach)
      && parseInt(contentHash({ seed, spectrum: g.id }).slice(-6), 16) / 0x1000000 < SURVEY_SAMPLING
  }).map(g => ({ ra: g.ra, dec: g.dec, redshift: g.redshift, imag: g.imag }))
}
