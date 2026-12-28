import type { DataProduct } from '../products'

/**
 * Where a client keeps data products. In memory for now; an IndexedDB store
 * (persistent) and a facility-backed store (shared) implement the same
 * interface.
 */
export interface ProductStore {
  put(p: DataProduct): void
  get(id: string): DataProduct | undefined
  has(id: string): boolean
  list(kind?: string): DataProduct[]
  /** Called after every put, e.g. to refresh a view. */
  subscribe(fn: () => void): () => void
}

export function createMemoryStore(): ProductStore {
  const items = new Map<string, DataProduct>()
  const listeners = new Set<() => void>()
  return {
    put(p) {
      if (items.has(p.id)) return
      items.set(p.id, p)
      for (const fn of listeners) fn()
    },
    get: (id) => items.get(id),
    has: (id) => items.has(id),
    list: (kind) => [...items.values()].filter(p => !kind || p.kind === kind),
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}
