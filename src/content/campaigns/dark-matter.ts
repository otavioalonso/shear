import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { LENS_CLUSTERS } from '../../sim/sky/clusters'
import { KIND, type MosaicExposure } from '../products'

const FILTERS = ['g', 'r', 'i', 'z']
const names = new Set(LENS_CLUSTERS.map(c => c.name))
const passed = <T>(ctx: ProgressContext, kind: string) =>
  ctx.products.list(kind).filter(p => p.qa?.passed).map(p => p.data as T)
const ofCluster = (ctx: ProgressContext, kind: string) => passed<{ field: string }>(ctx, kind).some(d => names.has(d.field))

/**
 * Weak lensing by a cluster of galaxies: the first way in which dark matter
 * was mapped (Tyson, Valdes & Wenk 1990, ApJ 349, L1, with 4 m telescopes),
 * and with the same steps by which surveys go on to measure dark energy.
 * Shares of stars and gas in heavy clusters: Gonzalez et al. 2013 (ApJ 778, 14).
 */
export const campaign: Campaign = {
  id: 'dark-matter',
  title: 'What You Cannot See',
  summary:
    'In a great cluster of galaxies something is missing: it holds together, though all its stars weigh far too little for '
    + 'that. Whatever else is there gives no light. But it bends the light of the galaxies behind it, and that you can measure.',
  requires: ['photometric-redshifts'],
  grants: ['weak-lensing'],
  steps: [
    {
      id: 'cluster',
      title: 'Photograph a cluster of galaxies',
      description:
        'Its yellow galaxies in the middle are the least of it. Go deep: what counts are the faint ones in between, '
        + 'three times as far away, whose light came through the cluster.',
      hint: 'At a console, Telescope: Science, one of the clusters of galaxies, all four filters, 600 s each. The nearer ones (redshift 0.2) show it best.',
      done: ctx => {
        const seen = new Map<string, Set<string>>()
        for (const { header: h, stamps } of passed<MosaicExposure>(ctx, KIND.MOSAIC_EXPOSURE)) {
          if (h.target && names.has(h.target) && (stamps || (h.filter !== 'r' && h.filter !== 'i'))) seen.set(h.target, (seen.get(h.target) ?? new Set()).add(h.filter))
        }
        return [...seen.values()].some(s => FILTERS.every(f => s.has(f)))
      },
    },
    {
      id: 'behind',
      title: 'Which galaxies lie behind it?',
      description:
        'Only light that passed the cluster can be bent. Their colours tell how far they are, as before; this time the fainter '
        + 'the better. Some near spirals pass for far galaxies, so leave out those you cannot be sure of.',
      hint: 'At a console, Analysis: Colours, then Photometric redshifts with the faintest galaxy at 24 or 24.5 and, if too many fail, those less sure than 0.5 left out. Make a Colour picture too: the map will be drawn on it.',
      done: ctx => ofCluster(ctx, KIND.PHOTOMETRIC_REDSHIFTS),
    },
    {
      id: 'stars',
      title: 'What does the telescope do to a point?',
      description:
        'The bending stretches those galaxies by a few per cent. Your own telescope stretches everything by as much towards '
        + 'the edge of its field. The stars give it away, for a star is a point. Find out how their images change over the field.',
      hint: 'At a console, Analysis: Star images, with the r and i exposures together. Start simple; if the stars kept back are still stretched, let the model bend more (order).',
      done: ctx => passed(ctx, KIND.PSF_MODEL).length > 0,
    },
    {
      id: 'shapes',
      title: 'Measure ten thousand shapes',
      description:
        'Undo the telescope on every faint galaxy and measure how stretched it is. No one knows how round it was to begin '
        + 'with, but they all point in random directions, so what they have in common is gravity\'s.',
      hint: 'At a console, Analysis: Galaxy shapes, with the same exposures and your star images.',
      done: ctx => ofCluster(ctx, KIND.SHAPE_CATALOG),
    },
    {
      id: 'test',
      title: 'Do not believe yourself',
      description:
        'You are about to claim something no one can see. So test the method where the answer is known: on galaxies that you '
        + 'drew, sheared by exactly two per cent.',
      hint: 'At a console, Analysis: Test on made-up galaxies. It must give back your two per cent to within a fiftieth. If not, leave out fainter or smaller galaxies when measuring the shapes, and test again.',
      done: ctx => ofCluster(ctx, KIND.SHEAR_TEST),
    },
    {
      id: 'map',
      title: 'Map the dark matter',
      description:
        'Around every lump of matter the galaxies behind are stretched in circles. Turn that round: where they form circles, '
        + 'there it is. Then weigh it. Of what you find, the stars are hardly a fiftieth and hot gas a seventh. The rest is dark.',
      hint: 'At a console, Analysis: Dark matter map. It appears on the great screen when you select it under Data.',
      done: ctx => passed(ctx, KIND.MASS_MAP).length > 0,
    },
  ],
}
