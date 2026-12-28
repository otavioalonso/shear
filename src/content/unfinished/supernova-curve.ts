import { DEG } from '../../sim/astro/constants'
import type { Stage } from '../../sim/pipeline/stage'
import { median } from '../../sim/pipeline/imageops'
import { lightAt, lightNoise, ownNoise, type Sheet } from '../../sim/pipeline/subtract'
import type { DataProduct, Diagnostic } from '../../sim/products'
import { AB_NJY, KIND, type FollowUpFrame, type MosaicExposure, type SupernovaCurve } from '../products'
import { arcsecBetween, chipAt, fieldOf, hostOf, placesOn, sheetOf, starScale, tie, wcsFrame } from '../supernovae'

const frame = (p: DataProduct) => p.data as FollowUpFrame, exposure = (p: DataProduct) => p.data as MosaicExposure
const FILTERS = ['g', 'r', 'i', 'z']
/** How well a frame's star images are known to be as wide as they are measured, some 0.4%, makes this much of a star's light through the common blur, relative (2σ dσ / T²). */
const WIDTH = 0.003
/** Pixels from a chip's edge that a target needs. */
const MARGIN = 10

/**
 * The light curves of lights that were followed up. Each lies on top of its
 * galaxy, whose light has to go: it is measured in the same way, at the same
 * place, on a picture taken before, and subtracted (difference photometry;
 * sim/pipeline/subtract.ts for how).
 *
 * How much light a frame gathers changes from night to night a little. All
 * that did not change in its window, some dozens of stars and galaxies, is
 * compared with the earlier picture, and the frame scaled to agree.
 *
 * All frames in a filter share the noise of that one earlier picture (its sky and
 * its galaxy's photons): the
 * fit is told so (`quality.reference`).
 */
