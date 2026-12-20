import { Vector3 } from 'three'
import type { Body } from './body'
import { propagate } from './kepler'
import { SIM_DT, type PlayerState } from './player'
import { load, store, type Vec3 } from './vec'

/**
 * What a server sends about a player: its state at a tick. Between updates a
 * client can extrapolate it exactly while the player coasts (a Kepler orbit
 * is fully determined by one state vector), so a player in orbit needs almost
 * no bandwidth.
 */
export interface PlayerSnapshot {
  tick: number
  player: PlayerState
}

export function snapshotPlayer(player: PlayerState, tick: number): PlayerSnapshot {
  return { tick, player: structuredClone(player) }
}

const _p = new Vector3()
const _v = new Vector3()

/**
 * Best estimate of the snapshot's player at `tick`, assuming no input since:
 * a grounded player stays put, an airborne one follows its orbit. (Ground
 * contact during the extrapolated interval is not modelled; the next
 * snapshot corrects it.)
 */
export function extrapolate(snapshot: PlayerSnapshot, body: Body, tick: number): { pos: Vec3, vel: Vec3 } {
  const { player } = snapshot
  if (player.grounded || tick === snapshot.tick) {
    return { pos: [...player.pos], vel: [...player.vel] }
  }
  load(player.pos, _p)
  load(player.vel, _v)
  propagate(_p, _v, body.mu, (tick - snapshot.tick) * SIM_DT)
  return { pos: store(_p, [0, 0, 0]), vel: store(_v, [0, 0, 0]) }
}
