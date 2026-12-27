/**
 * The real star catalog (public/data/stars, built by
 * tools/data/build_star_catalog.py): structure-of-arrays float32 columns.
 * Loading the bytes is the caller's job (fetch in the browser, fs in Node),
 * so this module stays free of I/O.
 */

import type { VariableStar } from './variables'

export interface StarCatalogMeta {
  source: string
  magLimit: number
  epoch: string
  count: number
  fields: string[]
  names: Record<string, string>
  /** Ids of the nearby faint stars merged in (tools/data/build_nearby_stars.py), by index. */
  ids?: Record<string, string>
}

export interface StarCatalog {
  meta: StarCatalogMeta
  count: number
  ra: Float32Array        // rad, ICRS J2000
  dec: Float32Array       // rad
  vmag: Float32Array
  bv: Float32Array
  pmra: Float32Array      // mas/yr, includes cos dec
  pmdec: Float32Array     // mas/yr
  parallax: Float32Array  // mas, 0 if unknown
  hip: Float32Array
  /** Unit vectors (x, y, z per star), for fast cone searches. */
  unit: Float32Array
  /** Stars whose light changes (public/data/variables); they stand in for their entries above. */
  variables?: readonly VariableStar[]
}

export function parseStarCatalog(bytes: ArrayBuffer, meta: StarCatalogMeta): StarCatalog {
  const n = meta.count
  if (bytes.byteLength !== n * 4 * meta.fields.length) throw new Error('star catalog size does not match its metadata')
  const col = (name: string) => {
    const k = meta.fields.indexOf(name)
    if (k < 0) throw new Error(`star catalog has no ${name} column`)
    return new Float32Array(bytes, k * n * 4, n)
  }
  const ra = col('ra')
  const dec = col('dec')
  const unit = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    const c = Math.cos(dec[i])
    unit[3 * i] = c * Math.cos(ra[i])
    unit[3 * i + 1] = c * Math.sin(ra[i])
    unit[3 * i + 2] = Math.sin(dec[i])
  }
  return {
    meta, count: n, ra, dec, vmag: col('vmag'), bv: col('bv'), pmra: col('pmra'), pmdec: col('pmdec'),
    parallax: col('parallax'), hip: col('hip'), unit,
  }
}
