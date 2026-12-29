import { Vector3 } from 'three'
import type { Body } from './body'
import { load, type Vec3 } from './vec'

/**
 * Buildings as plain data: a local frame on the body and a list of solids
 * in it (boxes, curved walls and floors, a dome), plus fixtures (points
 * where things are: the breaker panel, consoles, screens, the telescope).
 * Players collide with the solids (solids.ts, player.ts), the view draws
 * them (scene/Building.tsx), and the same data is in every copy of the world.
 *
 * Angles in a building are azimuths about its vertical axis, from +z (the
 * door) towards +x: the direction at azimuth a is (sin a, 0, cos a).
 */
export interface Building {
  /** Which design it is built to; absent: the great observatory. 'ice': no building at all, a block of clear ice (ice-shaft.ts). */
  plan?: 'small' | 'ice'
  /** Origin of the local frame, body-fixed, m. */
  origin: Vec3
  /** Local axes, body-fixed unit vectors: x and z horizontal, y up. */
  x: Vec3
  y: Vec3
  z: Vec3
  boxes: Box[]
  rings: Ring[]
  /** A dome that turns, with its slit (its azimuth now: mount.ts). */
  dome?: Dome
  /** The telescope's equatorial mount: where its axes cross, and the pole its polar axis points at (local). */
  mount?: { pivot: Vec3, pole: Vec3 }
  fixtures: Fixture[]
  /** The spaces inside, round about the building's axis: for lighting, and for knowing who is where (not solid). */
  rooms: Room[]
  /** Lights, screens and the dome's motors work. */
  powered: boolean
}

export type Part = 'foundation' | 'floor' | 'wall' | 'glass' | 'step' | 'desk' | 'rack' | 'pier' | 'pedestal' | 'catwalk' | 'rail' | 'crate' | 'ice'

export interface Box {
  c: Vec3        // centre, local, m
  h: Vec3        // half sizes, m
  yaw?: number   // rad: its own z axis points at this azimuth (0 if absent)
  part: Part
}

/** Part of an upright hollow cylinder about the building's axis: a curved wall, a round floor, a stair. */
export interface Ring {
  r0: number     // inner and outer radius, m
  r1: number
  y0: number     // bottom and top, m
  y1: number
  a0?: number    // from azimuth a0 to a1 > a0, rad; all the way round if absent
  a1?: number
  part: Part
}

/** A hemispherical shell with a slit, open from `sill` above its base to `back` beyond the zenith. */
export interface Dome {
  y: number      // height of its centre (the top of the wall it turns on), m
  r0: number     // inner and outer radius, m
  r1: number
  slit: number   // half width of the slit, m
  sill: number   // m
  back: number   // m
}

export interface Room { id: 'control' | 'dome', r: number, y0: number, y1: number }

export interface Fixture {
  id: string
  kind: 'breaker' | 'console' | 'wall-screen' | 'lamp' | 'floodlight' | 'telescope' | 'antenna'
  p: Vec3     // position, local, m
  /** Direction it faces (local unit vector). */
  facing: Vec3
}

/** How close to a fixture a hand can reach it, m (from the player's centre, 1 m above the floor). */
export const FIXTURE_REACH = 3
/** How close to the foot of the telescope you must be to work on it: on the observing floor, not the room below. */
export const TELESCOPE_REACH = 8

/**
 * The observatory's proportions follow the 4-metre telescopes of the 1970s,
 * the Mayall at Kitt Peak and the Blanco at Cerro Tololo: a white dome some
 * 33 m across on a round tower, the telescope on its own pier down the
 * middle, untouched by the building, so footsteps do not shake it. Theirs
 * stand taller (the Mayall about 57 m) to look out above the turbulent air
 * near the ground; there is hardly any air here (about 10 Pa), so this one
 * is only as tall as the telescope and the room under it need, about 30 m.
 */
