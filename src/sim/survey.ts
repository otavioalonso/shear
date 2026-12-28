import { Vector3 } from 'three'
import { DEG } from './astro/constants'
import { radecToVector, vectorToRadec } from './astro/frames'
import { toInertial, type Body } from './body'
import { SIM_DT } from './player'
import { PROGRAMME_ALTITUDE } from './programme'
import { PATCH, fromPlane, northOnPlane } from './sky/patch'
import { load, type Vec3 } from './vec'

/**
 * The great survey: the mosaic camera laid over a patch of the sky
 * (sky/patch.ts) field by field, each photographed through every filter.
 * It runs for months, on its own, whether time passes or is skipped, and can
 * be stopped and taken up again. In the world it is one record; world.ts
 * drives it. Its thousands of exposures are not jobs of their own.
 */
export interface Survey {
  id: string
  owner: string
  structureId: string
  instrumentId: string
  filters: string[]
  /** s, in each filter. */
  exposure: number
  /** Fields on a side of the square. */
  across: number
  /** Numbers of the fields taken, in the order they were taken. */
  done: number[]
  /** Is the telescope at work on it? */
  running: boolean
  /** The tick from which the next field can start; nothing to do before. */
  wake: number
}

/** Sizes on offer, fields on a side: 23, 93, 209, 372 and 755 square degrees. */
export const SURVEY_SIZES = [10, 20, 30, 40, 57] as const
/** deg: from one field to the next, the width of the mosaic camera with the gap in its middle, (2 × 2048 + 42) × 0.4195″ (content/instruments/mosaic.ts; a test holds the two together). */
export const FIELD_STEP = 0.4822
/** Share of a field that falls on a detector and not between them. */
export const FIELD_FILL = (2 * 2048) ** 2 / (2 * 2048 + 42) ** 2
/** s allowed for turning the telescope and dome to the next field: neighbours are a second away, the far side of the patch a quarter of a minute. */
export const SURVEY_SLEW = 20

/** Square degrees of a survey's fields. */
export const surveyArea = (fields: number) => fields * FIELD_STEP ** 2

/** Middle of a field on the patch's plane, rad. */
export const fieldPlace = (across: number, k: number): [number, number] =>
  [((k % across) - (across - 1) / 2) * FIELD_STEP * DEG, (Math.floor(k / across) - (across - 1) / 2) * FIELD_STEP * DEG]

/** Where to point for a field: ICRS deg, and the detector's position angle that lines it up with the others. */
export function fieldPointing(across: number, k: number): { ra: number, dec: number, rotation: number } {
  const u = fromPlane(...fieldPlace(across, k)), { ra, dec } = vectorToRadec(u)
  return { ra: ra / DEG, dec: dec / DEG, rotation: -northOnPlane(u) / DEG }
}

/** When each field is up: |H + ω t| < half, H at t = 0 (programme.ts, nextUp, has the reasoning). */
interface Rising { H: Float64Array, half: Float64Array }
const risings = new Map<string, Rising>()
function risingOf(body: Body, site: Readonly<Vec3>, across: number): Rising {
  const key = JSON.stringify([body.params.id, body.params.spin, site, across])
  const hit = risings.get(key)
  if (hit) return hit
  const up = toInertial(body, 0, load(site)).normalize(), need = Math.sin(PROGRAMME_ALTITUDE * DEG)
  const angle = (v: Vector3) => Math.atan2(-v.z, v.x)
  const n = across * across, H = new Float64Array(n), half = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const { ra, dec } = fieldPointing(across, k), g = radecToVector(ra * DEG, dec * DEG).applyMatrix3(body.icrsToInertial)
    const A = up.y * g.y, B = Math.hypot(up.x, up.z) * Math.hypot(g.x, g.z)
    H[k] = angle(up) - angle(g)
    half[k] = A - B >= need ? Infinity : A + B <= need ? -Infinity : Math.acos((need - A) / B)
  }
  const out = { H, half }
  if (risings.size > 8) risings.clear()
  risings.set(key, out)
  return out
}

const TAU = 2 * Math.PI

/** Share of the time that a survey's fields are up, on average. */
export function shareUp(body: Body, site: Readonly<Vec3>, across: number): number {
  const { half } = risingOf(body, site, across)
  return half.reduce((s, h) => s + Math.max(0, Math.min(1, h / Math.PI)), 0) / half.length
}

/**
 * The next field, and the tick it can start, once the telescope is free: of
 * those not done that stay up long enough, the one that will set first; if
 * none is up, the first to rise. Null when all are done (or never rise).
 */
export function nextField(body: Body, site: Readonly<Vec3>, s: Survey, taken: ReadonlySet<number>, freeTick: number, seconds: number): { field: number, tick: number } | null {
  const { H, half } = risingOf(body, site, s.across), period = body.params.spin.period
  const span = (seconds / period) * TAU, turned = ((freeTick * SIM_DT) / period) * TAU
  let now = -1, left = Infinity, later = -1, wait = Infinity
  for (let k = 0; k < H.length; k++) {
    if (taken.has(k) || 2 * half[k] <= span) continue
    if (half[k] === Infinity) { if (now < 0) now = k; continue }
    let h = (H[k] + turned) % TAU
    if (h > Math.PI) h -= TAU; else if (h < -Math.PI) h += TAU
    if (h >= -half[k] && h + span <= half[k]) {
      if (half[k] - h < left) { left = half[k] - h; now = k }
    } else {
      const q = (((-half[k] - h) % TAU) + TAU) % TAU
      if (q < wait) { wait = q; later = k }
    }
  }
  if (now >= 0) return { field: now, tick: freeTick }
  return later >= 0 ? { field: later, tick: freeTick + Math.ceil(((wait / TAU) * period) / SIM_DT) + 1 } : null
}

/** What the patch is called on the consoles. */
export const SURVEY_NAME = `the ${PATCH.name} survey`
