import { SMALL_DOME_INSTRUMENT } from '../../sim/derelict'
import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { KIND, type CalibratedCatalog, type LightCurves, type VariableCatalog } from '../products'
import { mastersOf } from '../reduce'

const smallScopes = ({ world, playerId }: ProgressContext) =>
  Object.values(world.structures).filter(s => s.owner === playerId && s.instrumentId === SMALL_DOME_INSTRUMENT)
const passed = <T>(ctx: ProgressContext, kind: string) =>
  ctx.products.list(kind).filter(p => p.qa?.passed).map(p => p.data as T)

/** Periods before a relation is worth fitting. */
export const MIN_CEPHEIDS = 6
/** Cepheids to find in the other galaxy. */
export const MIN_GALAXY_CEPHEIDS = 8

/**
 * Standard candles: the first two rungs of the distance ladder. Cepheids of
 * our own galaxy, whose distances Gaia measured by parallax, give the
 * period–luminosity relation that Henrietta Leavitt found in 1908; Cepheids
 * in IC 1613, found with the 4-metre, then give the distance of another
 * galaxy. The small telescope watches the bright ones while the big one is
 * busy elsewhere.
 */
export const campaign: Campaign = {
  id: 'standard-candles',
  title: 'Standard Candles',
  summary:
    'Some stars swell and shrink like a beating heart, and the slower the beat, the brighter the star. Learn that rule '
    + 'from Cepheids in our own galaxy, then use it to measure how far away another galaxy is.',
  requires: ['calibrated-imaging'],
  grants: ['standard-candles', 'cepheid-distances'],
  steps: [
    {
      id: 'claim',
      title: 'Open the small dome',
      description:
        'A minute\'s walk from the great dome stands a small one, with a 0.9-metre telescope for the stars that '
        + 'flood the big one. You know your way round a telescope now: its lock opens for you.',
      hint: 'Leave the observatory and look around for the small dome. At its door, press F.',
      done: ctx => smallScopes(ctx).length > 0,
    },
    {
      id: 'power',
      title: 'Power it up',
      description: 'It was shut down properly: a clean mirror, in focus. It only needs power.',
      hint: 'The breaker is beside the door, inside: press E.',
      done: ctx => smallScopes(ctx).some(s => s.building?.powered),
    },
    {
      id: 'masters',
      title: 'Calibrate its camera',
      description:
        'Every detector has its own offset and its own blemishes. Take three bias frames and three flats with the small '
        + 'telescope and build its master frames. From then on its images are reduced for you.',
      hint: 'At a console, Telescope: the 0.9 m, Bias, then Flat. Then Analysis: Master bias, Master flat.',
      done: ctx => smallScopes(ctx).some(s => mastersOf(ctx.products.list(KIND.IMAGE), s.id) !== null),
    },
    {
      id: 'programme',
      title: 'Set it to watch Cepheids',
      description:
        'One picture says nothing about a star that changes. Give the telescope a programme: a list of Cepheids to come '
        + 'back to, night after night, by itself. Choose some that beat fast and some that beat slowly.',
      hint: 'At a console, Telescope: Programme. Choose at least six Cepheids, 30 visits, 2 days apart. Then stand up and press Z to let time pass, or go and use the big telescope.',
      done: ctx => smallScopes(ctx).some(s => {
        const names = new Set(ctx.products.list(KIND.CALIBRATED_CATALOG).map(p => (p.data as CalibratedCatalog).header)
          .filter(h => h.structureId === s.id && h.target).map(h => h.target))
        return names.size >= MIN_CEPHEIDS
      }),
    },
    {
      id: 'light-curves',
      title: 'Draw their light curves',
      description:
        'Follow every star through all the frames. The steady ones agree to a hundredth of a magnitude; the Cepheids rise '
        + 'and fall by half a magnitude and more.',
      hint: 'Workbench: Light curves, with all frames of the small telescope.',
      done: ctx => passed<LightCurves>(ctx, KIND.LIGHT_CURVES).some(l => l.variables.filter(v => v.charted).length >= MIN_CEPHEIDS),
    },
    {
      id: 'periods',
      title: 'Find their beat',
      description:
        'Fold each star\'s measurements on trial periods until they fall into one curve: a quick rise, a slow fall, the same '
        + 'every time.',
      hint: `Workbench: Period search. ${MIN_CEPHEIDS} Cepheids or more need a period; if some have none, watch them for longer.`,
      done: ctx => new Set(passed<VariableCatalog>(ctx, KIND.VARIABLE_CATALOG)
        .flatMap(c => c.stars.filter(s => s.charted).map(s => s.name))).size >= MIN_CEPHEIDS,
    },
    {
      id: 'relation',
      title: 'Find the rule',
      description:
        'Gaia measured these stars\' distances by parallax, so you can turn how bright they look into how bright they are. '
        + 'Lay that against their periods.',
      hint: 'Workbench: Period–luminosity relation. If the line is too uncertain, add Cepheids with other periods.',
      done: ctx => passed(ctx, KIND.PERIOD_LUMINOSITY).length > 0,
    },
    {
      id: 'galaxy',
      title: 'Find Cepheids in another galaxy',
      description:
        'IC 1613 is a small galaxy, close enough for the great telescope to see its brightest stars one by one. Set it to '
        + 'come back 30 times or so, and look for the ones that beat.',
      hint: 'At a console, Telescope: the 4 m, Programme, IC 1613. Then Analysis: Light curves (frames of the 4 m), Period search. '
        + `Find at least ${MIN_GALAXY_CEPHEIDS} with periods.`,
      done: ctx => passed<VariableCatalog>(ctx, KIND.VARIABLE_CATALOG)
        .some(c => c.stars.filter(s => !s.charted).length >= MIN_GALAXY_CEPHEIDS),
    },
    {
      id: 'distance',
      title: 'Measure its distance',
      description:
        'Their periods say how bright they are; your frames say how bright they look. The rest is distance. With this, Edwin '
        + 'Hubble showed that other galaxies exist.',
      hint: 'Workbench: Distance to a galaxy. Faint Cepheids are blended with neighbours: leave out the shortest periods.',
      done: ctx => passed(ctx, KIND.GALAXY_DISTANCE).length > 0,
    },
  ],
}