export const OBSERVATORY = {
  inner: 16.5, outer: 17,       // m, the round wall
  ceiling: 6.5,                 // m above the ground floor: the control room
  observing: 7,                 // m: the observing floor, where the telescope stands
  spring: 14,                   // m: where the dome begins, level with the telescope's axes
  pier: 3.4,                    // m, radius
}
/**
 * The small dome beside it: a round room with a 0.9-metre telescope on a
 * pier in the middle, like the domes of the 0.9 m telescopes that stand by
 * the 4-metres at Kitt Peak and Cerro Tololo. The observer works in the same
 * room as the telescope.
 */
export const SMALL_DOME = {
  inner: 4.4, outer: 4.6,       // m, the round wall
  spring: 3.2,                  // m above the floor: where the dome begins
  pivot: 3.5,                   // m above the floor: where the telescope's axes cross
  pier: 0.5,                    // m, radius
}
/** A block of ice with a shaft down it (ice-shaft.ts), m: half its width, its height, half the width of the shaft. */
export const ICE_BLOCK = { half: 5, outer: 7.1, height: 8, shaft: 0.7 }
/** The outer radius of a building's wall, m. */
export const outerRadius = (b: Building) => (b.plan === 'ice' ? ICE_BLOCK : b.plan === 'small' ? SMALL_DOME : OBSERVATORY).outer
/** The height (local y) of its ground floor. */
export const floorOf = (b: Building) => b.rooms[0].y0 + 0.1

const DOOR = { halfWidth: 2.2, height: 4.6 }
const SMALL_DOOR = { halfWidth: 1.3, height: 2.7 }
const WINDOWS = { bottom: 1.3, top: 3.6 }  // the glass band, m above the floor
const STEP = { rise: 0.2, run: 0.6 }
const STAIR = { inner: 13.2, start: 25 * Math.PI / 180, open: 19 } // open: the ceiling opens above this step

/** Local → body-fixed. */
export function toFixed(b: Building, local: Readonly<Vec3>, target = new Vector3()): Vector3 {
  return target.copy(load(b.origin))
    .addScaledVector(load(b.x), local[0]).addScaledVector(load(b.y), local[1]).addScaledVector(load(b.z), local[2])
}

const _d = new Vector3()
/** Body-fixed → local. */
export function toLocal(b: Building, fixed: Vector3, target = new Vector3()): Vector3 {
  _d.copy(fixed).sub(load(b.origin))
  return target.set(_d.dot(load(b.x)), _d.dot(load(b.y)), _d.dot(load(b.z)))
}

/** Is a body-fixed point in one of the building's rooms? */
export function roomAt(b: Building, fixed: Vector3): Room['id'] | null {
  const l = toLocal(b, fixed)
  const h = Math.hypot(l.x, l.z)
  return b.rooms.find(r => h <= r.r && l.y >= r.y0 && l.y <= r.y1 && (r.id !== 'dome' || !b.dome
    || Math.hypot(h, Math.max(0, l.y - b.dome.y)) <= b.dome.r0))?.id ?? null
}

/** Direction (local, horizontal) at an azimuth. */
export const azimuth = (a: number): Vec3 => [Math.sin(a), 0, Math.cos(a)]

/**
 * A building begun: its frame at `site`, z (the door) towards `toward`, a
 * ground floor 0.4 m above the highest ground within `reach` metres, and
 * helpers that add parts at heights above that floor.
 */
