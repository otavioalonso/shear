import type { AstrometricCatalog, CalibratedCatalog, FocusCurve, ParallaxSolution, SourceCatalog } from '../content/products'
import { KIND, imageOf } from '../content/products'
import type { DataProduct } from '../sim/products'

/** A short human label for a data product. */
export function describe(p: DataProduct): string {
  if (p.kind === KIND.IMAGE) {
    const img = imageOf(p)
    const h = img.header
    const what = img.unit === 'e-' ? 'calibrated science' : h.frame.replace('-', ' ')
    return `${what}${h.exposure ? ` ${h.exposure} s` : ''}${h.focuser !== undefined && h.frame === 'science' ? ` @ ${h.focuser.toFixed(3)} mm` : ''}`
  }
  if (p.kind === KIND.SOURCE_CATALOG) return `${(p.data as SourceCatalog).x.length} sources`
  if (p.kind === KIND.CALIBRATED_CATALOG) {
    const c = p.data as CalibratedCatalog
    return `calibrated catalog, ${c.match.filter(Boolean).length} known stars`
  }
  if (p.kind === KIND.ASTROMETRIC_CATALOG) {
    const c = p.data as AstrometricCatalog
    const date = new Date((c.epochJD - 2440587.5) * 86400e3).toISOString().slice(0, 10)
    return `astrometry ${date}, ${c.known.filter(Boolean).join(', ') || `${c.x.length} stars`}`
  }
  if (p.kind === KIND.PARALLAX_SOLUTION) {
    const s = (p.data as ParallaxSolution).stars[0]
    return s ? `parallax of ${s.id}: ${s.parallax.toFixed(0)} ± ${s.parallaxErr.toFixed(0)} mas` : 'parallax solution'
  }
  if (p.kind === KIND.FOCUS_CURVE) {
    const c = p.data as FocusCurve
    return Number.isFinite(c.best) ? `focus curve: best ${c.best.toFixed(3)} ± ${c.bestErr.toFixed(3)} mm` : 'focus curve: no minimum'
  }
  return p.kind
}

export const shortId = (id: string) => id.slice(0, 6)
