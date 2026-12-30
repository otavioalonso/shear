import { DEG } from '../sim/astro/constants'
import { vectorToRadec } from '../sim/astro/frames'
import { MASK, type Image } from '../sim/pipeline/image'
import { backgroundMap, median } from '../sim/pipeline/imageops'
import { invert } from '../sim/pipeline/leastsq'
import type { StageContext } from '../sim/pipeline/stage'
import { lightAt, type Sheet } from '../sim/pipeline/subtract'
import type { DataProduct } from '../sim/products'
import type { SurveyRedshift } from '../sim/sky/fields'
import { neighbours, solution } from './lensing'
import { AB_NJY, type MosaicExposure, type Wcs } from './products'

/** Plate solutions in degrees both ways. */
export function wcsFrame(wcs: Wcs) {
  const s = solution(wcs)
  return {
    toPixel: (ra: number, dec: number): [number, number] => s.toPixel(ra, dec) ?? [NaN, NaN],
    toSky: (x: number, y: number): [number, number] => { const { ra, dec } = vectorToRadec(s.toSky(x, y)); return [ra / DEG, dec / DEG] },
  }
}

/** Pixels on which the sky is taken to be even: small enough to follow it, large enough to leave galaxies alone. */
const SKY_MESH = 128

/** A chip of an exposure as a sheet to lay over others, its pixels made again. */
export function sheetOf(p: DataProduct<MosaicExposure>, chip: number, ctx: Pick<StageContext, 'reread'>): Sheet {
  if (!ctx.reread) throw new Error('the frames themselves are out of reach here')
  const c = p.data.chips[chip], img: Image = ctx.reread(p, chip), perElectron = 10 ** (-0.4 * (c.zeroPoint - AB_NJY)) / p.data.header.exposure
  const sky = backgroundMap(img.pixels, c.width, c.height, SKY_MESH, img.mask)
  return {
    w: c.width, h: c.height, pixels: img.pixels.map((v, i) => (v - sky[i]) * perElectron), mask: img.mask,
    sigma: c.fwhm / 2.3548 / p.data.pixelScale, sky: c.background * perElectron, ...wcsFrame(c.wcs),
  }
}

/** The chip of an exposure that holds a place on the sky at least `margin` pixels from its edge, or −1. */
export const chipAt = (e: MosaicExposure, ra: number, dec: number, margin = 0) => e.chips.findIndex(c => {
  const [x, y] = wcsFrame(c.wcs).toPixel(ra, dec)
  return x >= margin && y >= margin && x < c.width - margin && y < c.height - margin
})

/** deg → arcsec between two places close together. */
export const arcsecBetween = (ra1: number, dec1: number, ra2: number, dec2: number) =>
  3600 * Math.hypot((ra1 - ra2) * Math.cos(dec1 * DEG), dec1 - dec2)

/** By what lightAt's numbers have to be multiplied to be a star's light, from the stars of a chip that are bright and alone: their outskirts are not a Gaussian's. */
export function starScale(e: MosaicExposure, chip: number, sheet: Sheet): number {
  const { sources: s } = e, ratios: number[] = []
  for (let i = 0; i < s.x.length; i++) {
    if (s.chip[i] !== chip || s.flags[i] || Math.abs(s.spread[i]) > 0.003 || s.flux[i] < 100 * s.fluxErr[i]) continue
    const f = lightAt(sheet.pixels, sheet.w, sheet.h, s.x[i], s.y[i], sheet.sigma)
    if (f) ratios.push(s.flux[i] / f)
  }
  ratios.sort((a, b) => a - b)
  return ratios.length >= 3 ? ratios[ratios.length >> 1] : 1
}

/** arcsec: a galaxy this near may be the one a new light belongs to; its size decides between several. */
const HOST_REACH = 5

/**
 * The galaxy a light belongs to: of those in the catalogue, the nearest one,
 * leaving stars out. And that galaxy's redshift, if Earth's surveys of the
 * deep fields measured it (within 1″).
 */
