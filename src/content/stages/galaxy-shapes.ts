import { MASK } from '../../sim/pipeline/image'
import { NOISE_SIZE, STAMP, STEP, meanShear, measure, responseOf, viewOf, weightOf, weightsFor, type Shape, type View } from '../../sim/pipeline/shapes'
import type { Stage } from '../../sim/pipeline/stage'
import { gaussian } from '../../sim/random'
import { around, hasStamps, neighbours, onDetector, solution, stampOf, starAt } from '../lensing'
import { AB_NJY, KIND, fieldName, fieldOf, type MosaicExposure, type PsfModel, type ShapeCatalog } from '../products'

/** Arcsec: cut-outs of one source in several exposures lie within this. */
const MATCH = 0.8

/**
 * Shapes of the faint galaxies by metacalibration (sim/pipeline/shapes.ts):
 * the star image undone, a round weight, and every galaxy sheared by 0.01
 * four ways to see how its measured shape answers.
 *
 * A galaxy in several exposures is measured once, on all of them together:
 * the sums over their pixels are added, weighted by the inverse of their
 * noise, about one place on the sky that the plate solutions give each.
 *
 * Left out: galaxies that touch. A neighbour within the chosen distance
 * would be measured with them, so both are dropped (surveys subtract models
 * of the neighbours instead, and lose fewer). With a known shear in the whole
 * simulated sky this gives it back 3 ± 2 % too large at the default 3″, and 7 to
 * 9 % at 2″ or less: small next to the 20 % error of a cluster's mass.
 */
