import { Vector3 } from 'three'
import type { Body } from './body'
import { chartAt, chartDirection } from './relief'
import { seedRandom } from './random'

/**
 * Boulders: blocks of bedrock thrown out by impacts or fallen from the
 * massifs, big enough to stop you or to stand on. (Smaller rocks are scenery:
 * scene/Rocks.tsx.) Like the terrain they are a function of position, not
 * state: the same body has the same boulders for every player.
 *
 * Sizes follow the distribution measured on small bodies and the Moon,
 * N(>D) ∝ D^−2.5 (e.g. Michikami et al. 2008 on Itokawa), the same law, and
 * on the plains the same numbers, as the small rocks. Near and on the
 * massifs, where cliffs shed them, there are ten times as many.
 *
 * To you a boulder is an upright cylinder of its mean radius: you cannot
 * walk through it or be tipped up its side, and you can stand on its top.
 * Its real corners stick out of that by up to a fifth of its size.
 */
export interface BoulderParams {
  /** Smallest and largest mean diameter, m. */
  min: number
  max: number
  /** Boulders more than 1 m across, per m² of plain. */
  density: number
}

export interface Boulder {
  /** Foot of the boulder on the ground, body-fixed, m. */
  p: Vector3
  up: Vector3
  /** Mean diameter, m; radius and height of the cylinder that stops you. */
  size: number
  radius: number
  height: number
  /** Turn about its vertical, rad, and which of the drawn shapes it has, 0..1. */
  turn: number
  shape: number
}

const SLOPE = 2.5
/** Side of a cell of the grid they are scattered in, m along the chart. */
export const BOULDER_CELL = 64
/** No boulders on ground cleared for a building, and this far beyond, m. */
const CLEAR = 6

const cells = new WeakMap<Body, Map<string, Boulder[]>>()

function cell(body: Body, face: number, i: number, j: number): Boulder[] {
  let known = cells.get(body)
  if (!known) cells.set(body, (known = new Map()))
  const key = `${face}/${i}/${j}`
  const seen = known.get(key)
  if (seen) return seen
  const { min, max, density } = body.params.terrain.boulders!, { terrain, radius: R } = body
  const rng = seedRandom(`${body.params.terrain.seed}:boulders:${key}`)
  const out: Boulder[] = []
  const each = density * (min ** -SLOPE - max ** -SLOPE) * BOULDER_CELL ** 2 * 10
  // As many as a massif would have; on the plain nine in ten are left out.
  for (let n = Math.floor(each * 2 * rng() + rng()); n > 0; n--) {
    const u = ((i + rng()) * BOULDER_CELL) / R, v = ((j + rng()) * BOULDER_CELL) / R
    const size = (min ** -SLOPE - rng() * (min ** -SLOPE - max ** -SLOPE)) ** (-1 / SLOPE)
    const keep = rng(), turn = 2 * Math.PI * rng(), shape = rng()
    if (Math.max(Math.abs(u), Math.abs(v)) > Math.PI / 4) continue
    const up = new Vector3()
    chartDirection(face, u, v, up)
    if (keep > 0.1 + 0.9 * terrain.massifAt(up.x, up.y, up.z)) continue
    if ((body.params.terrain.pads ?? []).some(p => up.angleTo(_pad.set(...p.at)) * R < p.flat + CLEAR + size)) continue
    // Nor on nitrogen glaciers, whose surface is renewed faster than boulders gather on it.
    if (terrain.radiusAt(up.x, up.y, up.z) - R < terrain.iceLevelAt(up.x, up.y, up.z) + 1) continue
    // Not on slopes they would have rolled off.
    if (terrain.normalAt(up, _n, size).dot(up) < 0.85) continue
    out.push({ p: terrain.surfacePoint(up.x, up.y, up.z, new Vector3()), up, size, radius: 0.42 * size, height: 0.42 * size, turn, shape })
  }
  // Enough for a long walk; then begin again (they come out the same).
  if (known.size > 4000) known.clear()
  known.set(key, out)
  return out
}
const _pad = new Vector3(), _n = new Vector3(), _dir = new Vector3()
const chart = { face: 0, u: 0, v: 0, E: 1, F: 0, G: 1 }

/** Boulders in the cells within `reach` cells of the one a body-fixed point is over. Those beyond the edge of its cube face are left out. */
export function bouldersNear(body: Body, at: Vector3, reach: number, target: Boulder[] = []): Boulder[] {
  target.length = 0
  if (!body.params.terrain.boulders) return target
  _dir.copy(at).normalize()
  const c = chartAt(_dir.x, _dir.y, _dir.z, chart), i = Math.floor((c.u * body.radius) / BOULDER_CELL), j = Math.floor((c.v * body.radius) / BOULDER_CELL)
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    for (const x of cell(body, c.face, i + a, j + b)) target.push(x)
  }
  return target
}
