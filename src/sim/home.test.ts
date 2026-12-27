import { describe, it, expect } from 'vitest'
import { HOME, HOME_PARAMS, morningSite } from './home'
import { createTerrain, sunlightOn } from './terrain'
import { surfaceGravityOf, toBodyFixed } from './body'
import { sunDirection } from './astro/sun'
import {
  airmass, nitrogenVaporPressure, retainsGas, scaleHeight, surfacePressure, thermalSpeed,
} from './atmosphere'
import { helioPosition } from './astro/heliocentric'
import { AU } from './astro/constants'

const atm = HOME_PARAMS.atmosphere!
const g = surfaceGravityOf(HOME)
const vEsc = Math.sqrt((2 * HOME.mu) / HOME.radius)

describe('the home world', () => {
  it('has the gravity and escape speed of a Pluto-class body', () => {
    expect(g).toBeGreaterThan(0.5)
    expect(g).toBeLessThan(0.7) // Pluto: 0.62 m/s²
    expect(vEsc).toBeGreaterThan(1050)
    expect(vEsc).toBeLessThan(1250) // Pluto: 1.21 km/s
  })

  it('nitrogen ice vapour pressure matches Pluto at 37 K and gives about 10 Pa at 40.5 K', () => {
    expect(nitrogenVaporPressure(37)).toBeGreaterThan(0.5)
    expect(nitrogenVaporPressure(37)).toBeLessThan(2) // New Horizons: about 1 Pa
    expect(nitrogenVaporPressure(63.15)).toBeCloseTo(12520, -1) // the triple point
    expect(surfacePressure(atm)).toBeGreaterThan(7)
    expect(surfacePressure(atm)).toBeLessThan(14)
  })

  it('keeps its nitrogen (Jeans escape) but would not keep hydrogen', () => {
    expect(retainsGas(vEsc, atm.temperature, 28)).toBe(true)
    expect(retainsGas(vEsc, atm.temperature, 2)).toBe(false)
    expect(thermalSpeed(atm.temperature, 28)).toBeCloseTo(Math.sqrt((3 * 1.380649e-23 * 40.5) / (28 * 1.66053907e-27)), 6)
  })

  it('has a scale height of about kT/mg ≈ 20 km', () => {
    const H = scaleHeight(atm, g)
    expect(H).toBeGreaterThan(18000)
    expect(H).toBeLessThan(23000)
  })

  it('airmass is 1 at the zenith and about sqrt(2R/H) at the horizon', () => {
    const H = 20000
    expect(airmass(Math.PI / 2, HOME.radius, H)).toBeCloseTo(1, 9)
    expect(airmass(0, HOME.radius, H)).toBeCloseTo(Math.sqrt(2 * HOME.radius / H + 1), 9)
  })

  it('orbits in the Kuiper belt', () => {
    const r = helioPosition(HOME_PARAMS.orbit!, 2461041.5).length() / AU
    expect(r).toBeGreaterThan(34.6 * (1 - 0.09) - 1e-9)
    expect(r).toBeLessThan(34.6 * (1 + 0.09) + 1e-9)
  })

  it('has volatile ices where the physics puts them: nitrogen low, methane high', () => {
    const t = HOME.terrain
    let lowN2 = 0, lowN = 0, highCH4 = 0, highN = 0
    for (let i = 0; i < 4000; i++) {
      const z = -1 + (2 * (i + 0.5)) / 4000, phi = i * 2.399963, s = Math.sqrt(1 - z * z)
      const x = s * Math.cos(phi), y = z, w = s * Math.sin(phi)
      const h = t.radiusAt(x, y, w) - HOME.radius
      const c = t.compositionAt(x, y, w)!
      expect(c.tholin + c.nitrogen + c.methane + c.water).toBeCloseTo(1, 9)
      if (h < -1500) { lowN2 += c.nitrogen; lowN++ }
      if (h > 2500) { highCH4 += c.methane; highN++ }
    }
    if (lowN) expect(lowN2 / lowN).toBeGreaterThan(0.8)
    if (highN) expect(highCH4 / highN).toBeGreaterThan(0.6)
    expect(lowN + highN).toBeGreaterThan(0)
  })
})

