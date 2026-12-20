import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { KIND, imageOf } from '../products'

const images = (ctx: ProgressContext) => ctx.products.list(KIND.IMAGE).map(imageOf)
const frames = (ctx: ProgressContext, frame: string) =>
  images(ctx).filter(i => i.header.frame === frame && i.unit === 'ADU').length

/**
 * First Light: from a bare camera to a calibrated catalog of real stars.
 * Each step is a real step of the pipeline every imaging survey runs.
 */
export const campaign: Campaign = {
  id: 'first-light',
  title: 'First Light',
  summary:
    'Build your first eye on the sky: set up the camera, learn its flaws from calibration frames, '
    + 'photograph a star field, and tie what you see to the stars you know.',
  requires: [],
  grants: ['first-light', 'calibrated-imaging'],
  steps: [
    {
      id: 'deploy',
      title: 'Set up the camera',
      description: 'Your camera needs a steady footing. Set it up on the ground.',
      hint: 'Press T to deploy it where you stand.',
      done: ({ world, playerId }) =>
        Object.values(world.structures).some(s => s.owner === playerId && s.kind === 'telescope'),
    },
    {
      id: 'bias',
      title: 'Take bias frames',
      description:
        'A zero-second exposure records only the detector\'s electronic offset and read noise. Take at least three.',
      hint: 'Stand by the camera, press O, choose Bias.',
      done: ctx => frames(ctx, 'bias') >= 3,
    },
    {
      id: 'flat',
      title: 'Take flat fields',
      description:
        'Uniform light from the calibration lamp shows how each pixel responds, and how the lens darkens the corners. '
        + 'Take at least three.',
      hint: 'Press O, choose Flat.',
      done: ctx => frames(ctx, 'flat') >= 3,
    },
    {
      id: 'science',
      title: 'Photograph a star field',
      description: 'Point the camera at the sky, away from the Sun and above the horizon, and take an exposure.',
      hint: 'Look at the sky, press O, choose Science.',
      done: ctx => frames(ctx, 'science') >= 1,
    },
    {
      id: 'masters',
      title: 'Build master calibration frames',
      description: 'Combine your bias frames, then your flats, into master frames.',
      hint: 'Press B for the workbench: Master bias, then Master flat.',
      done: ctx => images(ctx).some(i => i.header.frame === 'master-bias')
        && images(ctx).some(i => i.header.frame === 'master-flat'),
    },
    {
      id: 'detrend',
      title: 'Detrend the star field',
      description: 'Remove the instrument from your science frame: bias, gain, flat, cosmic rays.',
      hint: 'Workbench: Detrend.',
      done: ctx => images(ctx).some(i => i.unit === 'e-'),
    },
    {
      id: 'extract',
      title: 'Find the stars',
      description:
        'Detect the sources in your calibrated frame. A good catalog has many sources and few false ones.',
      hint: 'Workbench: Source extraction. Its checks must pass.',
      done: ctx => ctx.products.list(KIND.SOURCE_CATALOG).some(p => p.qa?.passed),
    },
    {
      id: 'calibrate',
      title: 'Tie them to the sky',
      description:
        'Match your stars to the ones you know, to learn exactly where the camera pointed and how bright each star is.',
      hint: 'Workbench: Astrometric and photometric calibration. Its checks must pass.',
      done: ctx => ctx.products.list(KIND.CALIBRATED_CATALOG).some(p => p.qa?.passed),
    },
  ],
}
