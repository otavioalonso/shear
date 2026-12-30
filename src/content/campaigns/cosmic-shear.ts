import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { DEEP_FIELDS } from '../../sim/sky/fields'
import { surveyArea } from '../../sim/survey'
import { fieldsTaken } from '../../sim/world'
import { KIND, type MosaicExposure, type ShearCorrelations, type ShearFields } from '../products'

const FILTERS = ['g', 'r', 'i', 'z']
const deep = new Set(DEEP_FIELDS.map(f => f.name))
/** Square degrees below which the fit has no hope of passing its own test. */
const LEAST = 90
const passed = <T>(ctx: ProgressContext, kind: string) => ctx.products.list(kind).filter(p => p.qa?.passed).map(p => p.data as T)
const ofDeep = (ctx: ProgressContext, kind: string) => passed<{ field: string }>(ctx, kind).some(d => deep.has(d.field))

/**
 * Cosmic shear: what all the matter there is does to the shapes of all
 * galaxies (first seen in 2000 by Bacon, Refregier & Ellis, Kaiser, Wilson &
 * Luppino, van Waerbeke et al. and Wittman et al.), as the Dark Energy Survey
 * measures it: calibrate, survey, slice, correlate, fit blind, unblind (Amon
 * et al. 2022; Secco, Samuroff et al. 2022, PRD 105, 023514 and 023515).
 */
export const campaign: Campaign = {
  id: 'cosmic-shear',
  title: 'The Shape of Everything',
  summary:
    'One cluster bent the light behind it. But all matter does, everywhere, a little: no galaxy you see has quite its own shape. '
    + 'Measure millions of them, and you will know how much matter there is, how lumpy it has become, and what has been pulling it apart.',
  requires: ['weak-lensing'],
  grants: ['cosmic-shear'],
  steps: [
    {
      id: 'calibration-field',
      title: 'Learn on one deep field',
      description:
        'A survey photographs thousands of fields and leaves no time to look at any. So prove everything first on one whose galaxies have '
        + 'known distances. Expose it just as long as you will expose the survey: long shows more galaxies, short covers more sky.',
      hint: 'At a console, Telescope: Science, a deep field (Chandra Deep Field South lies in the survey itself), all four filters, 300 s each. Then Analysis: Star images, Galaxy shapes and Test on made-up galaxies, with r and i, as you did for the cluster.',
      done: ctx => {
        const seen = new Map<string, Set<string>>()
        for (const { header: h } of passed<MosaicExposure>(ctx, KIND.MOSAIC_EXPOSURE)) if (h.target && deep.has(h.target)) seen.set(h.target, (seen.get(h.target) ?? new Set()).add(h.filter))
        return [...seen.values()].some(s => FILTERS.every(f => s.has(f))) && ofDeep(ctx, KIND.SHEAR_TEST)
      },
    },
    {
      id: 'slices',
      title: 'Slice the universe by distance',
      description:
        'The farther a galaxy, the more matter its light has passed. Sort them into near and far, and find out from those with a '
        + 'spectrum how far each slice really is. That is the recipe for everything that follows.',
      hint: 'At a console, Analysis: Colours and Photometric redshifts of the deep field (faintest galaxy 24), then Slices by distance.',
      done: ctx => passed(ctx, KIND.GALAXY_SLICES).length > 0,
    },
    {
      id: 'survey',
      title: 'Survey the sky',
      description:
        'Set the 4 m telescope to photograph field after field of the southern sky, all by itself. It works whenever the fields are up, for days, '
        + 'or for a year if you ask for all of it. Do something else meanwhile, or let the time pass.',
      hint: 'At a console, Telescope: Survey. Same exposure as your deep field, and 209 square degrees or more. Then Z to wait. You can stop it, use the telescope and go on later; what has been taken counts.',
      done: ctx => Object.values(ctx.world.surveys).some(v => surveyArea(fieldsTaken(ctx.world, v)) >= LEAST),
    },
    {
      id: 'measure',
      title: 'Measure every galaxy in it',
      description: 'Run what you have proved on one field over all of them. For the first time you will see the matter of a whole region of the universe at once.',
      hint: 'At a console, Analysis: Measure the survey, with the survey and your slices. A survey can be measured once it is finished or stopped. The map appears on the great screen.',
      done: ctx => passed<ShearFields>(ctx, KIND.SHEAR_FIELDS).some(d => d.area >= LEAST),
    },
    {
      id: 'correlate',
      title: 'Compare every galaxy with every other',
      description:
        'A map is handsome, but noisy. What the universe is like shows in the average: how alike two galaxies are bent, by how far '
        + 'apart they lie. And in a pattern that gravity cannot make, which must be empty.',
      hint: 'At a console, Analysis: Shear correlations.',
      done: ctx => passed<ShearCorrelations>(ctx, KIND.SHEAR_CORRELATIONS).length > 0,
    },
    {
      id: 'fit',
      title: 'Which universe is this?',
      description:
        'Try universes by the thousand and keep those that match. You will not be shown the answer, only how sure it is, and that is on '
        + 'purpose: decide what is right before you know what comes out.',
      hint: 'At a console, Analysis: Fit the universe. If it is not sure enough, the survey needs more sky. Try what changes if you leave out the small scales, or let dark energy vary.',
      done: ctx => passed(ctx, KIND.COSMOLOGY_FIT).length > 0,
    },
    {
      id: 'unblind',
      title: 'Break the seal',
      description: 'Is there anything you would still change? Then do it now. After this you will know.',
      hint: 'At a console, Analysis: Break the seal.',
      done: ctx => passed(ctx, KIND.COSMOLOGY).length > 0,
    },
  ],
}
