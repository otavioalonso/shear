import { Vector3 } from 'three'
import { DEG } from './astro/constants'
import { radecToVector } from './astro/frames'
import { toBodyFixed, type Body } from './body'
import type { Building } from './observatory'
import { load, type Vec3 } from './vec'
import type { Job } from './world'

/**
 * Where a telescope in a dome points, and its dome with it: a pure function
 * of its exposures and the time, so everyone sees (and can fly through) the
 * slit in the same place.
 *
 * To start a science frame the telescope and the dome first turn to the
 * target, both at up to SLEW_RATE, each arriving in its own time; the
 * exposure starts when both are there. Then they follow the target as the
 * sky turns, and when it ends they stop where they are.
 */

/** Dome and telescope turn at up to 2° a second, as large domes do. (Starting and stopping, a few s, is left out.) */
export const SLEW_RATE = 2 * DEG
/** Where a telescope nobody has used yet points: well up, a little off the door. */
const REST = { alt: 58 * DEG, az: 0.7 }

/** The turn before an exposure: from where (local unit vector), and how long, s. */
export interface Slew { from: Vec3, seconds: number }

export interface Pointing {
  /** The telescope's direction, local unit vector. */
  dir: Vec3
  /** The azimuth the slit faces, rad. */
  slit: number
  state: 'idle' | 'slewing' | 'tracking'
}

const fromAltAz = (alt: number, az: number): Vec3 =>
  [Math.cos(alt) * Math.sin(az), Math.sin(alt), Math.cos(alt) * Math.cos(az)]
const altOf = (d: Readonly<Vec3>) => Math.asin(Math.max(-1, Math.min(1, d[1])))
const azOf = (d: Readonly<Vec3>) => Math.atan2(d[0], d[2])
/** The shorter way round from a to b, rad. */
const turn = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))

/** An ICRS direction (deg) as a local unit vector of the building at time t. */
export function localDirection(body: Body, b: Building, ra: number, dec: number, t: number): Vec3 {
  const v = toBodyFixed(body, t, radecToVector(ra * DEG, dec * DEG).applyMatrix3(body.icrsToInertial))
  const e = new Vector3()
  return [v.dot(load(b.x, e)), v.dot(load(b.y, e)), v.dot(load(b.z, e))]
}

/** Seconds to turn from one direction to another. */
export const slewTime = (from: Readonly<Vec3>, to: Readonly<Vec3>) =>
  Math.max(Math.abs(altOf(to) - altOf(from)), Math.abs(turn(azOf(from), azOf(to)))) / SLEW_RATE

/** The turn needed before observing (ra, dec) from `from`, starting at time t: the target moves meanwhile. */
export function planSlew(body: Body, b: Building, from: Vec3, ra: number, dec: number, t: number): Slew {
  let seconds = 0
  for (let i = 0; i < 3; i++) seconds = slewTime(from, localDirection(body, b, ra, dec, t + seconds))
  return { from, seconds }
}

/** Where the telescope and its dome point at time t, given its exposures. */
export function pointingAt(body: Body, b: Building, jobs: readonly Job[], t: number, dt: number): Pointing {
  let last: Job | null = null
  for (const j of jobs) if (j.slew && (!last || j.startTick > last.startTick)) last = j
  if (!last) return { dir: fromAltAz(REST.alt, REST.az), slit: REST.az, state: 'idle' }
  const { ra, dec } = last.request
  const start = last.startTick * dt, end = last.endTick * dt
  if (t < start) {
    const { from, seconds } = last.slew!
    const to = localDirection(body, b, ra, dec, start)
    const done = SLEW_RATE * Math.max(0, seconds - (start - t))
    const step = (d: number) => Math.sign(d) * Math.min(Math.abs(d), done)
    const az = azOf(from) + step(turn(azOf(from), azOf(to)))
    return { dir: fromAltAz(altOf(from) + step(altOf(to) - altOf(from)), az), slit: az, state: 'slewing' }
  }
  const dir = localDirection(body, b, ra, dec, Math.min(t, end))
  return { dir, slit: azOf(dir), state: t < end ? 'tracking' : 'idle' }
}
