import { serve, type PortLike } from './serve'

/**
 * Pipeline worker: image synthesis and analysis stages, off the main thread.
 * Started by the client in ./client.ts.
 */
serve(self as unknown as PortLike)
