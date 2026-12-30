import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import type { StarCatalog } from './catalog'
import { vCompleteness } from './gaia'
import { surveyRedshifts, type SurveyRedshift } from './fields'
import type { SkyGalaxy } from './galaxies'
import { maxPixelRadius, pixToVec, queryCone, vecToPix } from './healpix'
import { galaxiesSeen } from './lensing'
import { hiddenUniverse, shearMaps, type HiddenUniverse, type ShearMap, type SourcePlane } from './structure'
import { resolvedNear, resolvedStars, type ResolvedGalaxy } from './resolved'
import { DEEP_DEPTH, SYNTHETIC_BRIGHT, deepStarsInCone, syntheticStarsInCone } from './synthetic'
import { covers, gaiaDesignation, type StarTile, type StarTileSource } from './tiles'
import { nearbySupernovae, supernovaeIn, type PublishedSupernova, type Supernova, type SupernovaQuery } from './supernovae'
import { asSkyStar, type VariableStar } from './variables'

/**
 * The sky: what stars exist (`stars`) and what the player can look up
 * (`reference`). One interface, so real catalogs (Gaia tiles) can replace the
 * simulated part without touching image synthesis or the pipeline.
 *
 * The bright catalog (HYG, V < 8, and a few nearby faint stars) everywhere;
 * real Gaia DR3 stars to G = 15 where star tiles are loaded (sky/tiles.ts);
 * simulated stars (sky/synthetic.ts) everywhere else, and deeper than the
 * tiles reach; simulated galaxies (sky/galaxies.ts), among and behind real
 * clusters whose gravity distorts them (sky/lensing.ts). Cepheids are real, with
 * their real light curves (sky/variables.ts), and so is the nearby galaxy
 * they reach out to, though its other stars are simulated (sky/resolved.ts).
 *
 * The reference catalog is the observatory's guide-star catalog: every star
 * to V = 20, as an all-sky survey like Gaia would have left it. Left out:
 * its errors (Gaia's at V = 20 are about 0.5 mas and 0.01 mag, far below
 * what one frame measures).
 */
export const REFERENCE_DEPTH = 20

export interface SkyStar {
  id: string
  ra: number        // rad, ICRS J2000
  dec: number       // rad
  vmag: number
  bv: number
  pmra: number      // mas/yr, includes cos dec
  pmdec: number     // mas/yr
  parallax: number  // mas, 0 if unknown
  /** catalog: the bright catalog; gaia: a Gaia DR3 tile; variable: the variable-star list; simulated: the generator. */
  source: 'catalog' | 'gaia' | 'variable' | 'simulated'
  /** For a star whose light changes: how (vmag is then its mean). */
  variable?: VariableStar
}

export interface ConeQuery {
  ra: number        // rad
  dec: number       // rad
  radius: number    // rad
  magLimit: number
  /** The filter magLimit is meant in, for galaxies (default V; stars are always listed by V). */
  filter?: string
}

export interface SkyModel {
  /** Stars in a cone. Fainter than V = 15, keep the cone to a degree or so: there are a billion. */
  stars(q: ConeQuery): SkyStar[]
  reference(q: ConeQuery): SkyStar[]
  /** Galaxies in a cone (a degree or so at most). */
  galaxies(q: ConeQuery): SkyGalaxy[]
  /** The known stars within 10 pc: whose distances you can hope to measure. */
  nearby(): SkyStar[]
  /** The known variable stars, brightest first. */
  variables(): readonly VariableStar[]
  /** Redshifts measured long ago with spectrographs, in the deep fields only (sky/fields.ts). */
  redshifts?(q: Pick<ConeQuery, 'ra' | 'dec' | 'radius'>): SurveyRedshift[]
  /** What all the matter in front of the survey's patch (sky/patch.ts) does to galaxies behind it, averaged over each set of redshifts. Seconds of work. */
  matterShear?(sources: SourcePlane[]): ShearMap[]
  /** The cosmology this sky was made with. No stage but the unblinding may ask. */
  truth?(): HiddenUniverse
  /** Supernovae in a cone that shine at some time between two Julian dates. */
  supernovae?(q: SupernovaQuery): Supernova[]
  /** The nearby ones that Earth's surveys published, as measured. */
  nearbySupernovae?(): PublishedSupernova[]
  /** Galaxies near enough to come apart into stars that reach into this cone; their stars are in `stars`. */
  resolved(q: ConeQuery): ResolvedGalaxy[]
  /**
   * Star tiles that cover part of this cone but are not loaded yet (empty
   * without tiles). While any are pending, `stars(q)` fills them with
   * simulated stars, so an observation should wait until this is empty.
   */
  pending?(q: ConeQuery): number[]
}

