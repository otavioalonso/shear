import { Vector3 } from 'three'
import type { Body } from './body'
import { gradeSite } from './derelict'
import { ICE_BLOCK, type Box, type Building } from './observatory'
import { NOBODY, type Structure, type WorldState } from './world'

/**
 * A block of clear ice with a shaft down it, as wide as a jetpack and too
 * narrow for you, and a camera's chip at the bottom, in plain sight. Ice
 * that freezes slowly from one side has no bubbles and is as clear as glass:
 * what is left of a geyser's throat, once the ground about it was gone.
 * Made up as a place; blocks of clear ice metres thick are not (in blue-ice
 * areas of Antarctica one sees deep into them).
 */

/** The side room of the second kind: from the foot of the shaft, m along its z axis and high. */
export const SIDE = { length: 3.7, height: 1.5 }
/** It goes on under the ground, which is not quite level, m. */
const ROOT = 2

/** A box from its lowest to its highest corner. */
const between = (a: [number, number, number], b: [number, number, number]): Box =>
  ({ c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], h: [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (b[2] - a[2]) / 2], part: 'ice' })

/** The ice, its shaft at the origin; `toward`: the way its z axis points, body-fixed. */
export function buildShaft(site: Vector3, toward: Vector3, side: boolean): Building {
  const { half: B, height: H, shaft: s } = ICE_BLOCK
  const y = site.clone().normalize(), z = toward.clone().addScaledVector(y, -toward.dot(y)).normalize(), x = y.clone().cross(z)
  const boxes = [
    between([-B, -ROOT, -B], [-s, H, B]), between([s, -ROOT, -B], [B, H, B]), between([-s, -ROOT, -B], [s, H, -s]),
    ...(side ? [between([-s, SIDE.height, s], [s, H, B]), between([-s, -ROOT, SIDE.length], [s, SIDE.height, B])] : [between([-s, -ROOT, s], [s, H, B])]),
  ]
  const v = (p: Vector3): [number, number, number] => [p.x, p.y, p.z]
  // The foundation keeps loose rocks out of the ice.
  return {
    plan: 'ice', origin: v(site), x: v(x), y: v(y), z: v(z), boxes,
    rings: [{ r0: 0, r1: ICE_BLOCK.outer, y0: -ROOT - 1, y1: -ROOT, part: 'foundation' }], rooms: [], fixtures: [], powered: false,
  }
}

/** Put one up at a body-fixed direction, with its chip. */
export function placeShaft(world: WorldState, id: string, body: Body, at: Vector3, toward: Vector3, side: boolean): Structure {
  const d = at.clone().normalize(), site = body.terrain.surfacePoint(d.x, d.y, d.z)
  const graded = gradeSite(world, body.id, site, ICE_BLOCK.outer), building = buildShaft(site, toward, side)
  const s: Structure = { id, kind: 'ice', owner: NOBODY, bodyId: body.id, site: [site.x, site.y, site.z], building }
  world.structures[id] = s
  const z = new Vector3(...building.z), c = site.clone().addScaledVector(z, side ? SIDE.length - 0.6 : 0).normalize()
  const p = graded.terrain.surfacePoint(c.x, c.y, c.z).addScaledVector(c, 0.06)
  world.things[`${id}-chip`] = { id: `${id}-chip`, kind: 'chip', bodyId: body.id, p: [p.x, p.y, p.z] }
  return s
}
