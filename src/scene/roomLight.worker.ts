import { bakeRoom, type RoomPlan } from './roomLight'

/** Works out a room's light (roomLight.ts) off the main thread. */
const port = self as unknown as { onmessage: ((e: MessageEvent) => void) | null, postMessage(m: unknown, transfer: Transferable[]): void }
port.onmessage = e => {
  const light = bakeRoom(e.data as RoomPlan)
  port.postMessage(light, [light.sees.buffer, light.bounce.buffer, light.flow.buffer])
}
