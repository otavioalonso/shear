import { MOSAIC_INSTRUMENT } from '../../sim/derelict'
import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { mosaicCalibration } from '../mosaic'
import { KIND, type ColourCatalog, type MosaicExposure } from '../products'

const FILTERS = ['g', 'r', 'i', 'z']

const mosaicScopes = ({ world, playerId }: ProgressContext) =>
  Object.values(world.structures).filter(s => s.owner === playerId && s.cameras?.includes(MOSAIC_INSTRUMENT))
const passed = <T>(ctx: ProgressContext, kind: string) =>
  ctx.products.list(kind).filter(p => p.qa?.passed).map(p => p.data as T)

/**
 * Colours, and the distances they give: what every imaging survey of the
 * universe (SDSS, DES, Rubin) rests on. A spectrum gives a galaxy's redshift
 * exactly but takes minutes to hours of a large telescope for each; four
 * filters give all the galaxies in a field at once, roughly.
 */
export const campaign: Campaign = {
  id: 'true-colours',
  title: 'True Colours',
  summary:
    'In a crate under the dome lies the camera this telescope was waiting for: four detectors, four filters. With it one '
    + 'field holds thousands of galaxies, and their colours tell how far away each one is.',
  requires: ['calibrated-imaging'],
  grants: ['multi-band-imaging', 'photometric-redshifts'],
  steps: [
    {
      id: 'mount',
      title: 'Mount the mosaic camera',
      description:
        'The old camera sees a quarter of the Moon\'s width. The one in the crate sees all of it: sixteen times the sky in '
        + 'every exposure.',
      hint: 'On the observing floor, at the foot of the great telescope, press X. (X again brings the old camera back.)',
      // Done once it has been used, too: the old camera may be back on for other work.
      done: ctx => mosaicScopes(ctx).some(s => s.instrumentId === MOSAIC_INSTRUMENT
        || Object.values(ctx.world.jobs).some(j => j.structureId === s.id && j.instrumentId === MOSAIC_INSTRUMENT)),
    },
    {
      id: 'calibrate',
      title: 'Calibrate it in four filters',
      description:
        'You know bias and flats by hand now, so this camera takes its own: five of each for every detector. Each filter needs '
        + 'its own flats, since a pixel answers differently to each colour.',
      hint: 'At a console, Telescope: the 4 m, Calibration, all four filters. It takes a minute or two to read out 17 million pixels so many times.',
      done: ctx => mosaicScopes(ctx).some(s => FILTERS.every(f => mosaicCalibration(ctx.products.list(KIND.MOSAIC_CALIBRATION), s.id, f))),
    },
    {
      id: 'deep-field',
      title: 'Photograph a deep field',
      description:
        'Some patches of sky were chosen by astronomers on Earth because almost nothing stands in front of them: a few '
        + 'stars, and behind them galaxies as far as one can see. Photograph one through all four filters.',
      hint: 'At a console, Telescope: Science, one of the named fields, all four filters, 120 s each. If none is up, stand up, press Z and wait for one.',
      done: ctx => {
        const seen = new Map<string, Set<string>>()
        for (const { header: h } of passed<MosaicExposure>(ctx, KIND.MOSAIC_EXPOSURE)) {
          if (h.target) seen.set(h.target, (seen.get(h.target) ?? new Set()).add(h.filter))
        }
        return [...seen.values()].some(s => FILTERS.every(f => s.has(f)))
      },
    },
    {
      id: 'picture',
      title: 'See it in colour',
      description:
        'Your detectors only count light. The colour is in the filters: lay the red ones over the blue one and the sky appears '
        + 'as it is. Old galaxies glow yellow, young ones blue, and the farthest are red.',
      hint: 'At a console, Analysis: Colour picture. Select it under Data to put it on the great screen.',
      done: ctx => passed(ctx, KIND.COLOUR_IMAGE).length > 0,
    },
    {
      id: 'colours',
      title: 'Measure the colours',
      description:
        'Match every source in all the filters. Stars will check your work for you: whatever the field, their colours fall '
        + 'on one narrow line, and if yours fall beside it, a zero point is wrong.',
      hint: 'At a console, Analysis: Colours, with all four exposures.',
      done: ctx => passed<ColourCatalog>(ctx, KIND.COLOUR_CATALOG).some(c => FILTERS.every(f => c.filters.includes(f))),
    },
    {
      id: 'redshifts',
      title: 'How far are they?',
      description:
        'Space has stretched while their light was on its way, and so has the light: the farther a galaxy, the redder. '
        + 'Compare each one\'s colours with those of galaxies nearby, stretched. Astronomers of Earth measured the true '
        + 'redshifts of a few hundred in this field long ago. Test yours against them.',
      hint: 'At a console, Analysis: Photometric redshifts. If the scatter is too large, leave out the faintest galaxies.',
      done: ctx => passed(ctx, KIND.PHOTOMETRIC_REDSHIFTS).length > 0,
    },
  ],
}
