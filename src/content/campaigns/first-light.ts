import type { Campaign, ProgressContext } from '../../sim/progress/campaign'
import { KIND, imageOf, type FocusCurve } from '../products'

const images = (ctx: ProgressContext) => ctx.products.list(KIND.IMAGE).map(imageOf)
const frames = (ctx: ProgressContext, frame: string) =>
  images(ctx).filter(i => i.header.frame === frame && i.unit === 'ADU').length
const telescopes = ({ world, playerId }: ProgressContext) =>
  Object.values(world.structures).filter(s => s.owner === playerId && s.kind === 'telescope')
const focusCurves = (ctx: ProgressContext) =>
  ctx.products.list(KIND.FOCUS_CURVE).filter(p => p.qa?.passed).map(p => p.data as FocusCurve)
/** In focus: within twice the curve's error of its best, and never worse than 5 µm (a tenth of a pixel of blur at f/2). */
const inFocus = (reading: number, c: FocusCurve) => Math.abs(reading - c.best) <= Math.max(2 * c.bestErr, 0.005)

/**
 * First Light: from a bare camera to a calibrated catalog of real stars.
 * Each step is a real step of the pipeline every imaging survey runs.
 */
export const campaign: Campaign = {
  id: 'first-light',
  title: 'First Light',
  summary:
    'Find the old telescope whose beacon is still calling, bring it back to life, learn its flaws from '
    + 'calibration frames, photograph a star field, and tie what you see to the stars you know.',
  requires: [],
  grants: ['first-light', 'calibrated-imaging', 'plate-solving'],
  steps: [
    {
      id: 'find',
      title: 'Follow the beacon',
      description:
        'Your receiver picks up a distress beacon at 406 MHz: something on this world is still calling. '
        + 'Follow the signal and claim what you find.',
      hint: 'Walk where the signal is strongest. At the door, press F.',
      done: ctx => telescopes(ctx).length > 0,
    },
    {
      id: 'power',
      title: 'Restore power',
      description:
        'A four-metre telescope, its dome open to the sky and everything dark. Find the breaker panel inside the door '
        + 'and bring the observatory back to life.',
      hint: 'Inside, by the door: stand at the breaker panel and press E.',
      done: ctx => telescopes(ctx).some(s => !s.building || s.building.powered),
    },
    {
      id: 'clean',
      title: 'Clean the lens',
      description:
        'The great mirror is past use for now, but the finder camera on the side of the tube still works. '
        + 'Years of dust and frost cover its lens. Clean it.',
      hint: 'Take the stairs up to the observing floor. By the telescope, press C.',
      done: ctx => telescopes(ctx).some(s => !s.condition || s.condition.dust === 0),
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
      id: 'focus',
      title: 'Find focus',
      description:
        'The focuser has slipped and the stars are blurred. Photograph stars at several focuser settings, '
        + 'on both sides of focus, measure where they are smallest, and set the focuser there.',
      hint: 'Press O: change the focuser, take short Science frames, at least four settings. '
        + 'Workbench: Focus curve. Then set the focuser to its best value.',
      done: ctx => focusCurves(ctx).some(c => telescopes(ctx).some(s =>
        s.id === c.structureId && s.condition !== undefined && inFocus(s.condition.focuser, c))),
    },
    {
      id: 'science',
      title: 'Photograph a star field',
      description: 'Now in focus, point the camera at the sky, away from the Sun and above the horizon, and take an exposure.',
      hint: 'Look at the sky, press O, choose Science.',
      done: ctx => images(ctx).some(i => i.header.frame === 'science' && i.unit === 'ADU'
        && (i.header.focuser === undefined
          || focusCurves(ctx).some(c => c.structureId === i.header.structureId && inFocus(i.header.focuser!, c)))),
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
        'Lay the chart of stars you know over your frame and pair them with your detections, to learn exactly '
        + 'where the camera pointed and how bright each star is. Do it by hand: the automatic solver comes after.',
      hint: 'Workbench: Plate solve (by hand). Drag the chart onto your stars, pair at least six across the frame. Its checks must pass.',
      done: ctx => ctx.products.list(KIND.CALIBRATED_CATALOG).some(p => p.qa?.passed && p.stage.name === 'plate-solve'),
    },
  ],
}
