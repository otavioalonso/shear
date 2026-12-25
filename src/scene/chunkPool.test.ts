import { describe, it, expect } from 'vitest'
import { HOME, HOME_PARAMS } from '../sim/home'
import { createTerrain } from '../sim/terrain'
import { createChunkPool, type ChunkWorkerLike, type ToChunkWorker } from './chunkPool'
import { buildChunkData, chunkFromData, createRootNodes } from './PlanetQuadtree'

const RES = 8

/** A stand-in worker: its own terrain, structured clones both ways, and work done when told to. */
function fakeWorker(log: string[]): ChunkWorkerLike & { step(): void } {
  let terrain = createTerrain(1, HOME_PARAMS.terrain)
  const inbox: ToChunkWorker[] = []
  const w = {
    onmessage: null as ChunkWorkerLike['onmessage'], onerror: null, terminate() {},
    postMessage(m: unknown) {
      const c = structuredClone(m) as ToChunkWorker
      if (c.type === 'body') terrain = createTerrain(c.radius, c.terrain)
      else { inbox.push(c); log.push(c.key) }
    },
    step() {
      const m = inbox.shift()
      if (m?.type === 'build') w.onmessage?.({ data: structuredClone({ key: m.key, data: buildChunkData(m.address, RES, terrain) }) } as MessageEvent)
    },
  }
  return w
}

describe('building terrain in workers', () => {
  const nodes = createRootNodes(12).flatMap(r => r.update(HOME.terrain.surfacePoint(1, 0.2, 0.1), HOME.radius, 1.2))

  it('gives exactly the chunks the main thread would build', () => {
    const w = fakeWorker([])
    const pool = createChunkPool(() => w, 1, HOME.radius, HOME_PARAMS.terrain, RES)
    pool.want(nodes.slice(0, 3))
    for (let i = 0; i < 3; i++) w.step()
    const got = pool.take(10)
    expect(got.map(g => g.key)).toEqual(nodes.slice(0, 3).map(n => n.key))
    got.forEach((g, i) => expect(g.data).toEqual(buildChunkData(nodes[i], RES, HOME.terrain)))
    const { geometry, center } = chunkFromData(got[0].data)
    // Its vertices lie on the body's surface (the bounding sphere is about the chunk's own centre).
    expect(Math.abs(center.length() - HOME.radius)).toBeLessThan(HOME.terrain.maxHeight)
    expect(geometry.boundingSphere!.center.length()).toBeLessThan(geometry.boundingSphere!.radius)
  })

  it('keeps little in hand, so a new target jumps the queue; never builds a chunk twice', () => {
    const log: string[] = []
    const w = fakeWorker(log)
    const pool = createChunkPool(() => w, 1, HOME.radius, HOME_PARAMS.terrain, RES, 2)
    pool.want(nodes.slice(0, 20))
    expect(log).toHaveLength(2)
    pool.want([nodes[30], nodes[0], nodes[31]]) // you moved: other chunks matter now
    w.step(); w.step(); w.step()
    expect(log.slice(0, 4)).toEqual([nodes[0], nodes[1], nodes[30], nodes[31]].map(n => n.key))
    expect(new Set(log).size).toBe(log.length)
  })

  it('reports a failed worker, so the caller can build chunks itself', () => {
    const w = fakeWorker([])
    const pool = createChunkPool(() => w, 1, HOME.radius, HOME_PARAMS.terrain, RES)
    expect(pool.ok).toBe(true)
    w.onerror!({} as ErrorEvent)
    expect(pool.ok).toBe(false)
  })
})
