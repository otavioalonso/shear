import { BANDS, FILTERS } from '../../sim/sky/photometry'
import { SDSS_BANDS } from '../../sim/sky/colours.data'
import type { Instrument } from '../../sim/optics/instrument'

/** Pixels between neighbouring chips: 1 mm of package, as in the 4-metres' Mosaic cameras, whose gaps were 0.5 to 1 mm. */
const GAP = 42
const OFFSET = (2048 + GAP) / 2

const filters = BANDS.map(b => ({ filter: FILTERS[b], throughput: SDSS_BANDS[b].peak }))

/**
 * A mosaic camera for the prime focus of the 4-metre telescope: four
 * thinned 2048 × 2048 CCDs with 24 µm pixels, at the scale of the old
 * camera (0.42″ a pixel), so sixteen times its area: 29′ across, as wide as
 * the full Moon from Earth. Much like the Big Throughput Camera, which
 * Bernstein and Tyson built of four such chips for the Blanco (it was used
 * to find that the expansion of the universe accelerates), but with its
 * chips closer together.
 *
 * Its filters and chips are of the kind that the SDSS used: the
 * throughputs are those measured for that survey's camera and telescope
 * (Doi et al. 2010). A thin CCD lets most near-infrared light through: in z
 * it catches one photon in eleven. DECam's chips, five times thicker, were
 * made for that.
 *
 * Star images are not quite round: up to 4 % longer than wide (as
 * (a − b)/(a + b)) at the corners, by the corrector, and a per cent anywhere
 * by guiding: a few per cent is what lensing surveys have to correct for.
 *
 * Optics, mount, noise and wells are the old camera's. Left out: the
 * corrector's distortion (a per cent or two at the edge of such fields),
 * and chips slightly turned or tilted with respect to each other.
 */
export const instrument: Instrument = {
  id: 'mosaic',
  name: 'Mosaic camera (4 m, four CCDs, g r i z)',
  aperture: 4,
  obstruction: 0.4,
  focalLength: 11.8,
  ...filters[0],
  filters,
  chips: [{ x: -OFFSET, y: -OFFSET }, { x: OFFSET, y: -OFFSET }, { x: -OFFSET, y: OFFSET }, { x: OFFSET, y: OFFSET }],
  opticalBlur: 0.25,
  pointingJitter: 0.3,
  imageShape: { astigmatism: 0.08, trailing: 0.02 },
  pointingError: 0.009,
  rotationError: 0.3,
  detector: {
    nx: 2048,
    ny: 2048,
    pixelSize: 24e-6,
    readNoise: 4,
    gain: 2.5,
    bias: 1000,
    darkCurrent: 0.005,
    fullWell: 150000,
    prnu: 0.01,
    hotPixelFraction: 2e-4,
    vignetting: 0.15,
  },
  flatLampRate: 12000,
}
