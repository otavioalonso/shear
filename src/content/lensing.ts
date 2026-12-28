import { Vector3 } from 'three'
import { ARCSEC, DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { MODES, STAMP, type Spectrum } from '../sim/pipeline/shapes'
import { fromStandard, tangentPlane, toStandard } from '../sim/sky/projection'
import type { MosaicChip, MosaicExposure, PsfModel, Wcs } from './products'

/** What the lensing stages share: cut-outs, the star image at a place, plate solutions, matching. */

/** Exposures with cut-outs to measure shapes on. */
export const hasStamps = (p: { data: unknown, qa?: { passed: boolean } }) => !!p.qa?.passed && !!(p.data as MosaicExposure).stamps

/** Cut-out number k, electrons, and the chip pixel of its corner. */
export function stampOf(e: MosaicExposure, k: number, out: Float64Array): [number, number] {
  const { source, step, pixels } = e.stamps!, n = STAMP * STAMP
  for (let i = 0; i < n; i++) out[i] = pixels[k * n + i] * step[k]
  return [Math.round(e.sources.x[source[k]]) - STAMP / 2, Math.round(e.sources.y[source[k]]) - STAMP / 2]
}

/** Place on the detector plane, pixels from the optical axis. */
export const onDetector = (c: MosaicChip, x: number, y: number): [number, number] =>
  [x - (c.width - 1) / 2 + c.at.x, y - (c.height - 1) / 2 + c.at.y]

/** 1, u, v, u², uv, v²… up to `order`. */
export function terms(order: number, u: number, v: number): number[] {
  const out: number[] = []
  for (let n = 0; n <= order; n++) for (let k = 0; k <= n; k++) out.push(u ** (n - k) * v ** k)
  return out
}

/** The star image at (x, y), pixels from the optical axis. */
export function starAt(model: PsfModel, e: PsfModel['exposures'][number], x: number, y: number): Spectrum {
  const out: Spectrum = { re: new Float64Array(MODES), im: new Float64Array(MODES) }
  terms(model.order, x / model.reach, y / model.reach).forEach((t, k) => {
    const re = e.re[k], im = e.im[k]
    for (let q = 0; q < MODES; q++) { out.re[q] += t * re[q]; out.im[q] += t * im[q] }
  })
  return out
}

const v = new Vector3()
/** A chip's pixel ↔ sky (deg), by its plate solution. */
export function solution({ crval, crpix, a }: Wcs) {
  const tp = tangentPlane(...crval), det = a[0] * a[4] - a[1] * a[3]
  return {
    toPixel(ra: number, dec: number): [number, number] | null {
      const st = toStandard(tp, radecToVector(ra * DEG, dec * DEG, v))
      if (!st) return null
      const u = st[0] - a[2], w = st[1] - a[5]
      return [(a[4] * u - a[1] * w) / det + crpix[0], (a[0] * w - a[3] * u) / det + crpix[1]]
    },
    toSky(x: number, y: number): Vector3 {
      const dx = x - crpix[0], dy = y - crpix[1]
      return fromStandard(tp, a[0] * dx + a[1] * dy + a[2], a[3] * dx + a[4] * dy + a[5], new Vector3())
    },
    /** How far north and east a pixel step goes, arcsec: what shapes.ts asks for. */
    steps: [a[3], a[4], a[0], a[1]].map(q => q / ARCSEC) as [number, number, number, number],
  }
}

/** Places by cell, to find those within `radius` of a point (units of x and y): calls `each` with their numbers and distances. */
export function neighbours(x: ArrayLike<number>, y: ArrayLike<number>, radius: number) {
  const cells = new Map<number, number[]>()
  const key = (i: number, j: number) => i * 100003 + j
  for (let k = 0; k < x.length; k++) {
    const q = key(Math.floor(x[k] / radius), Math.floor(y[k] / radius)), cell = cells.get(q)
    if (cell) cell.push(k)
    else cells.set(q, [k])
  }
  return (u: number, w: number, each: (k: number, distance: number) => void) => {
    const i = Math.floor(u / radius), j = Math.floor(w / radius)
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const k of cells.get(key(a, b)) ?? []) {
      const d = Math.hypot(x[k] - u, y[k] - w)
      if (d < radius) each(k, d)
    }
  }
}

/** Sky places (deg) in arcsec east and north of (ra0, dec0), on the tangent plane there. */
export function around(ra0: number, dec0: number, ra: ArrayLike<number>, dec: ArrayLike<number>): { x: Float64Array, y: Float64Array } {
  const tp = tangentPlane(ra0, dec0), x = new Float64Array(ra.length), y = new Float64Array(ra.length)
  for (let k = 0; k < ra.length; k++) {
    const st = toStandard(tp, radecToVector(ra[k] * DEG, dec[k] * DEG, v))
    x[k] = st ? st[0] / ARCSEC : NaN; y[k] = st ? st[1] / ARCSEC : NaN
  }
  return { x, y }
}
