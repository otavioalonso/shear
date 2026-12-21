import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { KIND, imageOf, type AstrometricCatalog } from '../products'

const ASTROGRAPH = 'astrograph'
/** AU: how far apart the asteroid must have carried you between your first and last frames (a quarter orbit is 3.7). */
export const MIN_BASELINE = 4
/** Frames on separate days of one named star before a fit is worth trying. */
export const MIN_EPOCHS = 5

const astrometry = (ctx: ProgressContext) =>
  ctx.products.list(KIND.ASTROMETRIC_CATALOG).filter(p => p.qa?.passed).map(p => p.data as AstrometricCatalog)

/** For each named star: its frames on distinct days, and the widest observer baseline between them (AU). */
function coverage(ctx: ProgressContext): { epochs: number, baseline: number }[] {
  const byStar = new Map<string, AstrometricCatalog[]>()
  for (const c of astrometry(ctx)) {
    for (const id of new Set(c.known.filter(Boolean))) byStar.set(id, [...(byStar.get(id) ?? []), c])
  }
  return [...byStar.values()].map(list => {
    const days = new Set(list.map(c => Math.floor(c.epochJD)))
    let baseline = 0
    for (const a of list) for (const b of list) {
      const [x, y, z] = a.header.observerAU, [x2, y2, z2] = b.header.observerAU
      baseline = Math.max(baseline, Math.hypot(x - x2, y - y2, z - z2))
    }
    return { epochs: days.size, baseline }
  })
}

/**
 * Parallax: the distance to the nearest stars, from how they shift against
 * the far background as the asteroid carries you around the Sun. From
 * 2.65 AU the shift is 2.65 times what astronomers measure from Earth: a star
 * 10 parsecs away swings by ±0.27″ over the asteroid's 4.3-year orbit.
 *
 * It needs a telescope that measures positions to a few hundredths of an
 * arcsecond (the seed camera's 25″ pixels cannot), and months between
 * frames, which is what waiting (Z) is for.
 */
export const campaign: Campaign = {
  id: 'parallax',
  title: 'Parallax',
  summary:
    'Measure the distance to a nearby star directly, by triangulation: photograph it against the distant background '
    + 'from opposite sides of your orbit, and watch it shift.',
  requires: ['calibrated-imaging'],
  grants: ['parallax', 'stellar-distances'],
  steps: [
    {
      id: 'build',
      title: 'Set up the astrograph',
      description:
        'A nearby star shifts by an arcsecond or less: a few hundredths of one of your camera\'s pixels. You need a '
        + 'long-focus telescope that makes small, sharp star images.',
      hint: 'Press Y to set up the astrograph where you stand.',
      done: ({ world, playerId }) => Object.values(world.structures)
        .some(s => s.owner === playerId && s.kind === 'telescope' && s.instrumentId === ASTROGRAPH),
    },
    {
      id: 'calibrate',
      title: 'Calibrate it',
      description: 'A new detector has its own bias and flat field. Take bias and flat frames with it and build master frames.',
      hint: 'Stand by the astrograph: O for bias and flat frames (three each), then B: Master bias, Master flat.',
      done: ctx => ['master-bias', 'master-flat'].every(frame => ctx.products.list(KIND.IMAGE)
        .some(p => imageOf(p).header.frame === frame && imageOf(p).header.instrumentId === ASTROGRAPH)),
    },
    {
      id: 'first-epoch',
      title: 'Measure a nearby star',
      description:
        'Point at one of the nearest stars and take a short exposure: it must not saturate, or its centre is lost. '
        + 'Then find where every star is, to a hundredth of a pixel.',
      hint: 'O: choose a nearby star from the list, about 2 s. Then B: Detrend, Source extraction, Precise astrometry.',
      done: ctx => astrometry(ctx).some(c => c.known.some(Boolean)),
    },
    {
      id: 'baseline',
      title: 'Watch it across the orbit',
      description:
        `Come back to the same star as the asteroid moves along its orbit: at least ${MIN_EPOCHS} times, until your `
        + `observing positions are ${MIN_BASELINE} AU apart. The shift is largest between opposite sides of the Sun.`,
      hint: 'Press Z to wait (weeks at a time) while you stand still. Measure each new frame the same way.',
      done: ctx => coverage(ctx).some(c => c.epochs >= MIN_EPOCHS && c.baseline >= MIN_BASELINE),
    },
    {
      id: 'fit',
      title: 'Fit the parallax',
      description:
        'Tie every frame to the faint background stars, then separate the star\'s yearly wobble (its distance) from '
        + 'its steady drift across the sky (its proper motion).',
      hint: 'Workbench: Parallax and proper motion, with all your measurements of that field. Its checks must pass; '
        + 'if the parallax is not yet significant, keep observing: more frames, and more of the orbit.',
      done: ctx => ctx.products.list(KIND.PARALLAX_SOLUTION).some(p => p.qa?.passed),
    },
  ],
}