function begin(body: Body, site: Vector3, toward: Vector3, reach: number[]) {
  const y = site.clone().normalize()
  // z: horizontal, pointing at `toward`; x completes a right-handed frame.
  const z = toward.clone().sub(site)
  z.addScaledVector(y, -z.dot(y))
  if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x)
  z.normalize()
  const x = y.clone().cross(z).normalize()
  const b: Building = {
    origin: [site.x, site.y, site.z], x: [x.x, x.y, x.z], y: [y.x, y.y, y.z], z: [z.x, z.y, z.z],
    boxes: [], rings: [], fixtures: [], rooms: [], powered: false,
  }
  // Height of the ground (local y) at a local (x, z).
  const ground = (lx: number, lz: number) => {
    const p = toFixed(b, [lx, 0, lz])
    return toLocal(b, body.terrain.surfacePoint(p.x, p.y, p.z)).y
  }
  let hi = ground(0, 0), lo = hi
  for (const r of reach) {
    for (let i = 0; i < 24; i++) {
      const [sx, , cz] = azimuth((i * Math.PI) / 12)
      const g = ground(r * sx, r * cz)
      hi = Math.max(hi, g); lo = Math.min(lo, g)
    }
  }
  const floor = hi + 0.4
  const box = (part: Part, c: Vec3, h: Vec3, yaw?: number) =>
    b.boxes.push({ part, c: [c[0], c[1] + floor, c[2]], h, ...(yaw ? { yaw } : {}) })
  const ring = (part: Part, r: [number, number], y01: [number, number], a?: [number, number]) =>
    b.rings.push({ part, r0: r[0], r1: r[1], y0: y01[0] + floor, y1: y01[1] + floor, ...(a ? { a0: a[0], a1: a[1] } : {}) })
  const fixture = (id: string, kind: Fixture['kind'], p: Vec3, facing: Vec3) =>
    b.fixtures.push({ id, kind, p: [p[0], p[1] + floor, p[2]], facing })
  /** Steps from a door at radius `wall` down to the ground. */
  const doorSteps = (wall: number, halfWidth: number) => {
    const doorGround = ground(0, wall + 1.5) - floor
    const steps = Math.max(0, Math.ceil(-doorGround / STEP.rise) - 1)
    for (let k = 1; k <= steps; k++) {
      const top = -k * STEP.rise - 0.1
      box('step', [0, (top + doorGround - 1) / 2, wall + 0.35 + (k - 0.5) * STEP.run],
        [halfWidth + 0.6, (top - doorGround + 1) / 2, STEP.run / 2])
    }
  }
  // The pole that is up here: the spin axis, or its other end.
  const pole = new Vector3(b.x[1], b.y[1], b.z[1])
  if (pole.y < 0) pole.negate()
  return { b, floor, lo, box, ring, fixture, doorSteps, pole }
}

/**
 * The small dome at `site`, its door facing `toward`: one round room, the
 * telescope on its pier in the middle, a console at the back, the breaker by
 * the door.
 */
export function buildSmallDome(body: Body, site: Vector3, toward: Vector3): Building {
  const S = SMALL_DOME, R = S.inner, W = S.outer
  const { b, floor, lo, box, ring, fixture, doorSteps, pole } = begin(body, site, toward, [2.5, W + 0.6])
  b.plan = 'small'
  ring('foundation', [0, W + 0.3], [lo - 1.5 - floor, -0.15])
  ring('floor', [0, W], [-0.15, 0])
  const door = Math.asin(SMALL_DOOR.halfWidth / R)
  ring('wall', [R, W], [0, SMALL_DOOR.height], [door, 2 * Math.PI - door])
  ring('wall', [R, W], [SMALL_DOOR.height, S.spring])
  doorSteps(W, SMALL_DOOR.halfWidth)

  // The pier comes up through the floor without touching it, and the mount stands on it.
  ring('pier', [0, S.pier], [0, 1.5])
  b.mount = { pivot: [0, floor + S.pivot, 0], pole: [pole.x, pole.y, pole.z] }
  b.dome = { y: floor + S.spring, r0: R, r1: W, slit: 0.8, sill: 0.35, back: 1 }

  const back = -3.35
  box('desk', [0, 0.45, back], [1.5, 0.45, 0.45])
  fixture('console-0', 'console', [0, 1.1, back], [0, 0, 1])
  const at = azimuth((-32 * Math.PI) / 180)
  fixture('breaker', 'breaker', [at[0] * (R - 0.1), 1.5, at[2] * (R - 0.1)], [-at[0], 0, -at[2]])
  for (const s of [1, -1]) {
    const d = azimuth(s * 1.75)
    fixture(`floodlight-${s}`, 'floodlight', [(R - 0.2) * d[0], S.spring - 0.35, (R - 0.2) * d[2]], [-d[0], 0, -d[2]])
  }
  fixture('telescope', 'telescope', [0, 1, 0], [0, 0, 1])
  b.rooms = [{ id: 'dome', r: R, y0: floor - 0.1, y1: floor + S.spring + R }]
  return b
}

