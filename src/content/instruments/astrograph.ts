import { FILTER_V } from '../../sim/sky/photometry'
import type { Instrument } from '../../sim/optics/instrument'

/**
 * The astrograph: a 20 cm telescope built for precise positions, the first
 * instrument after the seed camera. Like an 8-inch f/8 Ritchey–Chrétien
 * (1.62 m, central obstruction about 45 % of the diameter, as in the common
 * GSO-made 8" RC) behind a 2× focal extender, so 3.25 m effective (f/16),
 * with a large-pixel cooled CCD like the KAF-16803 (9 µm pixels, 100 000 e⁻
 * full well, about 9 e⁻ read noise; read out here as a 2048 × 2048 window).
 *
 * Why these numbers: parallax needs positions to a few hundredths of a
 * pixel, so the image of a star must cover a few pixels (0.57″ pixels against
 * a 1.1″ FWHM: the 0.57″ Airy core at 551 nm, 0.25″ σ of optical aberrations
 * and 0.3″ σ of tracking jitter), and the bright nearby star must stay below
 * full well while 13th-magnitude background stars still give a few hundred
 * electrons. A deep full well is what buys that dynamic range.
 *
 * Throughput: two aluminium mirrors (0.9 each), the extender and the V filter
 * (0.9 together), and the sensor's quantum efficiency (0.6 at 550 nm): 0.44,
 * so 9.8e7 e⁻/s from a V = 0 star. Limiting magnitude: V ≈ 17.5 at 5σ in
 * 30 s, read-noise limited (only V ≤ 15 stars are simulated today). The
 * brightest pixel holds about 14 % of a star's light, so a V = 6.6 star
 * reaches full well after about 3 s, a V = 7.5 star after about 7 s. Field
 * 19.5′ square. The mount is a real tracking mount: it knows where it points
 * to about 1′ (0.02°). The flat lamp fills the wells to 40 % in 5 s.
 */
export const instrument: Instrument = {
  id: 'astrograph',
  name: 'Astrograph (20 cm f/16)',
  aperture: 0.2,
  obstruction: 0.45,
  focalLength: 3.25,
  throughput: 0.44,
  filter: FILTER_V,
  opticalBlur: 0.25,
  pointingJitter: 0.3,
  pointingError: 0.02,
  rotationError: 0.05,
  detector: {
    nx: 2048,
    ny: 2048,
    pixelSize: 9e-6,
    readNoise: 9,
    gain: 1.6,
    bias: 1000,
    darkCurrent: 0.01,
    fullWell: 100000,
    prnu: 0.01,
    hotPixelFraction: 1e-4,
    vignetting: 0.05,
  },
  flatLampRate: 8000,
}
