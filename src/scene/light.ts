import { Color } from 'three'
import { game } from './game'

/**
 * Light units. The Sun's illuminance at distance d is 127,000 lux / d² (d in
 * AU): about 104 lux at 35 AU, a dim overcast day on Earth. It is always
 * drawn with intensity SUN_INTENSITY (the eye adapts to it), and every
 * other light is scaled by the same factor (luxToIntensity), so their
 * ratios to sunlight are real: a lit room (300 lux) is brighter than
 * daylight out here, and a headlamp outshines the Sun on nearby ground.
 */
export const SUN_INTENSITY = 3
export const SUN_LUX_1AU = 127000
/** The Sun's colour above the air: 5,772 K is a slightly warm white to eyes adapted to daylight. */
export const SUN_COLOR = new Color('#fff6ea')
/** Scene intensity per lux (for lights in lux or candela at 1 m). */
export const luxToIntensity = () => SUN_INTENSITY / game.sunLux
/**
 * Scene radiance for a luminance in nits (cd/m²), for things that glow. A
 * white diffuser under E lux has luminance E/π, and three.js draws it as
 * E·k/π (its Lambert BRDF is albedo/π), with k = luxToIntensity: so L nits
 * draw as L·k.
 */
export const nitsToRadiance = (nits: number) => nits * luxToIntensity()
/** Illuminance a lit room is designed for, lux (offices and control rooms: 300–500). */
export const INTERIOR_LUX = 300
/** Under the dome, with the work lights on: enough to walk and work by, lux. */
export const DOME_LUX = 40