/** The crate with a camera for the telescope: on the observing floor beside the mount, clear of its feet, within reach of the crane. */
export function cameraCrate(b: Building): Box {
  const [px, , pz] = b.mount!.pole
  const [x, , z] = azimuth(Math.atan2(px, pz) + Math.PI / 2)
  const h: Vec3 = [1.1, 0.7, 0.9]
  return { part: 'crate', c: [7.2 * x, floorOf(b) + OBSERVATORY.observing + h[1], 7.2 * z], h, yaw: Math.atan2(-x, -z) }
}

/**
 * The observatory around a telescope at `site` (body-fixed, on the
 * surface), its door facing `toward` (a body-fixed point, e.g. where the
 * player comes from). Ground floor: the control room, round the pier, with
 * stairs up along the wall. Above: the observing floor under the dome. The
 * ground floor lies 0.4 m above the highest ground under it, on a
 * foundation that reaches 2 m below the lowest.
 */
export function buildObservatory(body: Body, site: Vector3, toward: Vector3): Building {
  const O = OBSERVATORY, R = O.inner, W = O.outer
  const { b, floor, lo, box, ring, fixture, doorSteps, pole } = begin(body, site, toward, [6, 12, W + 1])
  const deg = Math.PI / 180, TAU = 2 * Math.PI

  // Foundation, ground floor, and the pier through both to carry the telescope.
  ring('foundation', [0, W + 0.6], [lo - 2 - floor, -0.2])
  ring('floor', [0, W], [-0.2, 0])
  ring('pier', [0, O.pier], [0, O.ceiling])

  // The wall: below the windows, the window band, and up to the dome, round from one side of the door to the other.
  const door = Math.asin(DOOR.halfWidth / R)
  const round: [number, number] = [door, TAU - door]
  ring('wall', [R, W], [0, WINDOWS.bottom], round)
  const glass = [[22, 70], [125, 160], [200, 235], [290, 338]]
  let from = round[0]
  for (const [g0, g1] of glass) {
    ring('wall', [R, W], [WINDOWS.bottom, WINDOWS.top], [from, g0 * deg])
    ring('glass', [R + 0.15, W - 0.15], [WINDOWS.bottom, WINDOWS.top], [g0 * deg, g1 * deg])
    from = g1 * deg
  }
  ring('wall', [R, W], [WINDOWS.bottom, WINDOWS.top], [from, round[1]])
  ring('wall', [R, W], [WINDOWS.top, DOOR.height], round)
  ring('wall', [R, W], [DOOR.height, O.observing])
  ring('wall', [R, W], [O.observing, O.spring])

  doorSteps(W, DOOR.halfWidth)

  // Stairs along the wall to the observing floor, which is open above their upper part.
  const n = Math.round(O.observing / STEP.rise) - 1
  const da = STEP.run / ((STAIR.inner + R) / 2)
  for (let k = 1; k <= n; k++) {
    const top = k * STEP.rise, a = STAIR.start + (k - 1) * da
    ring('step', [STAIR.inner, R], [Math.max(0, top - 0.6), top], [a, a + da])
  }
  const well: [number, number] = [STAIR.start + STAIR.open * da, STAIR.start + n * da]
  ring('floor', [0, STAIR.inner], [O.ceiling, O.observing])
  ring('floor', [STAIR.inner, R], [O.ceiling, O.observing], [well[1], TAU + well[0]])
  // Rails round the stairwell, but for where the stairs come up.
  ring('rail', [STAIR.inner - 0.05, STAIR.inner + 0.05], [O.observing, O.observing + 1.1], well)
  ring('rail', [STAIR.inner, R], [O.observing, O.observing + 1.1], [well[0] - 0.007, well[0]])

  // A catwalk outside, under the dome.
  ring('catwalk', [W, W + 1.8], [O.spring - 1.5, O.spring - 1.3])
  ring('rail', [W + 1.65, W + 1.75], [O.spring - 1.3, O.spring - 0.2])

  // The dome, turning on the wall; the telescope's axes cross at its centre, so it always looks out squarely.
  b.dome = { y: floor + O.spring, r0: R, r1: W, slit: 3.2, sill: 1, back: 3 }

  // The mount: its polar axis points at the pole that is up here (the spin axis, or its other end), so one
  // turn a day about it follows the sky. The horseshoe end rests on the pedestal towards the pole, the other
  // end on a bearing opposite.
  b.mount = { pivot: [0, floor + O.spring, 0], pole: [pole.x, pole.y, pole.z] }
  const lat = Math.asin(Math.min(1, pole.y)), aN = Math.atan2(pole.x, pole.z)
  const [nx, , nz] = azimuth(aN)
  const M = MOUNT
  const northAt = M.horseshoe * Math.cos(lat) + M.bearing * Math.sin(lat)
  const northTop = O.spring + M.horseshoe * Math.sin(lat) - M.bearing * Math.cos(lat)
  const southAt = M.south * Math.cos(lat), southTop = O.spring - M.south * Math.sin(lat) - 0.6
  const stand = (at: number, top: number, half: number, deep: number) =>
    box('pedestal', [nx * at, (O.observing + top) / 2, nz * at], [half, Math.max(0.2, (top - O.observing) / 2), deep], aN)
  stand(northAt, northTop, 3, 0.8)
  stand(-southAt, southTop, 1, 0.9)

  // The control room: five consoles in a row, facing the big screen; racks at the back.
  for (const [k, dz] of [8, 4, 0, -4, -8].entries()) {
    box('desk', [-9, 0.45, dz], [1.5, 0.45, 0.45], Math.PI / 2)
    fixture(`console-${k}`, 'console', [-9, 1.1, dz], [1, 0, 0])
  }
  box('wall', [-13.2, 2.8, 0], [0.2, 2.8, 4.2])
  fixture('wall-screen', 'wall-screen', [-12.95, 3.4, 0], [1, 0, 0])
  for (const a of [168, 176, 184, 192]) box('rack', [15.2 * Math.sin(a * deg), 1.1, 15.2 * Math.cos(a * deg)], [0.95, 1.1, 0.4], a * deg)
  const at = azimuth(-14 * deg)
  fixture('breaker', 'breaker', [at[0] * (R - 0.1), 1.5, at[2] * (R - 0.1)], [-at[0], 0, -at[2]])
  for (const a of [45, 135, 225, 315]) {
    const d = azimuth(a * deg)
    fixture(`lamp-${a}`, 'lamp', [9 * d[0], O.ceiling - 0.05, 9 * d[2]], [0, -1, 0])
  }

  // Under the dome: work lights on the wall, and the telescope.
  for (const s of [1, -1]) {
    const d = azimuth(aN + s * 1.9)
    fixture(`floodlight-${s}`, 'floodlight', [15.9 * d[0], O.spring - 0.8, 15.9 * d[2]], [-d[0], 0, -d[2]])
  }
  fixture('telescope', 'telescope', [0, O.observing + 1, 0], [0, 0, 1])
  // The beacon's antenna, on the catwalk by the door.
  fixture('antenna', 'antenna', [0, O.spring - 1.3, W + 1.2], [0, 0, 1])

  b.rooms = [
    { id: 'control', r: R, y0: floor - 0.1, y1: floor + O.ceiling },
    { id: 'dome', r: R, y0: floor + O.ceiling, y1: floor + O.spring + R },
  ]
  b.boxes.push(cameraCrate(b))
  return b
}

/** The telescope's mount, m along the polar axis from where the axes cross: the horseshoe, its bearing's radius, the lower bearing. */
export const MOUNT = { horseshoe: 3.5, bearing: 4.4, south: 6 }
