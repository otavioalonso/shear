import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { getBody, muFromDensity, toBodyFixed, toInertial, type BodyParams } from './body'
import { BEACON, DERELICT_ID, beaconSignal, knifeEdgeLoss } from './derelict'
import { HOME, newHomeWorld } from './home'
import { withOptics, defocusSigma } from './optics/condition'
import { ARCSEC } from './astro/constants'
import { OBSERVATORY, toFixed } from './observatory'
import { applyCommand, NOBODY, worldTime, type WorldState } from './world'
import { load, store } from './vec'

/** A perfectly smooth sphere the size of the home world. */
const SMOOTH: BodyParams = {
  id: 'smooth', radius: 1.1e6, mu: muFromDensity(1.1e6, 2000),
  terrain: { seed: 's', roughness: 0, octaves: 1, lacunarity: 2, gain: 0.5 },
  spin: { period: 1e5, phase0: 0, poleRa: 0, poleDec: 90 },
}
const smooth = getBody(SMOOTH)

/** A body-fixed point `h` metres above the smooth sphere, `s` metres along the surface from (0, 0, R). */
const at = (s: number, h: number) => new Vector3(Math.sin(s / 1.1e6), 0, Math.cos(s / 1.1e6)).multiplyScalar(1.1e6 + h)

describe('the abandoned telescope', () => {
  const world = newHomeWorld('me')
  const derelict = world.structures[DERELICT_ID]
  const me = () => toBodyFixed(HOME, worldTime(world), load(world.players.me.pos))

  it('waits, unclaimed, a walk of a few minutes away, the same for everyone on a server', () => {
    expect(derelict.owner).toBe(NOBODY)
    const d = load(derelict.site).distanceTo(me())
    expect(d).toBeGreaterThan(800)
    expect(d).toBeLessThan(2500)
    expect(newHomeWorld('other').structures[DERELICT_ID]).toEqual(derelict)
    expect(newHomeWorld('me', { seed: 'another universe', epochJD: world.universe.epochJD }).structures[DERELICT_ID].site)
      .not.toEqual(derelict.site)
  })

  it('is dusty and out of focus', () => {
    const c = derelict.condition!
    expect(c.dust).toBeGreaterThanOrEqual(0.3)
    expect(Math.abs(c.focuser - c.bestFocus)).toBeGreaterThanOrEqual(0.039)
  })

  it('can be claimed, cleaned and focused only from close by, and only by its owner', () => {
    const w: WorldState = structuredClone(world)
    const claim = (player: string) => applyCommand(w, { type: 'claim', player, structureId: DERELICT_ID })
    expect(claim('me')).toEqual({ ok: false, error: 'too far away' })
    // Walk over (teleport): to the door, which is enough to claim the place, then up to the telescope.
    const b = w.structures[DERELICT_ID].building!
    const go = (x: number, y: number, z: number) =>
      store(toInertial(HOME, worldTime(w), toFixed(b, [x, b.rooms[0].y0 + y, z])), w.players.me.pos)
    go(0, 1, 18)
    expect(claim('me').ok).toBe(true)
    expect(claim('me')).toEqual({ ok: false, error: 'already claimed' })
    expect(applyCommand(w, { type: 'clean', player: 'me', structureId: DERELICT_ID })).toEqual({ ok: false, error: 'too far away' })
    go(6, OBSERVATORY.observing + 1, 0)
    b.powered = true

    expect(applyCommand(w, { type: 'focus', player: 'me', structureId: DERELICT_ID, position: 99 }).ok).toBe(false)
    expect(applyCommand(w, { type: 'focus', player: 'me', structureId: DERELICT_ID, position: 12.5 }).ok).toBe(true)
    expect(w.structures[DERELICT_ID].condition!.focuser).toBe(12.5)

    // An exposure records the optics as they were; cleaning later does not change it.
    const request = { frame: 'bias' as const, exposure: 0, ra: 0, dec: 0, rotation: 0 }
    expect(applyCommand(w, { type: 'observe', player: 'me', id: 'j1', structureId: DERELICT_ID, request }).ok).toBe(true)
    const dust = w.structures[DERELICT_ID].condition!.dust
    w.tick += 1
    expect(applyCommand(w, { type: 'clean', player: 'me', structureId: DERELICT_ID }).ok).toBe(true)
    expect(w.structures[DERELICT_ID].condition!.dust).toBe(0)
    expect(w.jobs.j1.optics).toEqual({ dust, focuser: 12.5, defocus: (12.5 - derelict.condition!.bestFocus) * 1e-3 })
  })
})

describe('dirty, defocused optics', () => {
  const inst = { aperture: 0.025, focalLength: 0.05, throughput: 0.6, opticalBlur: 20 } as Parameters<typeof withOptics>[0]

  it('defocus spreads a star into a disc of diameter δ/N; its Gaussian stand-in has σ = δ/4N', () => {
    // f/2, 80 µm out: a 40 µm disc, σ = 10 µm on the detector = 10e-6/0.05 rad.
    expect(defocusSigma(inst, 80e-6)).toBeCloseTo(10e-6 / 0.05 / ARCSEC, 9)
    expect(defocusSigma(inst, -80e-6)).toBe(defocusSigma(inst, 80e-6))
  })

  it('dust blocks its share of the light; blurs add in quadrature', () => {
    const w = withOptics(inst, { dust: 0.4, defocus: 80e-6, focuser: 0 })
    expect(w.throughput).toBeCloseTo(0.36, 12)
    expect(w.opticalBlur).toBeCloseTo(Math.hypot(20, defocusSigma(inst, 80e-6)), 12)
  })
})

describe('the beacon', () => {
  const lambda = 299792458 / BEACON.frequency

  it('loses 6 dB to a ridge grazing the line of sight, none when it is well clear (ITU-R P.526)', () => {
    expect(knifeEdgeLoss(0)).toBeCloseTo(6.03, 1)
    expect(knifeEdgeLoss(-1)).toBe(0)
    expect(knifeEdgeLoss(1)).toBeCloseTo(13.9, 0)
  })

  it('follows the Friis equation in clear line of sight: 6 dB weaker each time the distance doubles', () => {
    // Antennas 100 m up: the ground is far outside the first Fresnel zone.
    const tx = at(0, 100 - BEACON.height)
    const near = beaconSignal(smooth, tx, at(1000, 100))
    const far = beaconSignal(smooth, tx, at(2000, 100))
    expect(near.terrainLoss).toBe(0)
    const friis = 10 * Math.log10(BEACON.power * 1000) - 20 * Math.log10((4 * Math.PI * near.distance) / lambda)
    expect(near.dbm).toBeCloseTo(friis, 9)
    expect(near.dbm - far.dbm).toBeCloseTo(20 * Math.log10(far.distance / near.distance), 9)
    expect(near.dbm - far.dbm).toBeCloseTo(6.02, 1)
  })

  it('fades behind the curve of the world', () => {
    // 10 km apart, the beacon 14 m up and you 2 m: the ground bulges d²/8R ≈ 11 m
    // between them, 3.4 m above the line of sight midway, where the first Fresnel
    // zone's radius is 43 m: v ≈ 0.11, J ≈ 7.0 dB; a little more nearer you, where the line is lower.
    expect(beaconSignal(smooth, at(0, 0), at(10000, 2)).terrainLoss).toBeCloseTo(7.3, 0)
    // 40 km: a 180 m bulge, v ≈ 3, J ≈ 22 dB.
    expect(beaconSignal(smooth, at(0, 0), at(40000, 2)).terrainLoss).toBeGreaterThan(20)
  })
})