/**
 * A Gaia star this close to a bright-catalog star (both at J2000) is taken
 * to be the same star, or a companion blended into the catalog's combined
 * magnitude, and dropped: the catalog keeps it. Of the 426 catalog stars
 * with a Gaia star within 30″ in the shipped fields, 421 have one within
 * 1″ and 4 more within 1.9″ (the last, too bright for Gaia, has none within
 * 9″). 3″ is below the resolution of any instrument in the game. Left out:
 * light of a real star within 3″ of a V < 8 star that the catalog's
 * magnitude does not already include (Hipparcos magnitudes of such close
 * pairs are usually their combined light).
 */
export const CROSS_MATCH_RADIUS = 3 / 206264.806 // rad

/**
 * Is `s` the listed star itself? Whatever real list has it there, yes; of
 * the simulated stars only one as bright (within a magnitude), so that a
 * Cepheid in another galaxy does not clear its neighbours away.
 */
const takes = (variable: SkyStar, s: SkyStar) => s.source !== 'simulated' || Math.abs(s.vmag - variable.vmag) < 1

/**
 * The sky. `catalog`: the bright catalog; `seed`: the universe seed for the
 * simulated stars; `tiles`: real stars (optional; without it the faint sky
 * is all simulated, as before).
 */
export function createSkyModel(catalog: StarCatalog, seed: string, tiles?: StarTileSource): SkyModel {
  const variables = [...(catalog.variables ?? [])].sort((a, b) => a.vmag - b.vmag)
  const variableStars = variables.map(v => ({ unit: radecToVector(v.ra * DEG, v.dec * DEG), star: asSkyStar(v) }))
  const catalogStar = (i: number): SkyStar => ({
    id: catalog.meta.ids?.[i] ?? (catalog.hip[i] > 0 ? `HIP ${catalog.hip[i]}` : `cat:${i}`),
    ra: catalog.ra[i], dec: catalog.dec[i], vmag: catalog.vmag[i], bv: catalog.bv[i],
    pmra: catalog.pmra[i], pmdec: catalog.pmdec[i], parallax: catalog.parallax[i], source: 'catalog',
  })
  const fromCatalog = (q: ConeQuery): SkyStar[] => {
    const c = radecToVector(q.ra, q.dec)
    const cosR = Math.cos(q.radius)
    const out: SkyStar[] = []
    const u = catalog.unit
    for (let i = 0; i < catalog.count; i++) {
      if (catalog.vmag[i] >= q.magLimit) continue
      if (u[3 * i] * c.x + u[3 * i + 1] * c.y + u[3 * i + 2] * c.z < cosR) continue
      out.push(catalogStar(i))
    }
    return out
  }

  // Per tile, the stars that the bright catalog already holds.
  const duplicates = new WeakMap<StarTile, Uint8Array>()
  const duplicatesOf = (t: StarTile): Uint8Array => {
    let dup = duplicates.get(t)
    if (dup) return dup
    dup = new Uint8Array(t.count)
    const [tx, ty, tz] = pixToVec(t.order, t.pix)
    const near = Math.cos(maxPixelRadius(t.order) + CROSS_MATCH_RADIUS)
    // Compare chord lengths, not dot products: the catalog's unit vectors
    // are float32, normalised only to ~1e-7, which in 1 − cos θ is ~90″,
    // but in the chord only ~0.02″.
    const chord2 = (2 * Math.sin(CROSS_MATCH_RADIUS / 2)) ** 2
    const u = catalog.unit
    for (let i = 0; i < catalog.count; i++) {
      const cx = u[3 * i], cy = u[3 * i + 1], cz = u[3 * i + 2]
      if (cx * tx + cy * ty + cz * tz < near) continue
      for (let k = 0; k < t.count; k++) {
        const dx = cx - t.unit[3 * k], dy = cy - t.unit[3 * k + 1], dz = cz - t.unit[3 * k + 2]
        if (dx * dx + dy * dy + dz * dz < chord2) dup[k] = 1
      }
    }
    duplicates.set(t, dup)
    return dup
  }

  /** The cone's tiles: loaded ones, and listed ones still pending. */
  const tilesIn = (q: ConeQuery) => {
    const loaded: StarTile[] = []
    const pending: number[] = []
    if (!tiles) return { loaded, pending }
    const c = radecToVector(q.ra, q.dec)
    for (const pix of queryCone(tiles.index.order, c.x, c.y, c.z, q.radius)) {
      if (!covers(tiles.index, pix)) continue
      const t = tiles.tile(pix)
      if (t) loaded.push(t)
      else pending.push(pix)
    }
    return { loaded, pending }
  }

  const model: SkyModel = {
    reference: q => model.stars({ ...q, magLimit: Math.min(q.magLimit, REFERENCE_DEPTH) }),
    galaxies: q => galaxiesSeen(seed, radecToVector(q.ra, q.dec), q.radius, q.magLimit, q.filter),
    nearby: () => {
      const out: SkyStar[] = []
      for (let i = 0; i < catalog.count; i++) if (catalog.parallax[i] >= 100) out.push(catalogStar(i))
      return out
    },
    variables: () => variables,
    redshifts: q => surveyRedshifts(seed, q.ra, q.dec, q.radius),
    matterShear: sources => shearMaps(seed, sources),
    truth: () => hiddenUniverse(seed),
    supernovae: q => supernovaeIn(seed, q),
    nearbySupernovae: () => nearbySupernovae(seed),
    resolved: q => resolvedNear(radecToVector(q.ra, q.dec), q.radius),
    pending: q => tilesIn(q).pending,
    stars(q) {
      const out = fromCatalog(q)
      const c = radecToVector(q.ra, q.dec)
      const cosR = Math.cos(q.radius)
      const { loaded } = tilesIn(q)
      // V to which each loaded tile is complete: the simulated stars stand
      // aside there (of V < 15, none survive a G = 15 tile).
      const complete = new Map<number, number>()
      for (const t of loaded) {
        complete.set(t.pix, vCompleteness(t.gLimit))
        const dup = duplicatesOf(t)
        for (let k = 0; k < t.count; k++) {
          if (t.vmag[k] >= q.magLimit || dup[k]) continue
          if (t.unit[3 * k] * c.x + t.unit[3 * k + 1] * c.y + t.unit[3 * k + 2] * c.z < cosR) continue
          out.push({
            id: gaiaDesignation(t, k), ra: t.ra[k], dec: t.dec[k], vmag: t.vmag[k], bv: t.bv[k],
            pmra: t.pmra[k], pmdec: t.pmdec[k], parallax: t.parallax[k], source: 'gaia',
          })
        }
      }
      if (q.magLimit > SYNTHETIC_BRIGHT) {
        const order = tiles?.index.order ?? 0
        for (const s of [...syntheticStarsInCone(seed, c, q.radius, q.magLimit), ...deepStarsInCone(seed, c, q.radius, q.magLimit)]) {
          if (complete.size) {
            const limit = complete.get(vecToPix(order, s.unit.x, s.unit.y, s.unit.z))
            if (limit !== undefined && s.vmag < limit) continue
          }
          out.push({
            id: s.id, ra: Math.atan2(s.unit.y, s.unit.x), dec: Math.asin(s.unit.z), vmag: s.vmag, bv: s.bv,
            pmra: s.pmra, pmdec: s.pmdec, parallax: s.parallax, source: 'simulated',
          })
        }
        out.push(...resolvedStars(seed, c, q.radius, q.magLimit, DEEP_DEPTH))
      }
      // A variable star takes the place of whatever the lists above have at its position.
      const mine = variableStars.filter(({ unit }) => unit.dot(c) >= cosR)
      if (!mine.length) return out
      return [
        ...out.filter(s => !mine.some(v => Math.abs(s.dec - v.star.dec) < CROSS_MATCH_RADIUS
          && radecToVector(s.ra, s.dec).distanceTo(v.unit) < CROSS_MATCH_RADIUS && takes(v.star, s))),
        ...mine.map(v => v.star).filter(s => s.vmag < q.magLimit),
      ]
    },
  }
  return model
}

