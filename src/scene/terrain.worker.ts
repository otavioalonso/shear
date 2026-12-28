import { createTerrain, type Terrain } from '../sim/terrain'
import type { ToChunkWorker } from './chunkPool'
import { buildChunkData, chunkTransfer } from './PlanetQuadtree'

/** Builds terrain chunks (chunkPool.ts): the same terrain function and builder as the main thread's. */
let terrain: Terrain | null = null
let resolution = 0

const port = self as unknown as { onmessage: ((e: MessageEvent) => void) | null, postMessage(m: unknown, transfer: Transferable[]): void }
port.onmessage = e => {
  const m = e.data as ToChunkWorker
  if (m.type === 'body') {
    terrain = createTerrain(m.radius, m.terrain)
    resolution = m.resolution
  } else if (terrain) {
    const data = buildChunkData(m.address, resolution, terrain)
    port.postMessage({ key: m.key, data }, chunkTransfer(data))
  }
}