export function hostOf(ra: number, dec: number, exposures: MosaicExposure[], redshifts: SurveyRedshift[]) {
  let best: { ra: number, dec: number, mag: number, arcsec: number, redshift?: number } | undefined
  for (const { sources: s } of exposures) for (let i = 0; i < s.ra.length; i++) {
    if (Math.abs(s.dec[i] - dec) * 3600 > HOST_REACH || s.spread[i] < 0.003 + 2 * s.spreadErr[i] || s.flux[i] < 5 * s.fluxErr[i]) continue
    const d = arcsecBetween(ra, dec, s.ra[i], s.dec[i])
    if (d < HOST_REACH && (!best || d < best.arcsec)) best = { ra: s.ra[i], dec: s.dec[i], mag: AB_NJY - 2.5 * Math.log10(s.flux[i]), arcsec: d }
  }
  // A light in the middle of a faint galaxy drowns it in the later picture; the redshift surveys saw it without.
  const at = best ?? { ra, dec }
  const on = redshifts.map(z => ({ z, d: arcsecBetween(at.ra, at.dec, z.ra / DEG, z.dec / DEG) })).filter(q => q.d < 1).sort((a, b) => a.d - b.d)[0]?.z
  if (on) best = { ra: on.ra / DEG, dec: on.dec / DEG, mag: best?.mag ?? on.imag, arcsec: arcsecBetween(ra, dec, on.ra / DEG, on.dec / DEG), redshift: on.redshift }
  return best
}

/** The field that the target of a follow-up frame is in: its name without the light's letter. */
export const fieldOf = (target: string) => target.replace(/ [a-z]{1,2}$/, '')

export interface Places { ra: ArrayLike<number>, dec: ArrayLike<number> }

/** arcsec within which two pictures' sources are the same one. */
const SAME = 0.6
/**
 * Where a place of one picture is in another: their plate solutions rest on a
 * few known stars each and disagree by some hundredths of an arcsecond,
 * which on the slope of a galaxy is mistaken for light come or gone. All the
 * sources that both hold tie them far closer: a shift, turn and stretch by
 * least squares, those off by more than 3σ left out. With fewer than eight
 * in common the solutions stand as they are. `rms`: of one source, arcsec.
 */
export function tie(from: Places, to: Places): { place: (ra: number, dec: number) => [number, number], count: number, rms: number } {
  const n = from.ra.length, asIs = { place: (ra: number, dec: number): [number, number] => [ra, dec], count: 0, rms: NaN }
  if (!n) return asIs
  const ra0 = from.ra[n >> 1], dec0 = from.dec[n >> 1], cos = Math.cos(dec0 * DEG)
  const X = (ra: number) => (ra - ra0) * cos * 3600, Y = (dec: number) => (dec - dec0) * 3600
  const near = neighbours(Array.from(to.ra, X), Array.from(to.dec, Y), SAME)
  let pairs: { x: number, y: number, dx: number, dy: number }[] = []
  for (let i = 0; i < n; i++) {
    const x = X(from.ra[i]), y = Y(from.dec[i])
    let k = -1, least = SAME
    near(x, y, (j, d) => { if (d < least) { least = d; k = j } })
    if (k >= 0) pairs.push({ x, y, dx: X(to.ra[k]) - x, dy: Y(to.dec[k]) - y })
  }
  if (pairs.length < 8) return asIs
  // Arcminutes in the fit, to keep its numbers near one.
  let a = [0, 0, 0], b = [0, 0, 0], rms = 0
  const at = (c: number[], x: number, y: number) => c[0] + (c[1] * x) / 60 + (c[2] * y) / 60
  for (let round = 0; round < 4; round++) {
    const A = Array.from({ length: 3 }, () => [0, 0, 0]), u = [0, 0, 0], v = [0, 0, 0]
    for (const p of pairs) { const t = [1, p.x / 60, p.y / 60]; for (let i = 0; i < 3; i++) { u[i] += t[i] * p.dx; v[i] += t[i] * p.dy; for (let j = 0; j < 3; j++) A[i][j] += t[i] * t[j] } }
    const inv = invert(A)
    if (!inv) return asIs
    a = inv.map(r => r[0] * u[0] + r[1] * u[1] + r[2] * u[2]); b = inv.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2])
    const off = pairs.map(p => Math.hypot(p.dx - at(a, p.x, p.y), p.dy - at(b, p.x, p.y)))
    // The median distance of a round scatter is 1.177 σ of either axis.
    rms = median(off) / 1.177
    const kept = pairs.filter((_, i) => off[i] < 3 * rms + 1e-9)
    if (kept.length < 8 || kept.length === pairs.length) break
    pairs = kept
  }
  return {
    place: (ra, dec) => { const x = X(ra), y = Y(dec); return [ra + at(a, x, y) / 3600 / cos, dec + at(b, x, y) / 3600] },
    count: pairs.length, rms,
  }
}
/** The clean sources of one chip. */
export function placesOn(e: MosaicExposure, chip?: number): Places {
  const { sources: s } = e, on: number[] = []
  for (let i = 0; i < s.ra.length; i++) if ((chip === undefined || s.chip[i] === chip) && !(s.flags[i] & (MASK.SATURATED | MASK.EDGE)) && s.flux[i] > 10 * s.fluxErr[i]) on.push(i)
  return { ra: on.map(i => s.ra[i]), dec: on.map(i => s.dec[i]) }
}