export const stage: Stage = {
  id: 'galaxy-shapes',
  version: '2',
  name: 'Galaxy shapes',
  description:
    'Undo the telescope\'s blur on every faint galaxy, measure how stretched it looks, then shear its picture a little '
    + 'and measure again: that tells how strongly a measured shape answers to a true one (metacalibration).',
  requires: ['photometric-redshifts'],
  inputs: [
    { name: 'exposures', label: 'Exposures of one field in r or i', kind: KIND.MOSAIC_EXPOSURE, min: 1, max: 8, accepts: hasStamps, group: fieldOf },
    { name: 'stars', label: 'Star images of all of them', kind: KIND.PSF_MODEL, accepts: p => !!p.qa?.passed, group: fieldOf },
  ],
  params: {
    weight: { type: 'number', label: 'Size of the window (σ)', default: 0.85, min: 0.5, max: 1.5, step: 0.05, unit: '″',
      help: 'Galaxies are looked at through a round window. Too small, and undoing the blur turns noise into shapes; too large, and the sky\'s noise comes in.' },
    snr: { type: 'number', label: 'Faintest galaxy', default: 15, min: 5, max: 100, step: 1, unit: '× its noise',
      help: 'Fainter galaxies are many, and mostly far behind, but noise bends their measured shapes. The image test will tell whether you went too far.' },
    size: { type: 'number', label: 'Smallest galaxy', default: 0.2, min: 0.05, max: 1, step: 0.05, unit: '0 is a star',
      help: 'What is hardly larger than a star shows no shape, and may be one.' },
    apart: { type: 'number', label: 'Leave out those closer than', default: 3, min: 0, max: 10, step: 0.5, unit: '″' },
  },
  outputKinds: [KIND.SHAPE_CATALOG],
  run(inputs, params, ctx) {
    const model = inputs.stars[0].data as PsfModel
    const sigma = params.weight as number, cuts = { snr: params.snr as number, size: params.size as number }, apart = params.apart as number
    const frames = inputs.exposures.map(p => {
      const e = p.data as MosaicExposure, psf = model.exposures.find(q => q.id === p.id)
      if (!psf) throw new Error(`the star images are not of all these exposures: make them again with ${e.header.filter} ${e.header.exposure} s among them`)
      const chips = e.chips.map(c => {
        const wcs = solution(c.wcs), nJy = 10 ** (-0.4 * (c.zeroPoint - AB_NJY)) / e.header.exposure // per electron
        // Summed as fluxes in nJy with weights 1 / σ²: electrons × (nJy / (nJy σ)²).
        return { c, wcs, weights: weightsFor(wcs.steps, sigma), share: 1 / (nJy * c.noise ** 2), depth: 1 / (nJy * c.noise) ** 2 }
      })
      return { e, psf, chips, depth: chips.reduce((s, c) => s + c.depth, 0) / chips.length }
    }).sort((a, b) => b.depth - a.depth)
    const deep = frames[0], { header } = deep.e, { ra: ra0, dec: dec0 } = header.pointing

    // Every cut-out's place on one plane, to match them; and every source's, to see which stand apart.
    const placed = frames.map(f => {
      const s = f.e.sources, at = around(ra0, dec0, s.ra, s.dec), rows = f.e.stamps!.source
      return { ...at, rows, find: neighbours(Array.from(rows, k => at.x[k]), Array.from(rows, k => at.y[k]), MATCH) }
    })
    const all = placed[0], alone = apart > 0 ? neighbours(all.x, all.y, apart) : null
    const stamp = new Float64Array(STAMP * STAMP)
    const shapes: Shape[][] = [], rows: number[] = []
    let crowded = 0, lost = 0
    // From the deepest exposure's cut-outs: the others add to these.
    deep.e.stamps!.source.forEach((k, n) => {
      const s = deep.e.sources
      // A point for certain (SPREAD_MODEL under 0.002): no use measuring it.
      if (s.flags[k] & (MASK.COSMIC | MASK.HOT) || s.spread[k] < 0.002) return
      if (alone) {
        let near = false
        alone(all.x[k], all.y[k], q => { if (q !== k) near = true })
        if (near) { crowded++; return }
      }
      const views: View[] = []
      frames.forEach((f, i) => {
        let hit = n, d = Infinity
        if (i > 0) {
          hit = -1
          placed[i].find(all.x[k], all.y[k], (q, r) => { if (r < d) { d = r; hit = q } })
          if (hit < 0 || f.e.sources.flags[placed[i].rows[hit]] & (MASK.COSMIC | MASK.HOT)) return
        }
        const chip = f.chips[f.e.sources.chip[f.e.stamps!.source[hit]]], at = chip.wcs.toPixel(s.ra[k], s.dec[k])
        if (!at) return
        const [x0, y0] = stampOf(f.e, hit, stamp), star = starAt(model, f.psf, ...onDetector(chip.c, ...at))
        const added = new Float64Array(NOISE_SIZE)
        for (let q = 0; q < added.length; q++) added[q] = gaussian(ctx.random)
        views.push(viewOf(stamp, at[0] - x0, at[1] - y0, star, chip.weights, chip.c.noise, chip.share, added))
      })
      const five = measure(views)
      if (!five) { lost++; return }
      if (weightOf(five[0], cuts) <= 0 && five.every(v => weightOf(v, cuts) <= 0)) return
      shapes.push(five); rows.push(k)
    })
    const mean = meanShear(shapes, cuts)
    const kept = shapes.map((_, k) => k).filter(k => weightOf(shapes[k][0], cuts) > 0)
    const pick = (f: (s: Shape[]) => number) => Float32Array.from(kept, k => f(shapes[k]))
    // The light sky covered: the chips.
    const area = deep.e.chips.reduce((sum, c) => sum + c.width * c.height, 0) * (deep.e.pixelScale / 60) ** 2
    const c = deep.chips[0], together = frames.reduce((sum, f) => sum + f.depth, 0)
    const data: ShapeCatalog = {
      field: fieldName(header), ra0, dec0, weight: sigma, cuts,
      ra: Float64Array.from(kept, k => deep.e.sources.ra[rows[k]]), dec: Float64Array.from(kept, k => deep.e.sources.dec[rows[k]]),
      e1: pick(s => s[0].e1), e2: pick(s => s[0].e2), r: pick(s => { const [a, b] = responseOf(s); return (a + b) / 2 }),
      w: pick(s => weightOf(s[0], cuts)), size: pick(s => s[0].size), snr: pick(s => s[0].snr),
      selection: mean.selection, area,
      exposures: frames.reduce<Record<string, number>>((all, { e: { header: h } }) => ({ ...all, [h.filter]: (all[h.filter] ?? 0) + h.exposure }), {}),
      frame: {
        instrumentId: header.instrumentId, filter: header.filter,
        zeroElectrons: 10 ** (0.4 * c.c.zeroPoint) * header.exposure, noise: c.c.noise * Math.sqrt(deep.depth / together),
      },
    }
    const response = mean.shape + mean.selection, density = mean.effective / area
    const passed = density > 1 && response > 0.2 && Math.hypot(mean.g1, mean.g2) < 0.01 + 4 * mean.error
    // How stretched they look: most of it is their own, and only the mean of many is gravity's.
    const bins = 24, top = 0.8, count = new Array(bins).fill(0)
    kept.forEach((_, i) => { const e = Math.hypot(data.e1[i], data.e2[i]) / 2; if (e < top) count[Math.floor((e / top) * bins)]++ })
    return {
      outputs: [{ kind: KIND.SHAPE_CATALOG, data }],
      passed,
      diagnostics: [
        { type: 'value', label: 'Galaxies measured', value: kept.length },
        { type: 'value', label: 'To the square arcminute', value: +density.toFixed(1), pass: density > 1, help: 'How finely the dark matter can be mapped. Longer exposures give more.' },
        { type: 'value', label: 'Left out: too close together', value: crowded },
        { type: 'value', label: 'Left out: no clear middle', value: lost },
        { type: 'value', label: 'Response', value: +response.toFixed(3), pass: response > 0.2,
          help: `How much of a true shear shows in the measured shapes, from shearing every galaxy by ${STEP}. Dividing by it corrects them.` },
        { type: 'value', label: 'Of it from the selection', value: +mean.selection.toFixed(3), help: 'Shear also decides which galaxies pass your cuts.' },
        { type: 'value', label: 'Mean shear of the whole field', value: `${(100 * mean.g1).toFixed(2)}, ${(100 * mean.g2).toFixed(2)} ± ${(100 * mean.error).toFixed(2)}`, unit: '%',
          pass: Math.hypot(mean.g1, mean.g2) < 0.01 + 4 * mean.error, help: 'Around a cluster in the middle of the field the stretch goes in circles and cancels. A large mean is the telescope\'s doing.' },
        { type: 'curve', label: 'How stretched they look', x: count.map((_, k) => +(((k + 0.5) * top) / bins).toFixed(3)), y: count, xLabel: 'ellipticity', yLabel: 'galaxies' },
      ],
    }
  },
}
