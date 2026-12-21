import { bpRpToBv, gaiaToJ2000, gaiaToV, GAIA_EPOCH } from './gaia'
import { MAX_ORDER, pixelCount } from './healpix'

/**
 * Real stars in HEALPix tiles (public/data/gaia, built by
 * tools/data/build_gaia_tiles.py from Gaia DR3). This module parses tiles and
 * says what a tile source is; fetching them is the caller's job (fetch in
 * the browser, src/scene/skyData.ts; fs in tests, src/testing/gaia.ts), so
 * the simulation stays free of I/O.
 */

/** public/data/gaia/index.json: what the tile set holds. */
export interface StarTileIndex {
  format: 'SGT1'
  version: number
  source: string
  licence: string
  credit: string
  citation: string
  /** HEALPix order of the tiles (nested scheme, ICRS). */
  order: number
  /** Every star brighter than this Gaia G is in its tile. */
  gLimit: number
  /** Epoch of the positions in the tiles, Julian year. */
  epoch: number
  /** The tiles that exist, with their star counts. A tile not listed is not covered. */
  tiles: Record<string, number>
  stars: number
}

/** One tile's stars, sorted from bright to faint in G. */
export interface StarTile {
  order: number
  pix: number
  count: number
  gLimit: number
  /** Gaia DR3 source_id, low and high 32 bits. */
  idLo: Uint32Array
  idHi: Uint32Array
  ra: Float64Array        // rad, ICRS, moved to J2000 with the proper motion
  dec: Float64Array       // rad
  /** Unit vectors (x, y, z per star) at J2000, for cone searches. */
  unit: Float64Array
  pmra: Float32Array      // mas/yr, includes cos dec; 0 when Gaia has none
  pmdec: Float32Array     // mas/yr
  parallax: Float32Array  // mas; 0 when Gaia has none (can be negative: a measurement)
  g: Float32Array         // Gaia G
  bpRp: Float32Array      // Gaia BP−RP, NaN when Gaia has none
  vmag: Float32Array      // Johnson V (gaia.ts)
  bv: Float32Array        // Johnson B−V (gaia.ts)
}

/**
 * Where a sky model gets tiles. `tile` must answer synchronously: it returns
 * the tile if it is loaded, undefined if not (yet). A tile listed in the
 * index but not loaded is "pending": the model fills it with simulated stars
 * until it arrives, and says so (SkyModel.pending), so callers that need the
 * final sky (an observation) can load it first.
 */
export interface StarTileSource {
  index: StarTileIndex
  tile(pix: number): StarTile | undefined
}

const HEADER = 32
const DEG = Math.PI / 180
const TWO32 = 4294967296

/** Parse one tile file (layout: tools/data/build_gaia_tiles.py). */
export function parseStarTile(bytes: ArrayBuffer): StarTile {
  if (bytes.byteLength < HEADER) throw new Error('star tile: too short')
  const head = new DataView(bytes, 0, HEADER)
  const magic = String.fromCharCode(head.getUint8(0), head.getUint8(1), head.getUint8(2), head.getUint8(3))
  if (magic !== 'SGT1') throw new Error(`star tile: bad magic ${JSON.stringify(magic)}`)
  const version = head.getUint32(4, true)
  if (version !== 1) throw new Error(`star tile: unknown version ${version}`)
  const order = head.getUint32(8, true)
  const pix = head.getUint32(12, true)
  const n = head.getUint32(16, true)
  const gLimit = head.getFloat32(20, true)
  const epoch = head.getFloat32(24, true)
  if (order > MAX_ORDER || pix >= pixelCount(order)) throw new Error(`star tile: bad pixel ${order}/${pix}`)
  if (epoch !== GAIA_EPOCH) throw new Error(`star tile: epoch ${epoch}, expected ${GAIA_EPOCH}`)
  if (bytes.byteLength !== HEADER + n * 32) throw new Error('star tile: size does not match its star count')

  // Typed arrays need aligned offsets; the layout keeps them aligned, but the
  // buffer handed in may be a view into a larger one, so copy to be safe.
  let off = HEADER
  const u32 = () => { const a = new Uint32Array(bytes.slice(off, off + 4 * n)); off += 4 * n; return a }
  const f32 = () => { const a = new Float32Array(bytes.slice(off, off + 4 * n)); off += 4 * n; return a }
  const idLo = u32(), idHi = u32(), raQ = u32(), decQ = u32()
  const pmra = f32(), pmdec = f32(), parallax = f32()
  const gQ = new Uint16Array(bytes.slice(off, off + 2 * n)); off += 2 * n
  const cQ = new Int16Array(bytes.slice(off, off + 2 * n))

  const ra = new Float64Array(n), dec = new Float64Array(n), unit = new Float64Array(3 * n)
  const g = new Float32Array(n), bpRp = new Float32Array(n), vmag = new Float32Array(n), bv = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(pmra[i]) || !Number.isFinite(pmdec[i])) { pmra[i] = 0; pmdec[i] = 0 }
    if (!Number.isFinite(parallax[i])) parallax[i] = 0
    const [r, d] = gaiaToJ2000((raQ[i] / TWO32) * 2 * Math.PI, (decQ[i] / TWO32) * Math.PI - 90 * DEG, pmra[i], pmdec[i])
    ra[i] = r; dec[i] = d
    const c = Math.cos(d)
    unit[3 * i] = c * Math.cos(r)
    unit[3 * i + 1] = c * Math.sin(r)
    unit[3 * i + 2] = Math.sin(d)
    g[i] = gQ[i] / 1000
    bpRp[i] = cQ[i] === -32768 ? NaN : cQ[i] / 1000
    vmag[i] = gaiaToV(g[i], bpRp[i])
    bv[i] = bpRpToBv(bpRp[i])
  }
  return { order, pix, count: n, gLimit, idLo, idHi, ra, dec, unit, pmra, pmdec, parallax, g, bpRp, vmag, bv }
}

/** The star's Gaia DR3 designation, e.g. "Gaia DR3 3017364132641611648". */
export function gaiaDesignation(tile: StarTile, i: number): string {
  return `Gaia DR3 ${((BigInt(tile.idHi[i]) << 32n) | BigInt(tile.idLo[i])).toString()}`
}

/** True if the index lists this tile (it exists, loaded or not). */
export function covers(index: StarTileIndex, pix: number): boolean {
  return Object.prototype.hasOwnProperty.call(index.tiles, String(pix))
}

/** A tile source over tiles already in memory. */
export function memoryTileSource(index: StarTileIndex, tiles: Iterable<StarTile>): StarTileSource {
  const map = new Map<number, StarTile>()
  for (const t of tiles) {
    if (t.order !== index.order) throw new Error(`star tile ${t.pix} has order ${t.order}, the index ${index.order}`)
    map.set(t.pix, t)
  }
  return { index, tile: pix => map.get(pix) }
}
