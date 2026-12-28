import { DEG } from '../../sim/astro/constants'
import type { Stage } from '../../sim/pipeline/stage'
import { findNew, layOver, type Sheet } from '../../sim/pipeline/subtract'
import type { DataProduct } from '../../sim/products'
import { KIND, type MosaicExposure, type NewLights } from '../products'
import { arcsecBetween, chipAt, hostOf, placesOn, sheetOf, starScale, tie } from '../supernovae'

const exposure = (p: DataProduct) => p.data as MosaicExposure
const of = (p: DataProduct) => { const h = exposure(p).header; return `${h.structureId}|${h.target ?? ''}|${h.filter}` }
/** Pixels on a side of the cut-outs. */
const SIZE = 32

/**
 * Subtract a picture of a field from a later one: everything that shines
 * steadily goes, and what is left is new. So supernovae are found, since
 * Nørgaard-Nielsen et al. (1989, Nature 339, 523) first found one at a
 * redshift of 0.31 after two years of looking, and in dozens since the two
 * teams that found the expansion to accelerate put mosaic cameras to it,
 * weeks apart, so that what is new is still young (Perlmutter et al. 1999,
 * ApJ 517, 565).
 *
 * It takes the pixels themselves: both exposures' frames are made again, the
 * earlier one laid over the later by their plate solutions, and both
 * compared at the same blur (sim/pipeline/subtract.ts).
 */
export const stage: Stage = {
  id: 'new-lights',
  version: '1',
  name: 'Find what is new',
  description:
    'Subtract an earlier picture of a field from a later one. Stars and galaxies vanish, for they have not changed. '
    + 'What is left was not there before. Look at each: a supernova is round, and sits in or near a galaxy.',
  requires: ['photometric-redshifts'],
  rereads: true,
  inputs: [{ name: 'exposures', label: 'Two exposures of the field in one filter', kind: KIND.MOSAIC_EXPOSURE, min: 2, max: 2, accepts: p => !!p.qa?.passed && !!exposure(p).header.target, group: of }],
  params: {
    threshold: { type: 'number', label: 'How sure', default: 6, min: 4, max: 20, step: 0.5, unit: 'σ', help: 'In ten million pixels, chance alone makes a few 5σ peaks. Lower finds fainter ones, and more that are nothing.' },
    leftover: { type: 'number', label: 'What stars leave behind', default: 1, min: 0, max: 10, step: 0.5, unit: '%', help: 'No star subtracts perfectly. New light on top of something bright must exceed this share of it, many times over.' },
  },
  outputKinds: [KIND.NEW_LIGHTS],
  run(inputs, params, ctx) {
    const [first, last] = (inputs.exposures as DataProduct<MosaicExposure>[]).sort((a, b) => a.data.header.startJD - b.data.header.startJD)
    const a = last.data, b = first.data, apart = a.header.startJD - b.header.startJD
    if (apart < 1) throw new Error('these were taken on the same day: nothing can have changed')
    const old = new Map<number, Sheet>(), oldSheet = (k: number) => { let s = old.get(k); if (!s) old.set(k, s = sheetOf(first, k, ctx)); return s }
    const middle = a.header.pointing, redshifts = ctx.sky.redshifts?.({ ra: middle.ra * DEG, dec: middle.dec * DEG, radius: 0.5 * DEG }) ?? []
    const found: Omit<NewLights['lights'][number], 'name'>[] = [], noises: number[] = []
    let covered = 0
    for (let c = 0; c < a.chips.length; c++) {
      const now = sheetOf(last, c, ctx)
      // The mount never points twice the same: up to four chips of the earlier picture lie under one of the later.
      const under = new Set<number>()
      for (const x of [0, 0.25, 0.5, 0.75, 1]) for (const y of [0, 0.25, 0.5, 0.75, 1]) { const k = chipAt(b, ...now.toSky(x * (now.w - 1), y * (now.h - 1))); if (k >= 0) under.add(k) }
      if (!under.size) continue
      let before: Float32Array | undefined
      for (const k of under) {
        // Tied by all they share: the slightest shift leaves a hill and a hole at every galaxy.
        const { place } = tie(placesOn(a, c), placesOn(b, k))
        before = layOver(oldSheet(k), { ...now, toSky: (x, y) => place(...now.toSky(x, y)) }, before)
      }
      const sigma = oldSheet([...under][0]).sigma, scale = starScale(a, c, now)
      const { lights, difference, noise } = findNew(now, before!, sigma, params.threshold as number, (params.leftover as number) / 100)
      noises.push(noise * scale)
      for (const v of before!) if (!Number.isNaN(v)) covered++
      for (const l of lights) {
        const [ra, dec] = now.toSky(l.x, l.y), x0 = Math.round(l.x) - SIZE / 2, y0 = Math.round(l.y) - SIZE / 2
        // Known stars: some vary, and the brightest never go quite away.
        if (ctx.sky.reference({ ra: ra * DEG, dec: dec * DEG, radius: 2 / 3600 * DEG, magLimit: 99 }).length) continue
        const cut = (img: Float32Array) => Float32Array.from({ length: SIZE * SIZE }, (_, i) => {
          const x = x0 + (i % SIZE), y = y0 + Math.floor(i / SIZE), v = x < 0 || y < 0 || x >= now.w || y >= now.h ? 0 : img[y * now.w + x]
          return Number.isNaN(v) ? 0 : v
        })
        found.push({ ra, dec, flux: l.flux * scale, err: l.err * scale, host: hostOf(ra, dec, [b, a], redshifts), cutouts: [cut(before!), cut(now.pixels), cut(difference)] })
      }
    }
    if (!covered) throw new Error('these two pictures do not overlap')
    // Chips do not overlap, but the edge of one may repeat what the next has.
    const own = found.filter((l, i) => !found.slice(0, i).some(m => arcsecBetween(l.ra, l.dec, m.ra, m.dec) < 1)).sort((p, q) => q.flux - p.flux).slice(0, 26)
    const limit = 5 * noises.reduce((s, v) => s + v, 0) / noises.length
    const data: NewLights = {
      field: a.header.target!, filter: a.header.filter, structureId: a.header.structureId, before: b.header.startJD, after: a.header.startJD,
      limit, size: SIZE, pixelScale: a.pixelScale, lights: own.map((l, k) => ({ name: String.fromCharCode(97 + k), ...l })),
    }
    const known = own.filter(l => l.host?.redshift !== undefined).length
    return {
      outputs: [{ kind: KIND.NEW_LIGHTS, data }],
      passed: own.length > 0,
      diagnostics: [
        { type: 'value', label: 'New lights', value: own.length, pass: own.length > 0, help: 'None is no failure of yours: some fields have none for weeks. Come back later, or try another field.' },
        { type: 'value', label: 'In a galaxy whose redshift is known', value: known },
        { type: 'value', label: 'Days between the two pictures', value: +apart.toFixed(1), help: 'Two or three weeks: what is new then is still young, and can be followed over its peak. After months, half of what you find is past it.' },
        { type: 'value', label: 'Faintest that would show (5σ)', value: +(31.4 - 2.5 * Math.log10(limit)).toFixed(2), unit: 'mag' },
        { type: 'value', label: 'Sky compared', value: +((covered * a.pixelScale ** 2) / 3600).toFixed(0), unit: '′²' },
      ],
    }
  },
}
