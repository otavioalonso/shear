import type {
  CosmologyFit, CosmologyResult, GalaxySlices, ShearCorrelations, ShearFields, SurveyData, ColourCatalog, ColourImage, MassMap, PsfModel, ShapeCatalog, ShearTest, MosaicCalibration, MosaicExposure, PhotometricRedshifts,
  AstrometricCatalog, CalibratedCatalog, FocusCurve, GalaxyDistance, LightCurves, ParallaxSolution, PeriodLuminosity, SourceCatalog, VariableCatalog,
} from '../content/products'
import { KIND, fieldName, imageOf } from '../content/products'
import { instruments } from '../content/registry'
import { game } from '../scene/game'
import type { DataProduct } from '../sim/products'
import { surveyArea } from '../sim/survey'

/** A short human label for a data product. */
export function describe(p: DataProduct): string {
  if (p.kind === KIND.IMAGE) {
    const img = imageOf(p)
    const h = img.header
    const scope = telescopeCount() > 1 ? ` (${telescopeName(h.structureId)})` : ''
    const what = img.unit === 'e-' ? 'calibrated science' : h.frame.replace('-', ' ')
    return `${what}${h.exposure ? ` ${h.exposure} s` : ''}${h.focuser !== undefined && h.frame === 'science' ? ` @ ${h.focuser.toFixed(3)} mm` : ''}${scope}`
  }
  if (p.kind === KIND.SOURCE_CATALOG) return `${(p.data as SourceCatalog).x.length} sources`
  if (p.kind === KIND.CALIBRATED_CATALOG) {
    const c = p.data as CalibratedCatalog
    return c.header?.target ? `${c.header.target}, ${dateOf(c.epochJD)}`
      : `calibrated catalog, ${c.match.filter(Boolean).length} known stars`
  }
  if (p.kind === KIND.ASTROMETRIC_CATALOG) {
    const c = p.data as AstrometricCatalog
    return `astrometry ${dateOf(c.epochJD)}, ${c.known.filter(Boolean).join(', ') || `${c.x.length} stars`}`
  }
  if (p.kind === KIND.PARALLAX_SOLUTION) {
    const s = (p.data as ParallaxSolution).stars[0]
    return s ? `parallax of ${s.id}: ${s.parallax.toFixed(0)} ± ${s.parallaxErr.toFixed(0)} mas` : 'parallax solution'
  }
  if (p.kind === KIND.FOCUS_CURVE) {
    const c = p.data as FocusCurve
    return Number.isFinite(c.best) ? `focus curve: best ${c.best.toFixed(3)} ± ${c.bestErr.toFixed(3)} mm` : 'focus curve: no minimum'
  }
  if (p.kind === KIND.LIGHT_CURVES) {
    const c = p.data as LightCurves
    return `light curves: ${c.variables.length} variable star${c.variables.length === 1 ? '' : 's'} (${telescopeName(c.structureId)})`
  }
  if (p.kind === KIND.VARIABLE_CATALOG) {
    const c = p.data as VariableCatalog
    return `${c.stars.length} period${c.stars.length === 1 ? '' : 's'}: ${c.stars.slice(0, 3).map(s => s.name).join(', ')}${c.stars.length > 3 ? '…' : ''}`
  }
  if (p.kind === KIND.PERIOD_LUMINOSITY) {
    const r = p.data as PeriodLuminosity
    return `period–luminosity: M_V = ${r.slope.toFixed(2)} (log P − 1) ${r.zero < 0 ? '−' : '+'} ${Math.abs(r.zero).toFixed(2)}`
  }
  if (p.kind === KIND.GALAXY_DISTANCE) {
    const d = p.data as GalaxyDistance
    return `distance of ${d.field}: ${Math.round(d.parsecs / 1000)} ± ${Math.round(d.parsecs / 1000 * d.modulusErr * 0.2 * Math.LN10)} kpc`
  }
  if (p.kind === KIND.MOSAIC_CALIBRATION) return `mosaic master frames, ${(p.data as MosaicCalibration).header.filter}`
  if (p.kind === KIND.MOSAIC_EXPOSURE) {
    const h = (p.data as MosaicExposure).header
    return `${fieldName(h)}, ${h.filter} ${h.exposure} s`
  }
  if (p.kind === KIND.COLOUR_IMAGE) return `${(p.data as ColourImage).field} in colour (${(p.data as ColourImage).filters.join(' ')})`
  if (p.kind === KIND.COLOUR_CATALOG) {
    const c = p.data as ColourCatalog
    return `colours of ${c.field}: ${c.ra.length} sources in ${c.filters.join(' ')}`
  }
  if (p.kind === KIND.PHOTOMETRIC_REDSHIFTS) return `redshifts of ${(p.data as PhotometricRedshifts).index.length} galaxies, ${(p.data as PhotometricRedshifts).field}`
  if (p.kind === KIND.PSF_MODEL) {
    const m = p.data as PsfModel
    return `star images of ${fieldName(m.header)}, order ${m.order}, ${m.exposures.length} exposure${m.exposures.length === 1 ? '' : 's'}`
  }
  if (p.kind === KIND.SHAPE_CATALOG) return `shapes of ${(p.data as ShapeCatalog).ra.length} galaxies, ${(p.data as ShapeCatalog).field}`
  if (p.kind === KIND.SHEAR_TEST) {
    const t = p.data as ShearTest
    return `test of shapes, ${t.field}: ${t.m < 0 ? '−' : '+'}${Math.abs(100 * t.m).toFixed(1)} ± ${(100 * t.mErr).toFixed(1)} %`
  }
  if (p.kind === KIND.MASS_MAP) return `dark matter of ${(p.data as MassMap).cluster}: ${(p.data as MassMap).m200.toFixed(0)} × 10¹⁴ Suns`
  if (p.kind === KIND.GALAXY_SLICES) {
    const s = p.data as GalaxySlices
    return `${s.slices.length} slices by distance, ${s.field}, ${Object.values(s.exposures)[0]} s`
  }
  if (p.kind === KIND.SURVEY) {
    const v = p.data as SurveyData
    return `survey, ${surveyArea(v.fields.length).toFixed(0)} square degrees, ${v.filters.join(' ')} ${v.exposure} s`
  }
  if (p.kind === KIND.SHEAR_FIELDS) return `matter over ${(p.data as ShearFields).area.toFixed(0)} square degrees`
  if (p.kind === KIND.SHEAR_CORRELATIONS) return `shear correlations of ${(p.data as ShearCorrelations).recipe.slices.length} slices`
  if (p.kind === KIND.COSMOLOGY_FIT) return `sealed fit, ${(p.data as CosmologyFit).model === 'w' ? 'dark energy free' : 'dark energy constant'}`
  if (p.kind === KIND.COSMOLOGY) return `the universe: ${(p.data as CosmologyResult).values.map(v => `${v.name} = ${v.value.toFixed(2)} ± ${v.error.toFixed(2)}`).join(', ')}`
  return p.kind
}

const dateOf = (jd: number) => new Date((jd - 2440587.5) * 86400e3).toISOString().slice(0, 10)

/** Your telescopes by the size of their mirrors: '4 m', '0.9 m'. */
export function telescopeName(structureId: string): string {
  const inst = instruments.get(game.runner?.world.structures[structureId]?.instrumentId ?? '')
  return inst ? `${+inst.aperture.toFixed(1)} m` : 'telescope'
}
const telescopeCount = () => Object.values(game.runner?.world.structures ?? {}).filter(s => s.owner === game.localId).length

/** A catalog the reduction made by itself from a programme's frame: its images were not kept. */
export const isAutomatic = (p: DataProduct) =>
  p.kind === KIND.CALIBRATED_CATALOG && !!(p.data as CalibratedCatalog).header?.target && !game.products.get((p.data as CalibratedCatalog).sources)

export const shortId = (id: string) => id.slice(0, 6)
