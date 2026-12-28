import type { StarCatalog } from '../sim/sky/catalog'
import type { StarTile, StarTileIndex } from '../sim/sky/tiles'
import { createComputer } from './compute'
import type { ComputeRequest, ComputeResult, FromWorker, ToWorker } from './protocol'

/**
 * The client side of the pipeline workers: a small pool of Web Workers that
 * read out exposures and run analysis stages, so the main thread keeps
 * drawing frames while they work.
 *
 * Products come back with the ids the main thread would have given them:
 * the worker runs the same pure functions on structured clones of the same
 * inputs, and a product id is a hash of content, not of where it was made
 * (src/sim/products.ts; tested in compute.test.ts).
 *
 * Without Worker support (tests in Node, or a worker that fails to start),
 * requests run on the main thread instead, a moment after they are made so
 * the UI can show that something is happening.
 */

/** What the client needs from a Worker; a MessagePort wrapper works too (tests). */
export interface WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
  postMessage(message: unknown): void
  terminate?(): void
}

export interface ComputeClientOptions {
  /** Start a worker; null runs everything on the calling thread. */
  spawn?: (() => WorkerLike) | null
  /** Workers in the pool (default: up to 2, leaving a core for the main thread). */
  size?: number
}

/** Real faint stars the client holds: each worker is sent every tile once. */
export interface ClientTiles {
  index: StarTileIndex
  tiles: StarTile[]
}

export interface ComputeClient {
  /** Run a request with this star catalog (and these star tiles); resolves with the products made. */
  run(catalog: StarCatalog, request: ComputeRequest, tiles?: ClientTiles | null): Promise<ComputeResult>
  /** Requests queued or running. */
  readonly pending: number
  dispose(): void
}

interface Task {
  id: number
  catalog: StarCatalog
  tiles: ClientTiles | null
  request: ComputeRequest
  resolve(r: ComputeResult): void
  reject(e: Error): void
}

interface Slot {
  worker: WorkerLike
  catalog: StarCatalog | null
  task: Task | null
  /** Tiles this worker already holds. */
  sent: Set<number>
}

/** The tiles of `tiles` not yet in `sent` (and marks them sent). */
function newTiles(tiles: ClientTiles | null, sent: Set<number>): StarTile[] {
  if (!tiles) return []
  const out = tiles.tiles.filter(t => !sent.has(t.pix))
  for (const t of out) sent.add(t.pix)
  return out
}

/** Delay before running inline, so the "running…" state gets painted first. */
const INLINE_DELAY = 30 // ms

export function createComputeClient(opts: ComputeClientOptions = {}): ComputeClient {
  let spawn = opts.spawn === undefined ? defaultSpawn() : opts.spawn
  const size = Math.max(1, opts.size ?? defaultSize())
  const slots: Slot[] = []
  const queue: Task[] = []
  let nextId = 1
  let running = 0
  let inline: ReturnType<typeof createComputer> | null = null
  const inlineSent = new Set<number>()

  const runInline = (task: Task) => {
    running++
    setTimeout(() => {
      try {
        inline ??= createComputer()
        inline.init(task.catalog)
        const fresh = newTiles(task.tiles, inlineSent)
        if (task.tiles && fresh.length) inline.addTiles({ index: task.tiles.index, tiles: fresh })
        task.resolve(inline.handle(task.request))
      } catch (err) {
        task.reject(err instanceof Error ? err : new Error(String(err)))
      } finally {
        running--
      }
    }, INLINE_DELAY)
  }

  const start = (slot: Slot, task: Task) => {
    slot.task = task
    if (slot.catalog !== task.catalog) {
      slot.worker.postMessage({ type: 'init', catalog: task.catalog } satisfies ToWorker)
      slot.catalog = task.catalog
    }
    const fresh = newTiles(task.tiles, slot.sent)
    if (task.tiles && fresh.length) {
      slot.worker.postMessage({ type: 'tiles', update: { index: task.tiles.index, tiles: fresh } } satisfies ToWorker)
    }
    slot.worker.postMessage({ type: 'request', id: task.id, request: task.request } satisfies ToWorker)
  }

  const pump = () => {
    while (queue.length) {
      if (!spawn) { runInline(queue.shift()!); continue }
      let slot = slots.find(s => !s.task)
      if (!slot && slots.length < size) slot = addSlot()
      if (!slot) return
      start(slot, queue.shift()!)
    }
  }

  const addSlot = (): Slot | undefined => {
    let worker: WorkerLike
    try {
      worker = spawn!()
    } catch (err) {
      giveUp(err)
      return undefined
    }
    const slot: Slot = { worker, catalog: null, task: null, sent: new Set() }
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const task = slot.task
      if (!task || task.id !== e.data.id) return
      slot.task = null
      if (e.data.ok) task.resolve(e.data.result)
      else task.reject(new Error(e.data.error))
      pump()
    }
    worker.onerror = (e: ErrorEvent) => {
      // A worker that cannot load (or dies) is not a failed computation:
      // drop the pool and do this and all later work on the main thread.
      const task = slot.task
      slot.task = null
      giveUp(e.message ?? e)
      if (task) queue.unshift(task)
      pump()
    }
    slots.push(slot)
    return slot
  }

  const giveUp = (why: unknown) => {
    console.warn('Pipeline workers unavailable; running on the main thread:', why)
    spawn = null
    for (const s of slots.splice(0)) {
      if (s.task) { queue.unshift(s.task); s.task = null }
      s.worker.terminate?.()
    }
  }

  return {
    run(catalog, request, tiles = null) {
      return new Promise<ComputeResult>((resolve, reject) => {
        queue.push({ id: nextId++, catalog, tiles, request, resolve, reject })
        pump()
      })
    },
    get pending() { return queue.length + running + slots.filter(s => s.task).length },
    dispose() {
      for (const s of slots.splice(0)) {
        s.task?.reject(new Error('pipeline stopped'))
        s.worker.terminate?.()
      }
      for (const t of queue.splice(0)) t.reject(new Error('pipeline stopped'))
    },
  }
}

function defaultSpawn(): (() => WorkerLike) | null {
  if (typeof Worker === 'undefined') return null
  // Vite bundles the worker from this exact expression (see Vite's "Web Workers").
  return () => new Worker(new URL('./pipeline.worker.ts', import.meta.url), { type: 'module', name: 'pipeline' })
}

function defaultSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 2 : 2
  return Math.min(2, cores - 1)
}

let shared: ComputeClient | null = null

/** The game's pipeline workers, started on first use. */
export function pipeline(): ComputeClient {
  return shared ??= createComputeClient()
}
