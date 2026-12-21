import { Vector3 } from 'three'
import type { Body } from './body'
import { load, type Vec3 } from './vec'

/**
 * Buildings as plain data: a local frame on the body and a list of solid
 * boxes in it (walls, floors, desks), plus fixtures (points where things
 * are: the breaker panel, consoles, screens). Players collide with the
 * boxes (player.ts), the view draws them (scene/Building.tsx), and the
 * same data is in every copy of the world.
 */
export interface Building {
  /** Origin of the local frame, body-fixed, m. */
  origin: Vec3
  /** Local axes, body-fixed unit vectors: x and z horizontal, y up. */
  x: Vec3
  y: Vec3
  z: Vec3
  /** Solid boxes, axis-aligned in the local frame. */
  boxes: Box[]
  fixtures: Fixture[]
  /** The inside, for lighting and for knowing who is indoors (not solid). */
  interior: { c: Vec3, h: Vec3 }
  /** Lights and screens work. */
  powered: boolean
}

export interface Box {
  c: Vec3     // centre, local, m
  h: Vec3     // half sizes, m
  part: 'foundation' | 'floor' | 'wall' | 'glass' | 'roof' | 'step' | 'desk' | 'rack' | 'pier'
}

export interface Fixture {
  id: string
  kind: 'breaker' | 'console' | 'wall-screen' | 'lamp'
  p: Vec3     // position, local, m
  /** Direction it faces (local, horizontal unit vector). */
  facing: Vec3
}

/** How close to a fixture a hand can reach it, m (from the player's centre, 1 m above the floor). */
export const FIXTURE_REACH = 3

const ROOM = { halfX: 12, halfZ: 7, height: 6.5 } // interior, m: a control room with racks and consoles
const WALL = 0.4
const DOOR = { halfWidth: 2.2, height: 4.6 }
const WINDOWS = { bottom: 1.3, top: 3.6 } // the glass band, m above the floor
const STEP = { rise: 0.25, run: 0.7 }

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

/** Is a body-fixed point inside the building's room? */
export function isInside(b: Building, fixed: Vector3): boolean {
  const l = toLocal(b, fixed)
  const { c, h } = b.interior
  return Math.abs(l.x - c[0]) <= h[0] && Math.abs(l.y - c[1]) <= h[1] && Math.abs(l.z - c[2]) <= h[2]
}

/**
 * The old control building next to a telescope at `site` (body-fixed,
 * on the surface), its door facing `toward` (a body-fixed direction, e.g.
 * where the player comes from). The floor sits 0.4 m above the highest
 * ground under it, on a foundation that reaches 2 m below the lowest, with
 * steps down to the ground at the door.
 */
