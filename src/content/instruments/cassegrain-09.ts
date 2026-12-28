import { FILTER_V } from '../../sim/sky/photometry'
import type { Instrument } from '../../sim/optics/instrument'

/**
 * The camera of the 0.9-metre telescope in the small dome: for stars the
 * 4-metre cannot look at. Like the 0.9 m on Kitt Peak, a Cassegrain
 * reflector of f/7.5 (6.75 m), whose secondary shadows 40 % of the
 * diameter, with the same kind of 24 µm CCD as the big telescope: 0.73″ a
 * pixel, a field of 12.5′.
 *
 * Sharpness: the optics (0.45″ σ) and the drive (0.45″ σ) make stars 1.5″
 * across (FWHM), two pixels.
 *
 * It collects a twentieth of the 4-metre's light, and its wider stars
 * spread that over more electrons' worth of pixels: a star of V = 6.5 fills
 * its brightest pixel in 0.13 s, three magnitudes and a half brighter than on the big
 * telescope. Throughput as the 4 m's, without the corrector and with one
 * more mirror: 0.5.
 */
export const instrument: Instrument = {
  id: 'cassegrain-09',
  name: 'Cassegrain camera (0.9 m f/7.5)',
  aperture: 0.9,
  obstruction: 0.4,
  focalLength: 6.75,
  throughput: 0.5,
  filter: FILTER_V,
  opticalBlur: 0.45,
  pointingJitter: 0.45,
  pointingError: 0.012,
  rotationError: 0.3,
  detector: {
    nx: 1024,
    ny: 1024,
    pixelSize: 24e-6,
    readNoise: 4,
    gain: 2.5,
    bias: 1100,
    darkCurrent: 0.005,
    fullWell: 150000,
    prnu: 0.01,
    hotPixelFraction: 2e-4,
    vignetting: 0.05,
  },
  flatLampRate: 12000,
}
