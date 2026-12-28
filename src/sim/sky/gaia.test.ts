import { describe, it, expect } from 'vitest'
import { J2000 } from '../astro/constants'
import { radecToVector } from '../astro/frames'
import { loadCatalog } from '../../testing/catalog'
import { loadGaiaIndex, loadGaiaTile, loadGaiaTiles } from '../../testing/gaia'
import { apparentDirection } from './apparent'
import { bpRpToBv, gaiaToV, gMinusV, vCompleteness } from './gaia'
import { vecToPix } from './healpix'
import { gaiaDesignation, parseStarTile, type StarTile } from './tiles'

const DEG = Math.PI / 180
const MAS = DEG / 3.6e6
const ARCSEC = DEG / 3600
const index = loadGaiaIndex()
const source = loadGaiaTiles()
const tiles: StarTile[] = Object.keys(index.tiles).map(p => source.tile(Number(p))!)

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }
const quantile = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(q * (s.length - 1))] }
const robustSigma = (a: number[]) => { const m = median(a); return 1.4826 * median(a.map(x => Math.abs(x - m))) }

/** Every shipped Gaia star within `radius` (rad) of (ra, dec) (deg), at J2000. */
function cone(raDeg: number, decDeg: number, radius: number) {
  const c = radecToVector(raDeg * DEG, decDeg * DEG)
  const cosR = Math.cos(radius)
  const out: { t: StarTile, k: number }[] = []
  for (const t of tiles) {
    for (let k = 0; k < t.count; k++) {
      if (t.unit[3 * k] * c.x + t.unit[3 * k + 1] * c.y + t.unit[3 * k + 2] * c.z >= cosR) out.push({ t, k })
    }
  }
  return out
}

