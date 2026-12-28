import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { makeProduct, verifyProduct, type DataProduct } from '../sim/products'
import { createPersistentStore } from './store-idb'

const image = (seed: number, stage = 'master-bias') => makeProduct('image', {
  width: 4, height: 2, unit: 'ADU',
  pixels: Float32Array.from({ length: 8 }, (_, i) => seed + i / 3),
  mask: Uint8Array.from({ length: 8 }, (_, i) => i & 1),
  header: { frame: 'master-bias', exposure: 0 },
}, {
  stage: { name: stage, version: '1', params: { seed } }, inputs: ['a', 'b'],
  qa: { passed: true, diagnostics: [{ type: 'value', label: 'noise', value: 1.5, unit: 'ADU' }] },
  createdBy: 'p', createdTick: seed,
})

describe('IndexedDB product store', () => {
  it('keeps products across a reload, typed arrays and ids intact', async () => {
    const idb = new IDBFactory()
    const first = createPersistentStore({ idb })
    const a = image(1), b = image(2)
    first.put(a)
    first.put(b)
    first.put(a) // already there: no second write
    await first.flush()
    first.close()

    const second = createPersistentStore({ idb })
    expect(second.list()).toHaveLength(0) // loading is asynchronous: nothing blocks
    let told = 0
    second.subscribe(() => told++)
    await second.loaded
    expect(told).toBe(1) // one notification for the whole load
    expect(second.list().map(p => p.id).sort()).toEqual([a.id, b.id].sort())
    const back = second.get(a.id) as DataProduct<{ pixels: Float32Array, mask: Uint8Array }>
    expect(back.data.pixels).toBeInstanceOf(Float32Array)
    expect(back.data.mask).toBeInstanceOf(Uint8Array)
    expect(back.data.pixels).toEqual((a.data as { pixels: Float32Array }).pixels)
    expect(back.qa).toEqual(a.qa)
    expect(verifyProduct(back)).toBe(true)
    second.close()
  })

  it('saves only what `keep` accepts, but holds everything in memory', async () => {
    const idb = new IDBFactory()
    const keep = (p: DataProduct) => p.stage.name !== 'observe'
    const first = createPersistentStore({ idb, keep })
    const raw = image(3, 'observe'), derived = image(4)
    first.put(raw)
    first.put(derived)
    expect(first.has(raw.id) && first.has(derived.id)).toBe(true)
    await first.flush()
    first.close()

    const second = createPersistentStore({ idb, keep })
    await second.loaded
    expect(second.list().map(p => p.id)).toEqual([derived.id])
    second.close()
  })

  it('starts empty and erases the save when cleared (a fresh game), then saves again', async () => {
    const idb = new IDBFactory()
    const first = createPersistentStore({ idb })
    first.put(image(5))
    await first.flush()
    first.close()

    const fresh = createPersistentStore({ idb, clear: true })
    const c = image(6)
    fresh.put(c) // before the clear has finished: must not be erased by it
    await fresh.loaded
    expect(fresh.list().map(p => p.id)).toEqual([c.id])
    await fresh.flush()
    fresh.close()

    const after = createPersistentStore({ idb })
    await after.loaded
    expect(after.list().map(p => p.id)).toEqual([c.id])
    after.close()
  })

  it('merges saved products with ones put while loading', async () => {
    const idb = new IDBFactory()
    const first = createPersistentStore({ idb })
    const a = image(7)
    first.put(a)
    await first.flush()
    first.close()

    const second = createPersistentStore({ idb })
    const b = image(8)
    second.put(b)
    await second.loaded
    expect(second.list().map(p => p.id).sort()).toEqual([a.id, b.id].sort())
    second.close()
  })

  it('works in memory without IndexedDB, and reports write errors', async () => {
    const mem = createPersistentStore({ idb: null })
    mem.put(image(9))
    await mem.loaded
    await mem.flush()
    expect(mem.list()).toHaveLength(1)

    const errors: Error[] = []
    const store = createPersistentStore({ idb: new IDBFactory(), onError: e => errors.push(e) })
    const bad = { ...image(10), id: 'not-cloneable', data: { fn: () => 1 } } as DataProduct
    store.put(bad)
    await store.flush()
    expect(errors).toHaveLength(1)
    expect(store.has('not-cloneable')).toBe(true) // still usable in this session
    const ok = image(11)
    store.put(ok) // later writes still go through
    await store.flush()
    store.close()
  })
})
