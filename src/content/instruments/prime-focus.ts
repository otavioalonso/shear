import { FILTER_V } from '../../sim/sky/photometry'
import type { Instrument } from '../../sim/optics/instrument'

/**
 * The camera at the prime focus of the observatory's 4-metre telescope
 * (src/sim/observatory.ts), the one instrument of the game so far. Like the
 * Mayall and the Blanco with their prime-focus correctors: a 4 m f/2.7
 * mirror, made f/2.95 by the corrector (11.8 m), with a cage at the focus
 * that shadows 40 % of the diameter. The detector is like the first large
 * scientific CCDs put there around 1990: a Tektronix 1024 × 1024 with 24 µm
 * pixels, so 0.42″ a pixel and a field of 7.2′.
 *
 * Sharpness: the corrector's aberrations (0.25″ σ) and the old drive's
 * wander (0.3″ σ) make stars 0.92″ across (FWHM), 2.2 pixels; diffraction,
 * 0.03″, does not show. No seeing: at 10 Pa and 40 K the air
 * bends light a thousandth as much as Earth's does (refractivity goes as
 * P/T), where turbulence adds about 1″.
 *
 * Throughput: aluminium mirror (0.88), corrector (0.85), V filter (0.85),
 * CCD (0.8 at 550 nm): 0.5, so a V = 0 star would give 4.7 × 10¹⁰ e⁻/s. Deep
 * and easily flooded: in 30 s a V = 24.5 star stands 5σ above the sky, and
 * one of V = 15.5 fills its brightest pixel; at V = 10 that takes 0.2 s.
 *
 * The mount knows where it points to about half an arcminute. The flat lamp
 * fills the wells to 40 % in 5 s.
 */
export const instrument: Instrument = {
  id: 'prime-focus',
  name: 'Prime-focus camera (4 m f/2.95)',
  aperture: 4,
  obstruction: 0.4,
  focalLength: 11.8,
  throughput: 0.5,
  filter: FILTER_V,
  opticalBlur: 0.25,
  pointingJitter: 0.3,
  pointingError: 0.009,
  rotationError: 0.3,
  detector: {
    nx: 1024,
    ny: 1024,
    pixelSize: 24e-6,
    readNoise: 4,
    gain: 2.5,
    bias: 1000,
    darkCurrent: 0.005,
    fullWell: 150000,
    prnu: 0.01,
    hotPixelFraction: 2e-4,
    vignetting: 0.08,
  },
  flatLampRate: 12000,
}