describe('Gaia DR3 tiles', () => {
  it('match their index, and hold the stars of their own pixel, bright to faint, to G = 15', () => {
    expect(index.licence).toBe('CC BY-SA 3.0 IGO')
    expect(tiles.reduce((n, t) => n + t.count, 0)).toBe(index.stars)
    for (const t of tiles) {
      expect(t.count).toBe(index.tiles[String(t.pix)])
      for (let k = 0; k < t.count; k++) {
        expect(t.g[k]).toBeLessThanOrEqual(index.gLimit) // G < 15, stored to 1 mmag
        if (k > 0) expect(t.g[k]).toBeGreaterThanOrEqual(t.g[k - 1])
      }
      // Gaia positions are at J2016.0; tiles are cut on them, so check a few
      // slow stars (moving < 1″ in 16 years) lie in their tile at J2000 too.
      let checked = 0
      for (let k = 0; k < t.count && checked < 20; k++) {
        if (Math.hypot(t.pmra[k], t.pmdec[k]) * 16 > 1000) continue
        const near = (d: number) => vecToPix(t.order, t.unit[3 * k] + d, t.unit[3 * k + 1], t.unit[3 * k + 2]) === t.pix
        if (near(0)) checked++
        else expect(near(1e-5) || near(-1e-5)).toBe(true) // on the edge
      }
    }
  })

  it('decode to the values in the Gaia archive', () => {
    // Three stars as the Gaia DR3 archive gives them (gaia_source, read from
    // the HATS copy on the stpubdata bucket): source_id, ra, dec (deg, J2016.0),
    // G, BP−RP, pmra, pmdec (mas/yr), parallax (mas).
    const archive = [
      ['3011875919747104640', 85.13729557008712, -10.197304961508088, 9.032464027404785, 1.310495376586914, 1.2281641843073778, -1.9758259781772105, 2.7750729914740826],
      ['3010491497169908224', 83.92922591380842, -10.562588717300152, 9.078039169311523, 0.738555908203125, 29.12792460588136, -68.00316105659326, 6.777639037391444],
      ['3012083761804692224', 85.00868058671496, -9.920975143176854, 9.081143379211426, 0.7890415191650391, 64.52609955039732, 5.6585534431498505, 9.666325110791805],
    ] as const
    const epoch2016 = J2000 + 16 * 365.25
    for (const [id, ra, dec, g, bpRp, pmra, pmdec, plx] of archive) {
      const hit = cone(ra, dec, 60 * ARCSEC).find(({ t, k }) => gaiaDesignation(t, k) === `Gaia DR3 ${id}`)
      expect(hit, id).toBeDefined()
      const { t, k } = hit!
      expect(t.g[k]).toBeCloseTo(g, 3)
      expect(t.bpRp[k]).toBeCloseTo(bpRp, 3)
      expect(t.pmra[k]).toBeCloseTo(pmra, 4)
      expect(t.pmdec[k]).toBeCloseTo(pmdec, 4)
      expect(t.parallax[k]).toBeCloseTo(plx, 4)
      // Stored at J2000; carried forward to J2016.0 (no parallax: barycentric)
      // it is where Gaia measured it, to the 0.3 mas storage step.
      const at2016 = apparentDirection(t.ra[k], t.dec[k], t.pmra[k], t.pmdec[k], 0, epoch2016, null)
      const gaia = radecToVector(ra * DEG, dec * DEG)
      expect(at2016.distanceTo(gaia) / MAS).toBeLessThan(0.5) // chord ≈ angle; acos(dot) cannot resolve a mas
    }
  })

  it('give the star counts and colours of the real sky in a known field', () => {
    // A 2° cone south of Orion's belt, counted directly from the Gaia DR3
    // archive rows (HATS partition 3/334, positions moved to J2000 with the
    // proper motion): 5 418 stars with G < 15. Counts by G, with G rounded to
    // 1 mmag as the tiles store it (3 stars round up to G = 15.000).
    const stars = cone(84.375, -9.594, 2 * DEG)
    const g = stars.map(({ t, k }) => t.g[k])
    const bins = [[0, 10], [10, 12], [12, 13], [13, 14], [14, 15.0005]].map(([a, b]) => g.filter(x => x >= a && x < b).length)
    expect(stars.length).toBe(5418)
    expect(bins).toEqual([131, 536, 696, 1354, 2698 + 3])
    // Colours: 25 without BP−RP; BP−RP quantiles 10/50/90% as in the archive.
    const c = stars.map(({ t, k }) => t.bpRp[k]).filter(Number.isFinite)
    expect(stars.length - c.length).toBe(25)
    expect(quantile(c, 0.1)).toBeCloseTo(0.781, 2)
    expect(quantile(c, 0.5)).toBeCloseTo(1.045, 2)
    expect(quantile(c, 0.9)).toBeCloseTo(1.731, 2)
    // Thresholds between the 1 mmag storage steps, so rounding moves no star across.
    expect(c.filter(x => x > 1.0005).length).toBe(2999)
    expect(c.filter(x => x > 2.0005).length).toBe(310)
  })

  it('give V and B−V that agree with Hipparcos', () => {
    // Every bright-catalog star (HYG: Hipparcos V and B−V) in the shipped
    // fields with a Gaia counterpart within 1″.
    const cat = loadCatalog()
    const dv: number[] = [], dbv: number[] = []
    for (const t of tiles) {
      for (let i = 0; i < cat.count; i++) {
        const u = [cat.unit[3 * i], cat.unit[3 * i + 1], cat.unit[3 * i + 2]]
        if (vecToPix(t.order, u[0], u[1], u[2]) !== t.pix) continue
        for (let k = 0; k < t.count && t.g[k] < 9.5; k++) {
          // chord, not dot product: the catalog's unit vectors are float32
          const d = Math.hypot(u[0] - t.unit[3 * k], u[1] - t.unit[3 * k + 1], u[2] - t.unit[3 * k + 2])
          if (d > ARCSEC) continue
          if (cat.vmag[i] < 6) continue // Gaia saturates; HYG's V there is often of a whole multiple system
          dv.push(t.vmag[k] - cat.vmag[i])
          if (Number.isFinite(t.bpRp[k])) dbv.push(t.bv[k] - cat.bv[i])
        }
      }
    }
    expect(dv.length).toBeGreaterThan(300)
    // Riello et al. 2021 quote σ = 0.03 mag for the G−V relation.
    expect(Math.abs(median(dv))).toBeLessThan(0.03)
    expect(robustSigma(dv)).toBeLessThan(0.04)
    expect(Math.abs(median(dbv))).toBeLessThan(0.03)
    expect(robustSigma(dbv)).toBeLessThan(0.06)
  })

  it('find the Pleiades where Gaia DR2 put them', () => {
    // Gaia Collaboration, Babusiaux et al. 2018, A&A 616, A10, Table 3
    // (Melotte 22): parallax 7.364 mas, proper motion (+19.997, −45.548) mas/yr.
    // Members: stars within 1.5° of the centre moving with the cluster.
    const members = cone(56.75, 24.12, 1.5 * DEG)
      .filter(({ t, k }) => Math.hypot(t.pmra[k] - 20, t.pmdec[k] + 45.5) < 4)
    expect(members.length).toBeGreaterThan(200)
    expect(median(members.map(({ t, k }) => t.parallax[k]))).toBeCloseTo(7.36, 1)
    expect(median(members.map(({ t, k }) => t.pmra[k]))).toBeCloseTo(20.0, 0)
    expect(median(members.map(({ t, k }) => t.pmdec[k]))).toBeCloseTo(-45.5, 0)
  })
})

describe('Gaia to Johnson', () => {
  it('follows Riello et al. 2021 at tabulated colours', () => {
    // G − V at BP−RP = 0, 1, 2 from the published cubic.
    expect(gMinusV(0)).toBeCloseTo(-0.02704, 5)
    expect(gMinusV(1)).toBeCloseTo(-0.02704 + 0.01424 - 0.2156 + 0.01426, 5)
    expect(gMinusV(2)).toBeCloseTo(-0.02704 + 0.02848 - 0.8624 + 0.11408, 5)
    // No colour: a solar one.
    expect(gaiaToV(10, NaN)).toBeCloseTo(gaiaToV(10, 0.82), 6)
    // A tile cut at G = 15 is complete to V = 15.027.
    expect(vCompleteness(15)).toBeCloseTo(15.027, 3)
  })

  it('gives the Sun its B−V', () => {
    // The Sun: BP−RP = 0.82 (Casagrande & VandenBerg 2018), B−V = 0.653
    // (Ramírez et al. 2012).
    expect(bpRpToBv(0.82)).toBeCloseTo(0.653, 1)
  })

  it('rejects a damaged tile', () => {
    const buf = loadGaiaTile(index, Number(Object.keys(index.tiles)[0]))
    expect(buf.count).toBeGreaterThan(0)
    expect(() => parseStarTile(new ArrayBuffer(10))).toThrow()
    const bad = new Uint8Array(64)
    bad.set([83, 71, 84, 50]) // "SGT2"
    expect(() => parseStarTile(bad.buffer)).toThrow(/magic/)
  })
})
