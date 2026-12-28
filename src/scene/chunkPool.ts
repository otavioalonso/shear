import type { TerrainParams } from '../sim/terrain'
import type { ChunkAddress, ChunkData } from './PlanetQuadtree'

/**
 * Terrain chunks built off the main thread: a small pool of workers, each
 * holding the body's terrain function (made from the same parameters, so it
 * is the same surface the physics uses). The caller says which chunks it
 * wants, most urgent first; each worker keeps only a few in hand, so when
 * you move, what is asked for next changes at once and nothing stale queues.
 */

export type ToChunkWorker =
  | { type: 'body', radius: number, terrain: TerrainParams, resolution: number }
  | { type: 'build', key: string, address: ChunkAddress }
export interface FromChunkWorker { key: string, data: ChunkData }

export interface ChunkWorkerLike {
  onmessage: ((e: MessageEvent) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
  postMessage(message: unknown): void
  terminate(): void
}

export interface ChunkPool {
  /** The chunks still wanted, most urgent first; replaces the previous list. */
  want(chunks: (ChunkAddress & { key: string })[]): void
  /** Chunks finished since the last call, at most `max` of them. */
  take(max: number): FromChunkWorker[]
  /** Chunks being built or waiting to be taken. */
  readonly busy: number
  /** False once a worker has failed: the caller should build chunks itself. */
  readonly ok: boolean
  dispose(): void
}

/**
 * Chunks each worker holds at once. New ones are handed out when the main
 * thread gets a turn, once a frame or so, and a chunk takes about 2 ms: a
 * dozen keeps a worker busy over a frame, and is soon worked off when you
 * move and other chunks matter more.
 */
const IN_HAND = 12

/** Workers to use: leave a core for the main thread and one for the pipeline workers. */
export const defaultChunkWorkers = () =>
  Math.max(1, Math.min(4, (typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4) - 2))

export function createChunkPool(
  spawn: () => ChunkWorkerLike, size: number, radius: number, terrain: TerrainParams, resolution: number,
  inHand = IN_HAND,
): ChunkPool {
  let queue: (ChunkAddress & { key: string })[] = []
  const building = new Set<string>()
  const done: FromChunkWorker[] = []
  let ok = true
  const slots = Array.from({ length: size }, () => {
    const slot = { worker: spawn(), load: 0 }
    slot.worker.onmessage = e => {
      const r = e.data as FromChunkWorker
      slot.load--
      building.delete(r.key)
      done.push(r)
      pump()
    }
    slot.worker.onerror = () => { ok = false }
    slot.worker.postMessage({ type: 'body', radius, terrain, resolution } satisfies ToChunkWorker)
    return slot
  })

  function pump() {
    while (ok && queue.length) {
      const slot = slots.reduce((a, b) => (b.load < a.load ? b : a))
      if (slot.load >= inHand) return
      const { key, faceIndex, level, ia, ib } = queue.shift()!
      if (building.has(key)) continue
      building.add(key)
      slot.load++
      slot.worker.postMessage({ type: 'build', key, address: { faceIndex, level, ia, ib } } satisfies ToChunkWorker)
    }
  }

  return {
    want(chunks) {
      const ready = new Set(done.map(d => d.key))
      queue = chunks.filter(c => !building.has(c.key) && !ready.has(c.key))
      pump()
    },
    take: max => done.splice(0, max),
    get busy() { return building.size + done.length },
    get ok() { return ok },
    dispose() { for (const s of slots) s.worker.terminate(); queue = []; ok = false },
  }
}
