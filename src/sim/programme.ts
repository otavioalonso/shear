import { Vector3 } from 'three'
import { DEG } from './astro/constants'
import { radecToVector } from './astro/frames'
import { sunDirection } from './astro/sun'
import { toInertial, type Body } from './body'
import { SIM_DT } from './player'
import { load, type Vec3 } from './vec'

/**
 * Observing programmes: a telescope working through a list of targets on its
 * own, coming back to each again and again, as robotic telescopes watch
 * variable stars. A programme is plain data in the world; world.ts starts
 * its exposures when their time comes, whether time runs or is skipped.
 */
export interface ProgrammeTarget {
  name: string
  ra: number         // deg, ICRS
  dec: number        // deg
  exposure: number   // s
}

export interface Programme {
  id: string
  owner: string
  structureId: string
  /** `done`: exposures started so far; `next`: the tick from which the next one is due. */
  targets: (ProgrammeTarget & { done: number, next: number })[]
  /** Exposures wanted of each target. */
  visits: number
  /** Time from one visit of a target to its next, s (longer if the target is down then). */
  interval: number
  /** The tick at which the next exposure can start; nothing to do before. */
  wake: number
}

export const MAX_TARGETS = 20
export const MAX_VISITS = 100
/** Programmes wait until a target stands this high, deg. */
export const PROGRAMME_ALTITUDE = 15
/** No telescope points closer to the Sun than this, deg. */
export const SUN_AVOIDANCE = 30
/** Time allowed for the turn to a target, s: half a turn of the dome takes 90. */
const SLEW_ALLOWANCE = 120

/**
 * Seconds from a target's k-th visit to the next: between half and one and a
 * half times the interval, evenly spread (steps of the golden ratio), the
 * interval on average. Visits evenly spaced cannot tell a period from its
 * aliases, 1/P ± 1/interval; uneven ones can, which is why the Hubble Key
 * Project spaced its Cepheid visits unevenly (Madore & Freedman 2005, ApJ
 * 630, 1054).
 */
export const gapAfter = (interval: number, k: number) => interval * (0.5 + ((k * 0.6180339887498949) % 1))

/** Is an ICRS direction (deg) at least SUN_AVOIDANCE from the Sun at time t? */
export function clearOfSun(body: Body, epochJD: number, t: number, ra: number, dec: number): boolean {
  if (!body.params.orbit) return true
  const target = radecToVector(ra * DEG, dec * DEG).applyMatrix3(body.icrsToInertial)
  return Math.acos(Math.min(1, sunDirection(body, epochJD, t).direction.dot(target))) / DEG >= SUN_AVOIDANCE
}

/**
 * The first time at or after t when a target is above `altitude` (deg) at a
 * body-fixed site and stays there for `seconds`; null if it never is.
 *
 * The site turns about the body's pole (+Y): with the target at angle δ
 * from the equator of the spin, the site at latitude λ and H the angle
 * between their meridians, sin(alt) = sin λ sin δ + cos λ cos δ cos H, and H
 * grows by a turn a day. So the target is up while |H| < H₀.
 */
export function nextUp(body: Body, site: Readonly<Vec3>, ra: number, dec: number, t: number, seconds: number, altitude = PROGRAMME_ALTITUDE): number | null {
  const target = radecToVector(ra * DEG, dec * DEG).applyMatrix3(body.icrsToInertial)
  const up = toInertial(body, t, load(site)).normalize()
  const A = up.y * target.y
  const B = Math.hypot(up.x, up.z) * Math.hypot(target.x, target.z)
  const need = Math.sin(altitude * DEG)
  if (A - B >= need) return t // it never sets
  if (A + B <= need) return null
  const H0 = Math.acos((need - A) / B)
  // The site's angle about +Y grows with time (toInertial turns by +W about +Y).
  const angle = (v: Vector3) => Math.atan2(-v.z, v.x)
  const TAU = 2 * Math.PI
  const H = Math.atan2(Math.sin(angle(up) - angle(target)), Math.cos(angle(up) - angle(target)))
  const period = body.params.spin.period
  const span = (seconds / period) * TAU
  if (span >= 2 * H0) return null
  if (Math.abs(H) <= H0 && H + span <= H0) return t
  // A hair past the moment it rises, so that rounding does not leave it just below.
  return t + ((((-H0 - H) % TAU) + TAU) % TAU) / TAU * period + SIM_DT
}

/** The programme's next exposure, and the tick it can start, given when the telescope is free; null when all are done (or can no longer be). */
export function nextVisit(body: Body, site: Readonly<Vec3>, epochJD: number, p: Programme, freeTick: number): { target: number, tick: number } | null {
  let best: { target: number, tick: number } | null = null
  p.targets.forEach((g, k) => {
    if (g.done >= p.visits) return
    const from = Math.max(freeTick, g.next)
    if (best && from >= best.tick) return
    const t = nextUp(body, site, g.ra, g.dec, from * SIM_DT, g.exposure + SLEW_ALLOWANCE)
    if (t === null || !clearOfSun(body, epochJD, t, g.ra, g.dec)) return
    const tick = t === from * SIM_DT ? from : Math.ceil(t / SIM_DT)
    if (!best || tick < best.tick) best = { target: k, tick }
  })
  return best
}
