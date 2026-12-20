import type { CalibratedCatalog, SourceCatalog } from '../content/products'
import { KIND, imageOf } from '../content/products'
import type { DataProduct } from '../sim/products'

/** A short human label for a data product. */
export function describe(p: DataProduct): string {
  if (p.kind === KIND.IMAGE) {
    const img = imageOf(p)
    const h = img.header
    const what = img.unit === 'e-' ? 'calibrated science' : h.frame.replace('-', ' ')
    return `${what}${h.exposure ? ` ${h.exposure} s` : ''}`
  }
  if (p.kind === KIND.SOURCE_CATALOG) return `${(p.data as SourceCatalog).x.length} sources`
  if (p.kind === KIND.CALIBRATED_CATALOG) {
    const c = p.data as CalibratedCatalog
    return `calibrated catalog, ${c.match.filter(Boolean).length} known stars`
  }
  return p.kind
}

export const shortId = (id: string) => id.slice(0, 6)
