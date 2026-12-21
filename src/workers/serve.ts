import { createComputer } from './compute'
import type { FromWorker, ToWorker } from './protocol'

/** The parts of a worker's global scope (or a MessagePort) that serve() uses. */
export interface PortLike {
  onmessage: ((e: MessageEvent) => void) | null
  postMessage(message: unknown): void
}

/**
 * Answer pipeline requests arriving on `port`, one at a time, in order.
 *
 * Results are posted by structured clone, not transferred. Transferring
 * would detach every buffer of the result in this worker, including any a
 * module-level cache still holds (the detector's fixed patterns, PSF
 * stamps): a later run would then read empty arrays. A clone of a 1024²
 * float32 frame (4 MB) costs about a millisecond when it arrives, which the
 * main thread can afford.
 */
export function serve(port: PortLike): void {
  const computer = createComputer()
  port.onmessage = (e: MessageEvent<ToWorker>) => {
    const msg = e.data
    if (msg.type === 'init') { computer.init(msg.catalog); return }
    if (msg.type === 'tiles') { computer.addTiles(msg.update); return }
    let reply: FromWorker
    try {
      reply = { id: msg.id, ok: true, result: computer.handle(msg.request) }
    } catch (err) {
      reply = { id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    try {
      port.postMessage(reply)
    } catch (err) {
      // Products must be plain data (AGENTS.md); say which rule was broken.
      const why = err instanceof Error ? err.message : String(err)
      port.postMessage({ id: msg.id, ok: false, error: `its result cannot leave the worker: ${why}` } satisfies FromWorker)
    }
  }
}
