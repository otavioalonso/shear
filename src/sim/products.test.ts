import { describe, it, expect } from 'vitest'
import { canonicalJson, contentHash } from './hash'
import { makeProduct, provenance, verifyProduct, type DataProduct } from './products'

const stage = { name: 'source-extraction', version: '1', params: { threshold: 1.5, deblend: 32 } }

describe('canonical JSON and hashing', () => {
  it('ignores key order and -0; typed arrays hash by type and bytes', () => {
    expect(canonicalJson({ b: 1, a: { d: -0, c: [1, 2] } })).toBe('{"a":{"c":[1,2],"d":0},"b":1}')
    expect(contentHash(new Float32Array([1, 2]))).toBe(contentHash(new Float32Array([1, 2])))
    expect(contentHash(new Float32Array([1, 2]))).not.toBe(contentHash(new Float32Array([1, 3])))
    expect(contentHash(new Float32Array([1, 2]))).not.toBe(contentHash(new Float64Array([1, 2])))
    expect(contentHash({ x: 1, y: 2 })).toBe(contentHash({ y: 2, x: 1 }))
    expect(contentHash({ x: 1, y: 2 })).not.toBe(contentHash({ x: 1, y: 3 }))
  })

  it('refuses values that have no stable JSON form', () => {
    expect(() => contentHash({ x: NaN })).toThrow()
    expect(() => contentHash({ f: () => 0 })).toThrow()
  })
})

describe('data products', () => {
  const raw = makeProduct('image', { pixels: [1, 2, 3] }, {
    stage: { name: 'observe', version: '1', params: { exposure: 30 } }, createdBy: 'alice', createdTick: 10,
  })

  it('the same computation by different players at different times has the same id', () => {
    const a = makeProduct('catalog', [[1, 2]], { stage, inputs: [raw.id], createdBy: 'alice', createdTick: 100 })
    const b = makeProduct('catalog', [[1, 2]], { stage, inputs: [raw.id], createdBy: 'bob', createdTick: 900 })
    expect(a.id).toBe(b.id)
  })

  it('a different parameter, input or result gives a different id', () => {
    const base = makeProduct('catalog', [[1, 2]], { stage, inputs: [raw.id], createdBy: 'a', createdTick: 0 })
    const otherParam = makeProduct('catalog', [[1, 2]], {
      stage: { ...stage, params: { threshold: 2, deblend: 32 } }, inputs: [raw.id], createdBy: 'a', createdTick: 0,
    })
    const otherInput = makeProduct('catalog', [[1, 2]], { stage, inputs: ['x'], createdBy: 'a', createdTick: 0 })
    const otherData = makeProduct('catalog', [[1, 3]], { stage, inputs: [raw.id], createdBy: 'a', createdTick: 0 })
    expect(new Set([base.id, otherParam.id, otherInput.id, otherData.id]).size).toBe(4)
  })

  it('detects tampering', () => {
    const p = makeProduct('catalog', [[1, 2]], { stage, inputs: [raw.id], createdBy: 'a', createdTick: 0 })
    expect(verifyProduct(p)).toBe(true)
    expect(verifyProduct({ ...p, data: [[1, 2.0001]] })).toBe(false)
  })

  it('walks provenance back to raw data, inputs first', () => {
    const cat = makeProduct('catalog', [[1, 2]], { stage, inputs: [raw.id], createdBy: 'a', createdTick: 0 })
    const psf = makeProduct('psf-model', { order: 2 }, {
      stage: { name: 'psf', version: '1', params: { order: 2 } }, inputs: [cat.id, raw.id], createdBy: 'a', createdTick: 0,
    })
    const store = new Map<string, DataProduct>([raw, cat, psf].map(p => [p.id, p]))
    expect(provenance(psf.id, store).map(p => p.kind)).toEqual(['image', 'catalog', 'psf-model'])
    store.delete(raw.id)
    expect(() => provenance(psf.id, store)).toThrow(/missing/)
  })
})
