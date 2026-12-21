import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { corotatingVelocity, toBodyFixed, toInertial } from './body'
import { DERELICT_ID } from './derelict'
import { HOME, newHomeWorld } from './home'
import { FIXTURE_REACH, toFixed, toLocal, type Building } from './observatory'
import { PLAYER_PARAMS } from './player'
import { applyCommand, isIndoors, stepWorld, worldTime, type WorldState } from './world'
import { load, store, type Vec3 } from './vec'

const fresh = () => {
  const w = newHomeWorld('me')
  return { w, b: w.structures[DERELICT_ID].building! }
}
const floorOf = (b: Building) => b.interior.c[1] - b.interior.h[1]

/** Put the player at a local position of the building, at rest relative to the ground. */
function place(w: WorldState, b: Building, local: Vec3) {
  const me = w.players.me
  const p = toInertial(HOME, worldTime(w), toFixed(b, local))
  store(p, me.pos)
  store(corotatingVelocity(HOME, p), me.vel)
  me.grounded = false
}
const localOf = (w: WorldState, b: Building) =>
  toLocal(b, toBodyFixed(HOME, worldTime(w), load(w.players.me.pos)))
/** An inertial heading along a local horizontal axis. */
const along = (w: WorldState, b: Building, axis: 'x' | 'z', sign: number): Vec3 =>
  toInertial(HOME, worldTime(w), load(b[axis]).multiplyScalar(sign)).toArray() as Vec3
const walk = (w: WorldState, heading: Vec3, seconds: number) => {
  for (let i = 0; i < seconds * 120; i++) stepWorld(w, { me: { forward: 1, heading } })
}

describe('the control building', () => {
  it('has a floor you stand on: dropped inside, you land and stay put', () => {
    const { w, b } = fresh()
    const [cx, , cz] = b.interior.c
    place(w, b, [cx, floorOf(b) + 3, cz])
    for (let i = 0; i < 4 * 120; i++) stepWorld(w)
    const landed = localOf(w, b).clone()
    for (let i = 0; i < 10 * 120; i++) stepWorld(w)
    const l = localOf(w, b)
    expect(w.players.me.grounded).toBe(true)
    expect(l.y - floorOf(b)).toBeCloseTo(PLAYER_PARAMS.radius, 2)
    // The fall itself drifts a few centimetres: the world spins fast enough
    // (ω²r ≈ 0.037 m/s², 6 % of g) that a plumb line hangs about 1° off the
    // radial at this latitude, and the floor is level with the radial.
    expect(Math.hypot(l.x - cx, l.z - cz)).toBeLessThan(0.06)
    // Once down, traction holds you.
    expect(l.distanceTo(landed)).toBeLessThan(0.002)
    expect(isIndoors(w, w.structures[DERELICT_ID], 'me')).toBe(true)
  })

  it('has walls: walking into one, you stop a body radius from it', () => {
    const { w, b } = fresh()
    const [cx, , cz] = b.interior.c
    place(w, b, [cx + 2, floorOf(b) + 1, cz])
    walk(w, along(w, b, 'x', 1), 6) // east, 10 m to the wall: 2 s at 5 m/s, then pressing on
    const l = localOf(w, b)
    const wall = cx + b.interior.h[0]
    expect(l.x).toBeLessThanOrEqual(wall - PLAYER_PARAMS.radius + 1e-6)
    expect(l.x).toBeGreaterThan(wall - PLAYER_PARAMS.radius - 0.05)
    expect(w.players.me.grounded).toBe(true)
  })

  it('has a door and steps: you can walk out and down to the ground', () => {
    const { w, b } = fresh()
    const [cx, , cz] = b.interior.c
    place(w, b, [cx, floorOf(b) + 1, cz])
    walk(w, along(w, b, 'z', 1), 8) // out through the door (+z), 40 m
    const l = localOf(w, b)
    expect(l.z).toBeGreaterThan(cz + b.interior.h[2] + 8)
    expect(isIndoors(w, w.structures[DERELICT_ID], 'me')).toBe(false)
    // Back on the terrain: the centre one radius above it.
    const me = toBodyFixed(HOME, worldTime(w), load(w.players.me.pos))
    expect(me.length() - HOME.terrain.radiusAt(me.x, me.y, me.z)).toBeCloseTo(PLAYER_PARAMS.radius, 1)
  })

  it('stays dark until its owner throws the breaker', () => {
    const { w, b } = fresh()
    const power = () => applyCommand(w, { type: 'power', player: 'me', structureId: DERELICT_ID })
    const breaker = b.fixtures.find(f => f.kind === 'breaker')!
    const at = new Vector3(...breaker.p).addScaledVector(new Vector3(...breaker.facing), 1.2)
    place(w, b, [at.x, floorOf(b) + 1, at.z])
    expect(power()).toEqual({ ok: false, error: 'not yours' })
    w.structures[DERELICT_ID].owner = 'me'
    expect(power()).toEqual({ ok: true })
    expect(b.powered).toBe(true)
    place(w, b, [b.interior.c[0], floorOf(b) + 1, 0])
    b.powered = false
    expect(power()).toEqual({ ok: false, error: 'too far from the breaker' })
    expect(FIXTURE_REACH).toBeGreaterThan(1.2)
  })
})
