import { Vector3 } from 'three'
import { createTerrain, type Terrain, type TerrainParams } from './terrain'

/** A body as plain data: what is stored in the world state and sent over the network. */
export interface BodyParams {
  id: string
  radius: number   // m, mean radius
  mu: number       // m³/s², G M
  terrain: TerrainParams
}

/** A body ready for simulation: its parameters plus the terrain functions built from them. */
export interface Body {
  params: BodyParams
  id: string
  radius: number
  mu: number
  terrain: Terrain
}

const cache = new Map<string, Body>()

/** Build (once) the runtime body for these parameters. */
export function getBody(params: BodyParams): Body {
  const key = JSON.stringify(params)
  let body = cache.get(key)
  if (!body) {
    body = {
      params,
      id: params.id,
      radius: params.radius,
      mu: params.mu,
      terrain: createTerrain(params.radius, params.terrain),
    }
    cache.set(key, body)
  }
  return body
}

export const G = 6.674e-11 // m³ kg⁻¹ s⁻²

/** mu for a uniform sphere of the given radius (m) and density (kg/m³). */
export function muFromDensity(radius: number, density: number): number {
  return G * density * (4 / 3) * Math.PI * radius ** 3
}

/** Gravitational acceleration vector at pos (point-mass field). */
export function gravityAccel(body: Body, pos: Vector3, target = new Vector3()): Vector3 {
  const r2 = pos.lengthSq()
  return target.copy(pos).multiplyScalar(-body.mu / (r2 * Math.sqrt(r2)))
}

/** Surface gravity (m/s²) at the mean radius. */
export function surfaceGravityOf(body: Body): number {
  return body.mu / (body.radius * body.radius)
}
