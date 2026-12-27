import { buildGroundTextures } from './groundTextures'

/** Makes one layer of the ground's textures (groundTextures.ts) off the main thread. */
const port = self as unknown as { onmessage: ((e: MessageEvent) => void) | null, postMessage(m: unknown, transfer: Transferable[]): void }
port.onmessage = e => {
  const { size, layer } = e.data as { size: number, layer: number }
  const data = buildGroundTextures(size, layer)
  port.postMessage({ layer, data }, [data.buffer])
}
