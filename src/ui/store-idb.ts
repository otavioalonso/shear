import type { ProductStore } from '../sim/pipeline/store'
import type { DataProduct } from '../sim/products'

/**
 * A ProductStore that keeps products in IndexedDB, so a player's master
 * frames and catalogs survive a reload.
 *
 * Reads stay synchronous: products live in memory as in the memory store,
 * and IndexedDB is written behind (each put queues one write) and read once
 * at startup. Startup loading is asynchronous and does not hold up the first
 * frame: saved products appear in the store (and subscribers are told) when
 * they have been read, one record per event so the page keeps drawing.
 *
 * Products go in as they are, typed arrays included (IndexedDB stores them by
 * structured clone, as raw bytes: a 1024² float32 frame takes 4 MB).
 */
export interface PersistentStoreOptions {
  /** IndexedDB to use (default: the browser's); null keeps products in memory only. */
  idb?: IDBFactory | null
  /** Database name (default 'shear-products'). */
  name?: string
  /** Which products to save (default all). Others are kept in memory only. */
  keep?: (p: DataProduct) => boolean
  /** Erase the saved products and start empty (a fresh game). */
  clear?: boolean
  /** Called when the database cannot be opened, read or written. */
  onError?: (err: Error) => void
}

export interface PersistentProductStore extends ProductStore {
  /** Settles once saved products have been loaded (or loading failed). */
  readonly loaded: Promise<void>
  /** Settles once every put so far has been written. */
  flush(): Promise<void>
  close(): void
}

const STORE = 'products'
const VERSION = 1

export function createPersistentStore(opts: PersistentStoreOptions = {}): PersistentProductStore {
  const items = new Map<string, DataProduct>()
  const listeners = new Set<() => void>()
  const notify = () => { for (const fn of listeners) fn() }
  const keep = opts.keep ?? (() => true)
  const report = (err: unknown) => {
    const e = err instanceof Error ? err : new Error(String(err))
    if (opts.onError) opts.onError(e)
    else console.warn('Product store:', e)
  }
  const factory = opts.idb === undefined ? (typeof indexedDB === 'undefined' ? null : indexedDB) : opts.idb

  let db: IDBDatabase | null = null
  let closed = false
  const loaded: Promise<void> = (async () => {
    if (!factory) return
    try {
      db = await openDb(factory, opts.name ?? 'shear-products')
      if (closed) { db.close(); db = null; return }
      if (opts.clear) await clearAll(db)
      else if (await loadAll(db, items)) notify()
    } catch (err) {
      report(err)
    }
  })()

  // Writes run one after another, after loading (so a clear cannot erase them).
  let writes: Promise<void> = loaded

  return {
    loaded,
    put(p) {
      if (items.has(p.id)) return
      items.set(p.id, p)
      notify()
      if (!factory || !keep(p)) return
      writes = writes.then(() => (db ? writeOne(db, p) : undefined)).catch(report)
    },
    get: (id) => items.get(id),
    has: (id) => items.has(id),
    list: (kind) => [...items.values()].filter(p => !kind || p.kind === kind),
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    flush: () => writes,
    close() {
      closed = true
      void writes.then(() => { db?.close(); db = null })
    },
  }
}

function openDb(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => {
      const db = req.result
      // Another tab wants a newer schema: let it, rather than block it.
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => reject(req.error ?? new Error('cannot open the product database'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('product database error'))
    tx.onabort = () => reject(tx.error ?? new Error('product database write aborted'))
  })
}

/** Read every saved product into `items` (skipping ids already there); true if any were added. */
function loadAll(db: IDBDatabase, items: Map<string, DataProduct>): Promise<boolean> {
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).openCursor()
  let added = false
  // A cursor delivers one record per event, so the page can draw between
  // records rather than wait for all of them at once.
  req.onsuccess = () => {
    const cursor = req.result
    if (!cursor) return
    const p = cursor.value as DataProduct
    if (typeof p?.id === 'string' && typeof p.kind === 'string' && !items.has(p.id)) {
      items.set(p.id, p)
      added = true
    }
    cursor.continue()
  }
  return done(tx).then(() => added)
}

function clearAll(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).clear()
  return done(tx)
}

function writeOne(db: IDBDatabase, p: DataProduct): Promise<void> {
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).put(p)
  return done(tx)
}
