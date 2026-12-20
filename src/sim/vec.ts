import { Vector3 } from 'three'

/**
 * Plain 3-vector used in simulation state. State is plain data (arrays,
 * numbers, strings) so it serialises to JSON and can cross a network or a
 * worker boundary unchanged; maths happens on scratch three.js vectors.
 */
export type Vec3 = [number, number, number]

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z]

export function load(v: Readonly<Vec3>, target = new Vector3()): Vector3 {
  return target.set(v[0], v[1], v[2])
}

export function store(v: Vector3, target: Vec3): Vec3 {
  target[0] = v.x
  target[1] = v.y
  target[2] = v.z
  return target
}

export const isFiniteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