export function buildObservatory(body: Body, site: Vector3, toward: Vector3): Building {
  const y = site.clone().normalize()
  // z: horizontal, pointing at `toward`; x completes a right-handed frame.
  const z = toward.clone().sub(site).addScaledVector(y, -toward.clone().sub(site).dot(y))
  if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(y, -y.x)
  z.normalize()
  const x = y.clone().cross(z).normalize()
  const b: Building = {
    origin: [site.x, site.y, site.z], x: [x.x, x.y, x.z], y: [y.x, y.y, y.z], z: [z.x, z.y, z.z],
    boxes: [], fixtures: [], interior: { c: [0, 0, 0], h: [0, 0, 0] }, powered: false,
  }

  // The room sits west of the telescope: its east wall 6 m from the pier.
  const cx = -(ROOM.halfX + WALL + 6)
  // Height of the ground (local y) at a local (x, z).
  const ground = (lx: number, lz: number) => {
    const p = toFixed(b, [lx, 0, lz])
    const s = body.terrain.surfacePoint(p.x, p.y, p.z)
    return toLocal(b, s).y
  }
  let hi = -Infinity, lo = Infinity
  const fx = ROOM.halfX + WALL + 1, fz = ROOM.halfZ + WALL + 1
  for (let i = -6; i <= 6; i++) {
    for (let j = -4; j <= 4; j++) {
      const g = ground(cx + (i / 6) * fx, (j / 4) * fz)
      hi = Math.max(hi, g); lo = Math.min(lo, g)
    }
  }
  const floor = hi + 0.4
  const box = (part: Box['part'], c: Vec3, h: Vec3) => b.boxes.push({ part, c, h })
  const H = ROOM.height, X = ROOM.halfX, Z = ROOM.halfZ, W = WALL / 2

  // Foundation and floor.
  const base = lo - 2
  box('foundation', [cx, (base + floor - 0.2) / 2, 0], [X + WALL + 0.6, (floor - 0.2 - base) / 2, Z + WALL + 0.6])
  box('floor', [cx, floor - 0.1, 0], [X + WALL, 0.1, Z + WALL])
  // Walls, each with a band of windows; the front (+z) has the door.
  const band = (part: Box['part'], c: [number, number], h: [number, number], axis: 'x' | 'z') => {
    // A wall piece from floor to ceiling at centre c (along x or z), half length h[0]; thickness h[1].
    const [a, n] = c
    const [len, th] = h
    const at = (y0: number, y1: number): [Vec3, Vec3] => axis === 'x'
      ? [[a, floor + (y0 + y1) / 2, n], [len, (y1 - y0) / 2, th]]
      : [[n, floor + (y0 + y1) / 2, a], [th, (y1 - y0) / 2, len]]
    box(part, ...at(0, WINDOWS.bottom))
    box('glass', ...at(WINDOWS.bottom, WINDOWS.top))
    box(part, ...at(WINDOWS.top, H))
  }
  // Back wall (−z): solid, the big screen hangs on it.
  box('wall', [cx, floor + H / 2, -Z - W], [X + WALL, H / 2, W])
  // Side walls (±x), windowed.
  band('wall', [0, cx - X - W], [Z, W], 'z')
  band('wall', [0, cx + X + W], [Z, W], 'z')
  // Front wall (+z): windows either side of the door, a lintel above it.
  const side = (X - DOOR.halfWidth) / 2
  band('wall', [cx - DOOR.halfWidth - side, Z + W], [side + W, W], 'x')
  band('wall', [cx + DOOR.halfWidth + side, Z + W], [side + W, W], 'x')
  box('wall', [cx, floor + (DOOR.height + H) / 2, Z + W], [DOOR.halfWidth, (H - DOOR.height) / 2, W])
  // Roof, overhanging.
  box('roof', [cx, floor + H + 0.25, 0], [X + WALL + 0.8, 0.25, Z + WALL + 0.8])

  // Steps from the door down to the ground.
  const doorGround = ground(cx, Z + WALL + 1)
  const steps = Math.max(0, Math.ceil((floor - doorGround) / STEP.rise) - 1)
  for (let k = 1; k <= steps; k++) {
    const top = floor - k * STEP.rise
    const z0 = Z + WALL + 0.6 + (k - 1) * STEP.run
    box('step', [cx, (top + doorGround - 1) / 2, z0 + STEP.run / 2], [DOOR.halfWidth + 0.6, (top - doorGround + 1) / 2, STEP.run / 2])
  }

  // Inside: consoles facing the big screen on the back wall, racks along the west wall.
  for (const [k, dx] of [-8, -4, 0, 4, 8].entries()) {
    box('desk', [cx + dx, floor + 0.45, -Z + 2.2], [1.5, 0.45, 0.45])
    b.fixtures.push({ id: `console-${k}`, kind: 'console', p: [cx + dx, floor + 1.1, -Z + 2.2], facing: [0, 0, 1] })
  }
  for (const dz of [-4.5, -1.5, 1.5, 4.5]) box('rack', [cx - X + 0.5, floor + 1.1, dz], [0.4, 1.1, 1.1])
  b.fixtures.push({ id: 'wall-screen', kind: 'wall-screen', p: [cx, floor + 3.6, -Z + 0.05], facing: [0, 0, 1] })
  b.fixtures.push({ id: 'breaker', kind: 'breaker', p: [cx + DOOR.halfWidth + 1.2, floor + 1.5, Z - 0.05], facing: [0, 0, -1] })
  for (const lx of [-7, 0, 7]) {
    for (const lz of [-3, 3]) {
      b.fixtures.push({ id: `lamp-${lx}-${lz}`, kind: 'lamp', p: [cx + lx, floor + H - 0.1, lz], facing: [0, -1, 0] })
    }
  }
  // The telescope's pier is solid too.
  box('pier', [0, 0.65, 0], [0.3, 0.65, 0.3])

  b.interior = { c: [cx, floor + H / 2, 0], h: [X, H / 2, Z] }
  return b
}
