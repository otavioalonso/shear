import { SIM_DT } from './player'
import { stepWorld, type Command, type CommandResult, type Inputs, type WorldState } from './world'
import type { Vec3 } from './vec'

/**
 * Drives a world from a render loop: turns wall-clock frame time into whole
 * ticks (times a warp factor, single player only), applies queued commands
 * at the next tick, and remembers the positions before the last tick so the
 * view can interpolate between ticks (smooth at any refresh rate).
 */
export interface Runner {
  world: WorldState
  accumulator: number
  prevPos: Record<string, Vec3>
  /** Game seconds per real second. Multiplayer facilities keep this at 1 (or their own clock). */
  warp: number
  /** Commands waiting for the next tick, with a callback for each result. */
  pending: { command: Command, done?: (r: CommandResult) => void }[]
}

const MAX_FRAME = 0.25   // s of real time; longer frames (tab in background) are not caught up
const MAX_TICKS = 2000   // per frame, so a slow machine cannot spiral

export function createRunner(world: WorldState): Runner {
  const runner: Runner = { world, accumulator: 0, prevPos: {}, warp: 1, pending: [] }
  snapshotPositions(runner)
  return runner
}

function snapshotPositions(runner: Runner): void {
  for (const [id, p] of Object.entries(runner.world.players)) {
    runner.prevPos[id] = [p.pos[0], p.pos[1], p.pos[2]]
  }
}

/** Queue a command for the next tick. */
export function submit(runner: Runner, command: Command, done?: (r: CommandResult) => void): void {
  runner.pending.push({ command, done })
}

/**
 * Run as many ticks as `frameDt` seconds (times the warp) cover.
 * `inputsFor(tick)` supplies the inputs for each tick. Returns the
 * interpolation factor in [0, 1) between prevPos and the current positions.
 */
export function advance(runner: Runner, frameDt: number, inputsFor: (tick: number) => Inputs): number {
  runner.accumulator += Math.min(frameDt, MAX_FRAME) * runner.warp
  let n = 0
  while (runner.accumulator >= SIM_DT && n < MAX_TICKS) {
    snapshotPositions(runner)
    const queued = runner.pending.splice(0)
    const before = runner.world.tick
    const results = stepWorld(runner.world, inputsFor(runner.world.tick), queued.map(q => q.command))
    // After a skip ahead (a 'wait' command) there is nothing to interpolate from.
    if (runner.world.tick - before > 1) snapshotPositions(runner)
    queued.forEach((q, i) => q.done?.(results[i]))
    runner.accumulator -= SIM_DT
    n++
  }
  if (n === MAX_TICKS) runner.accumulator = 0
  return runner.accumulator / SIM_DT
}

/** Interpolated position of a player for display. */
export function displayPos(runner: Runner, id: string, alpha: number, target: Vec3 = [0, 0, 0]): Vec3 {
  const p = runner.world.players[id]
  const q = runner.prevPos[id] ?? p.pos
  for (let i = 0; i < 3; i++) target[i] = q[i] + (p.pos[i] - q[i]) * alpha
  return target
}

/** World time (s) matching displayPos for the same alpha. */
export function displayTime(runner: Runner, alpha: number): number {
  return (runner.world.tick - 1 + alpha) * SIM_DT
}