describe('the ices of the home world', () => {
  const t = HOME.terrain
  const sample = (n: number, fn: (x: number, y: number, z: number) => void) => {
    for (let i = 0; i < n; i++) { const y = -1 + (2 * i + 1) / n, a = i * 2.399963, s = Math.sqrt(1 - y * y); fn(s * Math.cos(a), y, s * Math.sin(a)) }
  }

  it('nitrogen lies level: nothing is lower than its surface, and where it lies the ground is that surface', () => {
    let ice = 0, n = 0
    sample(6000, (x, y, z) => {
      const h = t.radiusAt(x, y, z) - HOME.radius, level = t.iceLevelAt(x, y, z)
      expect(h).toBeGreaterThan(level - 1e-6)
      n++
      if (t.compositionAt(x, y, z)!.nitrogen > 0.9) { ice++; expect(h - level).toBeLessThan(1.5) }
      if (h > level + 5) expect(t.compositionAt(x, y, z)!.nitrogen).toBe(0)
    })
    expect(ice / n).toBeGreaterThan(0.05) // Sputnik Planitia: 5 % of Pluto; nitrogen-rich ground altogether some 20 %
    expect(ice / n).toBeLessThan(0.2)
  })

  it('its surface slopes no more than a few hundredths of a degree', () => {
    let most = 0
    sample(500, (x, y, z) => {
      const d = 1000 / HOME.radius, k = 1 / Math.hypot(x, y + d, z)
      most = Math.max(most, Math.abs(t.iceLevelAt(x * k, (y + d) * k, z * k) - t.iceLevelAt(x, y, z)) / 1000)
    })
    expect(most).toBeGreaterThan(0)
    expect(Math.atan(most) * 180 / Math.PI).toBeLessThan(0.06)
  })

  it('a slope collects the sunlight of the latitude its normal points at (equinox)', () => {
    // Check against the integral over the day itself, for slopes that hide no part of it below their own horizon.
    const day = (n: [number, number, number]) => {
      let s = 0
      for (let i = 0; i < 3600; i++) { const h = (i / 3600) * 2 * Math.PI; s += Math.max(0, n[0] * Math.cos(h) + n[2] * Math.sin(h)) }
      return s / 3600
    }
    for (const lat of [0, 17, 50]) for (const tilt of [-30, 0, 30]) {
      const a = (lat * Math.PI) / 180, b = ((lat + tilt) * Math.PI) / 180
      const level: [number, number, number] = [Math.cos(a), Math.sin(a), 0], slope: [number, number, number] = [Math.cos(b), Math.sin(b), 0]
      expect(sunlightOn(slope[0], slope[2], level[1])).toBeCloseTo(day(slope) / day(level), 3)
    }
    // Facing east or west at the equator, a slope loses in the afternoon what it gains in the morning.
    expect(sunlightOn(Math.cos(0.5), Math.sin(0.5), 0)).toBeCloseTo(1, 12)
  })

  it('methane frost reaches lower where the Sun is weak, and never the reverse', () => {
    let lower = 0
    sample(3000, (x, y, z) => {
      const lit = t.compositionAt(x, y, z, 1300, 1)!, shaded = t.compositionAt(x, y, z, 1300, 0.6)!
      if (Math.abs(y) < 0.3) { expect(shaded.methane).toBeGreaterThanOrEqual(lit.methane - 1e-9); if (shaded.methane > lit.methane + 0.5) lower++ }
    })
    expect(lower).toBeGreaterThan(200)
  })
})

describe('terrain filtered to a mesh spacing', () => {
  it('drops only octaves finer than the spacing, changing heights by at most their amplitude', () => {
    // The large-scale ground alone; the relief at the scale of a walk filters itself the same way.
    const p = { ...HOME_PARAMS.terrain, relief: undefined }
    const t = createTerrain(HOME.radius, p)
    for (const res of [10, 1000, 30000]) {
      // Dropped fbm octaves have wavelength R/f < res; their amplitudes sum to below roughness·gain^k/(1−gain)
      // with f0·lacunarity^k the first dropped frequency. Ridge octaves likewise, with their own amplitude.
      const kf = Math.floor(Math.log2(HOME.radius / (p.baseFrequency! * res))) + 1
      const km = Math.floor(Math.log2(HOME.radius / (p.mountains!.baseFrequency * res))) + 1
      const bound = p.roughness * p.gain ** kf / (1 - p.gain) + p.mountains!.amplitude * p.mountains!.gain ** km / (1 - p.mountains!.gain)
      let maxDiff = 0
      for (let i = 0; i < 200; i++) {
        const x = Math.cos(i * 2.39996), z = Math.sin(i * 2.39996), y = (i / 100) - 1
        maxDiff = Math.max(maxDiff, Math.abs(t.radiusAt(x, y, z, res) - t.radiusAt(x, y, z)))
      }
      expect(maxDiff).toBeLessThanOrEqual(bound + 1e-6)
      if (res === 30000) expect(maxDiff).toBeGreaterThan(1) // it does filter something
    }
  })
})

describe('where a new player wakes', () => {
  it('is in the morning: the Sun 30° up and climbing', () => {
    const epochJD = 2461041.5 // any epoch
    for (const t of [0, 5000, 2e7]) {
      const site = morningSite(HOME, epochJD, t, 30)
      expect(site.length()).toBeCloseTo(1, 12)
      const alt = (tt: number) => {
        const sun = toBodyFixed(HOME, tt, sunDirection(HOME, epochJD, tt).direction)
        return Math.asin(sun.dot(site)) * 180 / Math.PI
      }
      expect(alt(t)).toBeCloseTo(30, 6)
      expect(alt(t + 1800)).toBeGreaterThan(alt(t))
    }
  })
})