export const stage: Stage = {
  id: 'supernova-curve',
  version: '1',
  name: 'Light of a supernova',
  description:
    'Measure the new lights on every follow-up frame, take away the galaxies they sit in as an earlier picture shows them, and see how they rose and faded.',
  requires: ['photometric-redshifts'],
  rereads: true,
  inputs: [
    { name: 'frames', label: 'Follow-up frames of one field', kind: KIND.FOLLOW_UP_FRAME, min: 8, max: 2400, group: p => `${frame(p).header.structureId}|${fieldOf(frame(p).header.target ?? '')}` },
    { name: 'before', label: 'Exposures from before, in the same filters', kind: KIND.MOSAIC_EXPOSURE, min: 1, max: 12, accepts: p => !!p.qa?.passed, group: p => `${exposure(p).header.structureId}|${exposure(p).header.target ?? ''}` },
  ],
  params: {},
  outputKinds: [KIND.SUPERNOVA_CURVE],
  run(inputs, _params, ctx) {
    const frames = inputs.frames as DataProduct<FollowUpFrame>[], before = (inputs.before as DataProduct<MosaicExposure>[]).sort((a, b) => a.data.header.startJD - b.data.header.startJD)
    const sheets = new Map<string, { sheet: Sheet, scale: number }>()
    const names = [...new Set(frames.map(f => f.data.header.target ?? ''))].sort()
    const outputs: { kind: string, data: SupernovaCurve }[] = [], diagnostics: Diagnostic[] = [], left: string[] = []
    let shortest = Infinity
    for (const name of names) {
      const mine = frames.map(f => f.data).filter(f => (f.header.target ?? '') === name), { ra, dec } = mine[0].header.pointing
      const jd: number[] = [], filter: string[] = [], flux: number[] = [], err: number[] = [], quality: SupernovaCurve['quality'] = {}
      for (const b of FILTERS) {
        const nights = mine.filter(f => f.header.filter === b), first = Math.min(...nights.map(f => f.header.startJD))
        // The earliest picture that has it: the likeliest to be from before the star exploded.
        const old = before.find(p => p.data.header.filter === b && p.data.header.startJD < first && chipAt(p.data, ra, dec, MARGIN) >= 0)
        if (!nights.length || !old) { if (nights.length && !left.includes(b)) left.push(b); continue }
        shortest = Math.min(shortest, first - old.data.header.startJD)
        const chip = chipAt(old.data, ra, dec, MARGIN), key = `${old.id}|${chip}`
        let ref = sheets.get(key)
        if (!ref) { const sheet = sheetOf(old, chip, ctx); sheets.set(key, ref = { sheet, scale: starScale(old.data, chip, sheet) }) }
        const { sheet, scale } = ref, light = (q: number, d: number) => { const [x, y] = sheet.toPixel(q, d); return lightAt(sheet.pixels, sheet.w, sheet.h, x, y, sheet.sigma) }
        const known = placesOn(old.data, chip)
        const galaxy = light(ra, dec)
        if (galaxy === null) continue
        const refNoise = (old.data.chips[chip].noise / old.data.chips[chip].background) * sheet.sky * lightNoise(sheet.sigma)
        const reference = Math.hypot(refNoise, Math.sqrt(Math.max(0, galaxy) * (10 ** (-0.4 * (old.data.chips[chip].zeroPoint - AB_NJY)) / old.data.header.exposure) * ownNoise(sheet.sigma)))
        const floors: number[] = [], noises: number[] = []
        for (const f of nights) {
          // The same stars and galaxies then and now: first where they are, then how bright.
          const { place } = tie(f.stars, known), back = tie(known, f.stars).place
          const ratios: { r: number, e: number }[] = []
          for (let k = 0; k < f.stars.light.length; k++) {
            if (arcsecBetween(ra, dec, f.stars.ra[k], f.stars.dec[k]) < 3) continue
            const was = light(...place(f.stars.ra[k], f.stars.dec[k])), is = f.stars.light[k]
            if (was === null || was < 10 * refNoise) continue
            const e = Math.hypot(refNoise / was, (f.noise * lightNoise(f.sigma)) / is, Math.sqrt(2 * f.perElectron * ownNoise(f.sigma) / is))
            ratios.push({ r: was / is, e: Math.hypot(e, 0.005) })
          }
          if (ratios.length < 5) continue
          const middle = median(ratios.map(q => q.r)), kept = ratios.filter(q => Math.abs(q.r / middle - 1) < 4 * q.e)
          let sw = 0, s = 0
          for (const q of kept) { sw += 1 / q.e ** 2; s += q.r / q.e ** 2 }
          const ratio = s / sw, floor = Math.hypot(1 / Math.sqrt(sw), WIDTH)
          const [x, y] = wcsFrame(f.wcs).toPixel(...back(ra, dec)), is = lightAt(f.pixels, f.size, f.size, x, y, f.sigma)
          if (is === null) continue
          const own = f.noise * lightNoise(f.sigma) * ratio, more = is * ratio - galaxy
          jd.push(f.header.startJD + f.header.exposure / 2 / 86400); filter.push(b)
          flux.push(more * scale)
          err.push(scale * Math.sqrt(own ** 2 + Math.max(0, is) * ratio * f.perElectron * ownNoise(f.sigma) + (floor * is * ratio) ** 2))
          floors.push(floor); noises.push(own * scale)
        }
        if (floors.length) quality[b] = { exposure: nights[0].header.exposure, noise: median(noises), floor: median(floors), reference: reference * scale }
      }
      if (!jd.length) continue
      const order = jd.map((_, i) => i).sort((a, b) => jd[a] - jd[b])
      const redshifts = ctx.sky.redshifts?.({ ra: ra * DEG, dec: dec * DEG, radius: 0.01 * DEG }) ?? [], host = hostOf(ra, dec, before.map(p => p.data), redshifts)
      const curve: SupernovaCurve = {
        name, field: fieldOf(name), ra, dec, jd: Float64Array.from(order, i => jd[i]), filter: order.map(i => filter[i]), flux: Float32Array.from(order, i => flux[i]), err: Float32Array.from(order, i => err[i]),
        quality, ...(host?.redshift === undefined ? {} : { redshift: host.redshift }),
      }
      outputs.push({ kind: KIND.SUPERNOVA_CURVE, data: curve })
      const day0 = jd[order[0]]
      for (const b of Object.keys(quality)) {
        const on = order.filter(i => filter[i] === b)
        diagnostics.push({ type: 'curve', label: `${name} in ${b}`, x: on.map(i => +(jd[i] - day0).toFixed(2)), y: on.map(i => +(flux[i] / 1000).toFixed(3)), xLabel: 'days since the first frame', yLabel: 'µJy', pointsOnly: true })
      }
    }
    const curves = outputs.map(o => o.data), signal = (c: SupernovaCurve) => Math.max(...c.flux.map((f, i) => f / c.err[i]))
    const passed = curves.some(c => signal(c) > 5)
    return {
      outputs, passed,
      diagnostics: [
        { type: 'value', label: 'Light curves', value: curves.length },
        { type: 'value', label: 'Clearest measurement', value: curves.length ? +Math.max(...curves.map(signal)).toFixed(0) : '—', unit: 'σ', pass: passed },
        ...(left.length ? [{ type: 'value' as const, label: 'No earlier picture in', value: left.join(', '), help: 'Without one the galaxy cannot be taken away. A filter left out makes the colour, and so the distance, less sure.' }] : []),
        { type: 'value', label: 'Earlier picture taken before the first frame by', value: Number.isFinite(shortest) ? Math.round(shortest) : '—', unit: 'days', help: 'If the star was already bright then, it is subtracted from itself. Three weeks is enough for a type Ia caught young.' },
        ...diagnostics.slice(0, 24),
      ],
    }
  },
}
