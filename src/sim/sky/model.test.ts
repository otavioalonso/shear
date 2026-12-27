import { describe, it, expect } from 'vitest'
import { radecToVector } from '../astro/frames'
import { loadCatalog } from '../../testing/catalog'
import { loadGaiaIndex, loadGaiaTiles } from '../../testing/gaia'
import { vecToPix } from './healpix'
import { createSkyModel, CROSS_MATCH_RADIUS, type ConeQuery, type SkyStar } from './model'
import { covers, memoryTileSource, type StarTile } from './tiles'

const DEG = Math.PI / 180
const catalog = loadCatalog()
const tiles = loadGaiaTiles()
const index = loadGaiaIndex()
const seed = 'gaia-test'

const unitOf = (s: SkyStar) => radecToVector(s.ra, s.dec)
const pixOf = (s: SkyStar) => { const u = unitOf(s); return vecToPix(index.order, u.x, u.y, u.z) }
const bySource = (stars: SkyStar[]) => {
  const n = { catalog: 0, gaia: 0, variable: 0, simulated: 0 }
  for (const s of stars) n[s.source]++
  return n
}

describe('sky model with Gaia tiles', () => {
  // Orion's belt, the First Light field: inside the shipped tiles.
  const q: ConeQuery = { ra: 83.8 * DEG, dec: -5.4 * DEG, radius: 5 * DEG, magLimit: 15 }

  it('is unchanged without tiles', () => {
    const plain = createSkyModel(catalog, seed)
    expect(plain.pending!(q)).toEqual([])
    const n = bySource(plain.stars(q))
    expect(n.gaia).toBe(0)
    expect(n.simulated).toBeGreaterThan(1000)
  })

  it('gives real stars where tiles cover the sky, and simulates none there', () => {
    const sky = createSkyModel(catalog, seed, tiles)
    expect(sky.pending!(q)).toEqual([])
    const stars = sky.stars(q)
    const n = bySource(stars)
    expect(n.simulated).toBe(0)
    expect(n.catalog).toBeGreaterThan(50)
    // Every tile star in the cone with V < 15 is there, less those the
    // bright catalog already holds.
    const c = radecToVector(q.ra, q.dec)
    let inCone = 0
    for (const p of Object.keys(index.tiles)) {
      const t = tiles.tile(Number(p))!
      for (let k = 0; k < t.count; k++) {
        if (t.vmag[k] < q.magLimit && t.unit[3 * k] * c.x + t.unit[3 * k + 1] * c.y + t.unit[3 * k + 2] * c.z >= Math.cos(q.radius)) inCone++
      }
    }
    expect(n.gaia).toBeLessThan(inCone) // less the duplicates: see below
    expect(n.gaia).toBeGreaterThan(0.95 * inCone)
    // Same answer every time, from a fresh model too.
    expect(createSkyModel(catalog, seed, tiles).stars(q).map(s => s.id)).toEqual(stars.map(s => s.id))
    // IDs are Gaia's.
    expect(stars.find(s => s.source === 'gaia')!.id).toMatch(/^Gaia DR3 \d{15,19}$/)
  })

  it('never counts a bright-catalog star twice', () => {
    const stars = createSkyModel(catalog, seed, tiles).stars(q)
    const bright = stars.filter(s => s.source === 'catalog').map(unitOf)
    const chord = 2 * Math.sin(CROSS_MATCH_RADIUS / 2)
    let near = 0
    for (const s of stars) {
      if (s.source !== 'gaia') continue
      const u = unitOf(s)
      for (const b of bright) if (u.distanceTo(b) < chord) near++
    }
    expect(near).toBe(0)
    // ...and it dropped about one Gaia star per catalog star: Gaia sees
    // nearly all of them (not the very brightest), and a few catalog stars
    // have a resolved companion within 3″ too. Gaia stars of V < 8 with no
    // catalog star near them stay: Hipparcos, behind the catalog, is
    // complete only to V ≈ 7.3–9 (ESA 1997), and in these fields Gaia
    // finds 107 of V < 8 that HYG lacks.
    const c = radecToVector(q.ra, q.dec)
    let inCone = 0
    for (const p of Object.keys(index.tiles)) {
      const t = tiles.tile(Number(p))!
      for (let k = 0; k < t.count; k++) {
        if (t.vmag[k] < q.magLimit && t.unit[3 * k] * c.x + t.unit[3 * k + 1] * c.y + t.unit[3 * k + 2] * c.z >= Math.cos(q.radius)) inCone++
      }
    }
    const dropped = inCone - stars.filter(s => s.source === 'gaia').length
    expect(dropped).toBeGreaterThan(0.9 * bright.length)
    expect(dropped).toBeLessThan(1.1 * bright.length)
  })

  it('simulates the sky beyond the tiles, and only there', () => {
    // Straddle the edge of the shipped Orion field (7° around the belt).
    const edge: ConeQuery = { ra: 83.8 * DEG, dec: 2.0 * DEG, radius: 2 * DEG, magLimit: 14 }
    const stars = createSkyModel(catalog, seed, tiles).stars(edge)
    const n = bySource(stars)
    expect(n.gaia).toBeGreaterThan(100)
    expect(n.simulated).toBeGreaterThan(100)
    for (const s of stars) {
      if (s.source === 'simulated') expect(covers(index, pixOf(s))).toBe(false)
      if (s.source === 'gaia') expect(covers(index, pixOf(s))).toBe(true)
    }
  })

  it('reports tiles still loading, and fills them with simulated stars meanwhile', () => {
    const all = Object.keys(index.tiles).map(p => tiles.tile(Number(p))!)
    const half = memoryTileSource(index, all.filter((_, i) => i % 2 === 0))
    const sky = createSkyModel(catalog, seed, half)
    const pending = sky.pending!(q)
    expect(pending.length).toBeGreaterThan(5)
    for (const p of pending) expect(half.tile(p)).toBeUndefined()
    const stars = sky.stars(q)
    const pendingSet = new Set(pending)
    for (const s of stars) {
      if (s.source === 'simulated') expect(pendingSet.has(pixOf(s))).toBe(true)
    }
    expect(bySource(stars).simulated).toBeGreaterThan(100)
  })

  it('has every star to V = 20 in the reference catalog, and none fainter', () => {
    const sky = createSkyModel(catalog, seed, tiles)
    const small = { ra: 85.2 * DEG, dec: -7.4 * DEG, radius: 0.2 * DEG, magLimit: 99 }
    const ref = sky.reference(small)
    const all = sky.stars({ ...small, magLimit: 25 })
    expect(ref.map(s => s.id).sort()).toEqual(all.filter(s => s.vmag < 20).map(s => s.id).sort())
    expect(ref.some(s => s.source === 'gaia')).toBe(true)
    expect(all.length).toBeGreaterThan(3 * ref.length)
  })

  it('rejects tiles of another order than the index', () => {
    const t = tiles.tile(Number(Object.keys(index.tiles)[0]))!
    expect(() => memoryTileSource(index, [{ ...t, order: 4 } as StarTile])).toThrow()
  })
})
