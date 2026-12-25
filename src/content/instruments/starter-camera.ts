import { FILTER_V } from '../../sim/sky/photometry'
import type { Instrument } from '../../sim/optics/instrument'

/**
 * The finder camera on the tube of the abandoned telescope
 * (src/sim/derelict.ts), like the small lens-and-CCD cameras of all-sky and
 * meteor surveys: a 25 mm f/2 lens on a small uncooled CCD,
 * a wide field (about 7°) and coarse pixels (about 25″). Stars down to
 * V ≈ 13 in a 30 s exposure. Its lens is soft (aberrations of about 20″ σ, so stars cover about two pixels)
 * and its mount reports where it points to only about 0.3°.
 */
export const instrument: Instrument = {
  id: 'starter-camera',
  name: 'Finder camera (25 mm f/2)',
  aperture: 0.025,
  obstruction: 0,
  focalLength: 0.05,
  throughput: 0.6,
  filter: FILTER_V,
  opticalBlur: 20,
  pointingJitter: 3,
  pointingError: 0.3,
  rotationError: 1,
  detector: {
    nx: 1024,
    ny: 1024,
    pixelSize: 6e-6,
    readNoise: 4,
    gain: 2,
    bias: 500,
    darkCurrent: 0.5,
    fullWell: 40000,
    prnu: 0.01,
    hotPixelFraction: 2e-4,
    vignetting: 0.25,
  },
  flatLampRate: 2000,
}
