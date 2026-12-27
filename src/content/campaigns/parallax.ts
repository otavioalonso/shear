import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { KIND, type AstrometricCatalog } from '../products'

/**
 * AU: how far your world must have carried you between your first and last
 * frames: about eight Earth years at 1 AU a year. What tells parallax from
 * the star's own steady drift is how far the orbit bends away from a
 * straight line meanwhile, b²/8a = 0.23 AU over b = 8 AU at a = 35 AU; it
 * grows as the square of the baseline.
 */
export const MIN_BASELINE = 8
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
 * the far background as this world carries you round the Sun. Its year is
 * 205 Earth years, so nobody waits for a whole swing: but its orbit is 35
 * times as wide as Earth's, and eight Earth years of it are enough for the
 * nearest stars, with a telescope that measures positions to a few
 * thousandths of an arcsecond.
 */
export const campaign: Campaign = {
  id: 'parallax',
  title: 'Parallax',
  summary:
    'Measure the distance to a nearby star directly, by triangulation: photograph it against the distant background '
    + 'as this world carries you along its orbit, and watch it shift.',
  requires: ['calibrated-imaging'],
  grants: ['parallax', 'stellar-distances'],
  steps: [
    {
      id: 'first-epoch',
      title: 'Measure a nearby star',
      description:
        'The stars you see with your eyes flood this telescope at once. The nearest ones it can measure are faint red '
        + 'dwarfs. Take a short exposure of one: it must not saturate, or its centre is lost. Then find where every '
        + 'star is, to a hundredth of a pixel.',
      hint: 'At a console, Telescope: point at a nearby star; it suggests an exposure. Then Analysis: Detrend, Source extraction, Precise astrometry.',
      done: ctx => astrometry(ctx).some(c => c.known.some(Boolean)),
    },
    {
      id: 'baseline',
      title: 'Watch it across the orbit',
      description:
        `Come back to the same star as this world moves along its orbit: at least ${MIN_EPOCHS} times, until your `
        + `observing positions are ${MIN_BASELINE} AU apart. The nearer the star, the sooner it shows.`,
      hint: 'Press Z to wait (a year at a time) while you stand still. Measure each new frame the same way.',
      done: ctx => coverage(ctx).some(c => c.epochs >= MIN_EPOCHS && c.baseline >= MIN_BASELINE),
    },
    {
      id: 'fit',
      title: 'Fit the parallax',
      description:
        'Tie every frame to the faint background stars, then separate the bend in the star\'s path (its distance) '
        + 'from its steady drift across the sky (its proper motion).',
      hint: 'Workbench: Parallax and proper motion, with all your measurements of that field. Its checks must pass; '
        + 'if the parallax is not yet significant, keep observing: more frames, and more of the orbit.',
      done: ctx => ctx.products.list(KIND.PARALLAX_SOLUTION).some(p => p.qa?.passed),
    },
  ],
}
