import { getBody, type Body, type BodyParams } from './body'
import {
  SIM_DT, createPlayer, sanitizeInput, stepPlayer, type PlayerInput, type PlayerState,
} from './player'
import { isFiniteVec3, type Vec3 } from './vec'

/**
 * The whole simulation as plain data. A server, a client, a save file and a
 * test all hold the same thing, and it serialises to JSON unchanged.
 *
 * Time is a tick count at the fixed step SIM_DT. The world advances only
 * through stepWorld, one tick at a time, given each player's input for that
 * tick, so the same world plus the same inputs gives the same result
 * (on the same JavaScript engine; across engines, transcendental functions
 * may differ in the last bit, which is why multiplayer uses server
 * authority rather than lockstep, see docs/game-design.md).
 */
export interface WorldState {
  schema: number
  tick: number
  bodies: Record<string, BodyParams>
  players: Record<string, PlayerState>
}

export const WORLD_SCHEMA = 1

export type Inputs = Record<string, Partial<PlayerInput> | undefined>

export function createWorld(bodies: BodyParams[]): WorldState {
  return {
    schema: WORLD_SCHEMA,
    tick: 0,
    bodies: Object.fromEntries(bodies.map(b => [b.id, b])),
    players: {},
  }
}

export function worldTime(world: WorldState): number {
  return world.tick * SIM_DT
}

export function bodyOf(world: WorldState, bodyId: string): Body {
  const params = world.bodies[bodyId]
  if (!params) throw new Error(`unknown body ${bodyId}`)
  return getBody(params)
}

export function addPlayer(world: WorldState, id: string, bodyId: string, direction: Readonly<Vec3>): PlayerState {
  if (world.players[id]) throw new Error(`player ${id} already exists`)
  const player = createPlayer(id, bodyOf(world, bodyId), direction)
  world.players[id] = player
  return player
}

export function removePlayer(world: WorldState, id: string): void {
  delete world.players[id]
}

/**
 * Advance the world by one tick. Players are stepped in id order, each with
 * its sanitised input (a player with no input this tick coasts or stands).
 */
export function stepWorld(world: WorldState, inputs: Inputs = {}): void {
  for (const id of Object.keys(world.players).sort()) {
    const player = world.players[id]
    stepPlayer(player, sanitizeInput(inputs[id], player), bodyOf(world, player.bodyId))
  }
  world.tick++
}

// --- Serialisation ---------------------------------------------------------

/** Upgrades from schema n to n + 1, applied in order when loading old saves. */
const MIGRATIONS: Record<number, (w: Record<string, unknown>) => Record<string, unknown>> = {}

export function serializeWorld(world: WorldState): string {
  return JSON.stringify(world)
}

export function deserializeWorld(text: string): WorldState {
  let raw = JSON.parse(text) as Record<string, unknown>
  if (typeof raw?.schema !== 'number') throw new Error('not a world: missing schema')
  if (raw.schema > WORLD_SCHEMA) throw new Error(`world schema ${raw.schema} is newer than this game (${WORLD_SCHEMA})`)
  while ((raw.schema as number) < WORLD_SCHEMA) {
    const migrate = MIGRATIONS[raw.schema as number]
    if (!migrate) throw new Error(`no migration from world schema ${raw.schema}`)
    raw = migrate(raw)
  }
  validateWorld(raw)
  return raw as unknown as WorldState
}

function validateWorld(w: Record<string, unknown>): void {
  const fail = (msg: string) => { throw new Error(`invalid world: ${msg}`) }
  if (!Number.isInteger(w.tick) || (w.tick as number) < 0) fail('tick')
  const bodies = w.bodies as Record<string, BodyParams> | undefined
  if (!bodies || typeof bodies !== 'object') fail('bodies')
  for (const [id, b] of Object.entries(bodies!)) {
    if (b?.id !== id || !(b.radius > 0) || !(b.mu > 0) || typeof b.terrain?.seed !== 'string') fail(`body ${id}`)
  }
  const players = w.players as Record<string, PlayerState> | undefined
  if (!players || typeof players !== 'object') fail('players')
  for (const [id, p] of Object.entries(players!)) {
    if (p?.id !== id || !bodies![p.bodyId] || !isFiniteVec3(p.pos) || !isFiniteVec3(p.vel)
      || !isFiniteVec3(p.heading) || typeof p.grounded !== 'boolean') fail(`player ${id}`)
  }
}
