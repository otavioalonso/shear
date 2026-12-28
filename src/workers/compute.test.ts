import { afterAll, describe, expect, it } from 'vitest'
import { stages } from '../content/registry'
import { ASTEROID_PARAMS, UNIVERSE_DEFAULTS } from '../sim/asteroid'
import type { Image } from '../sim/pipeline/image'
import { runStage } from '../sim/pipeline/stage'
import { verifyProduct, type DataProduct } from '../sim/products'
import type { Job } from '../sim/world'
import { loadCatalog } from '../testing/catalog'
import { DEG } from '../sim/astro/constants'
import { radecToVector } from '../sim/astro/frames'
import { vecToPix } from '../sim/sky/healpix'
import { FIELD, firstLightData, stageContext } from '../testing/fixtures'
import { createComputeClient, type WorkerLike } from './client'
import type { ComputeRequest } from './protocol'
import { serve, type PortLike } from './serve'
import { instruments } from '../content/registry'
import { getBody } from '../sim/body'
import { observationProduct } from '../sim/pipeline/observe'
import { createSkyModel } from '../sim/sky/model'
import { loadGaiaTiles } from '../testing/gaia'

/**
 * A pipeline "worker" on a real MessageChannel: every message goes through
 * the structured clone algorithm, exactly as with a Web Worker, but the
 * serving end runs on this thread so the test can run in Node.
 */
function channelWorker(): WorkerLike {
  const { port1, port2 } = new MessageChannel()
  serve(port2 as unknown as PortLike)
  const w: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: m => port1.postMessage(m),
    terminate: () => { port1.close(); port2.close() },
  }
  port1.onmessage = e => w.onmessage?.(e)
  return w
}

// The same jobs as the First Light fixture (src/testing/fixtures.ts), which
// computes its products on this thread.
const job = (id: string, frame: Job['request']['frame'], exposure: number): Job => ({
  id, kind: 'observation', owner: 'p', structureId: 'scope', startTick: 1000, endTick: 1000,
  request: { frame, exposure, ...FIELD, rotation: 10 },
})
const observe = (j: Job): ComputeRequest => ({
  type: 'observe', universe: UNIVERSE_DEFAULTS, body: ASTEROID_PARAMS, job: j, instrumentId: 'prime-focus',
})
const stage = (stageId: string, inputs: Record<string, DataProduct[]>): ComputeRequest => ({
  type: 'stage', seed: UNIVERSE_DEFAULTS.seed, stageId, inputs, params: {}, meta: { createdBy: 'p', createdTick: 0 },
})

describe('pipeline workers', () => {
  const catalog = loadCatalog()
  const main = firstLightData()
  const client = createComputeClient({ spawn: channelWorker, size: 2 })
  afterAll(() => client.dispose())

  const one = async (req: ComputeRequest) => {
    const { products } = await client.run(catalog, req)
    expect(products).toHaveLength(1)
    return products[0]
  }

  it('reads out raw frames with the ids the main thread gives them', async () => {
    const got = await Promise.all([
      one(observe(job('b1', 'bias', 0))),
      one(observe(job('f2', 'flat', 5))),
      one(observe(job('sci', 'science', 30))),
    ])
    expect(got.map(p => p.id)).toEqual([main.biases[0].id, main.flats[1].id, main.science.id])
    for (const p of got) {
      // The id still matches the content after the trip through structured clone.
      expect(verifyProduct(p)).toBe(true)
      expect((p.data as Image).pixels).toBeInstanceOf(Float32Array)
    }
    expect((got[2].data as Image).pixels).toEqual((main.science.data as Image).pixels)
  }, 60_000)

  it('runs the First Light stages with the ids the main thread gives them', async () => {
    const masterBias = await one(stage('master-bias', { frames: main.biases }))
    expect(masterBias.id).toBe(main.masterBias.id)
    const masterFlat = await one(stage('master-flat', { frames: main.flats, bias: [masterBias] }))
    expect(masterFlat.id).toBe(main.masterFlat.id)
    const calibrated = await one(stage('detrend', { science: [main.science], bias: [masterBias], flat: [masterFlat] }))
    expect(calibrated.id).toBe(main.calibrated.id)
    const sources = await one(stage('source-extraction', { image: [calibrated] }))
    expect(sources.id).toBe(main.sources.id)
    const result = await client.run(catalog, stage('calibrate', { sources: [sources] }))
    expect(result.products[0].id).toBe(main.solved.id)
    expect(result.qa).toEqual(main.solved.qa)
  }, 30000) // whole frames through six stages: seconds alone, longer beside other tests

  it('gives the same result when the same frame is read out again (worker caches stay intact)', async () => {
    const a = await one(observe(job('f1', 'flat', 5)))
    const b = await one(observe(job('f1', 'flat', 5)))
    expect(a.id).toBe(main.flats[0].id)
    expect(b.id).toBe(a.id)
  })

  it('reports a stage error as a rejection, and keeps working', async () => {
    await expect(client.run(catalog, stage('master-bias', { frames: main.biases.slice(0, 1) })))
      .rejects.toThrow(/at least 3/)
    await expect(client.run(catalog, stage('no-such-stage', {}))).rejects.toThrow(/unknown stage/)
    expect((await one(observe(job('b2', 'bias', 0)))).id).toBe(main.biases[1].id)
  })

  it('runs on the calling thread when there are no workers, with the same ids', async () => {
    const inline = createComputeClient({ spawn: null })
    const { products } = await inline.run(catalog, stage('master-bias', { frames: main.biases }))
    expect(products[0].id).toBe(main.masterBias.id)
  })

  it('falls back to the calling thread when a worker fails to start', async () => {
    const broken = (): WorkerLike => {
      const w: WorkerLike = {
        onmessage: null, onerror: null,
        postMessage: () => { setTimeout(() => w.onerror?.({ message: 'cannot load' } as ErrorEvent), 0) },
      }
      return w
    }
    const warn = console.warn
    console.warn = () => {}
    try {
      const flaky = createComputeClient({ spawn: broken })
      const p = await flaky.run(catalog, observe(job('b3', 'bias', 0)))
      expect(p.products[0].id).toBe(main.biases[2].id)
      expect(flaky.pending).toBe(0)
    } finally {
      console.warn = warn
    }
  })
})

/**
 * Every registered stage, on its contract example (src/content/stages/
 * <id>.example.ts): the worker must give the products the main thread gives.
 * This fails for a stage whose outputs cannot cross to a worker (functions,
 * class instances), or that depends on anything but its inputs.
 */
describe('every stage in a worker', () => {
  const examples = import.meta.glob<{ example: () => Record<string, DataProduct[]> }>(
    '../content/stages/*.example.ts', { eager: true })
  const catalog = loadCatalog()
  const client = createComputeClient({ spawn: channelWorker, size: 1 })
  afterAll(() => client.dispose())
  const meta = { createdBy: 'p', createdTick: 0 }

  for (const s of stages.values()) {
    const ex = examples[`../content/stages/${s.id}.example.ts`]
    if (!ex) continue // the contract tests already require one
    it(`${s.id} gives the same products as on the main thread`, async () => {
      const inputs = ex.example()
      const here = runStage(s, inputs, {}, stageContext(), meta)
      const there = await client.run(catalog, { type: 'stage', seed: UNIVERSE_DEFAULTS.seed, stageId: s.id, inputs, params: {}, meta })
      expect(there.products.map(p => p.id)).toEqual(here.products.map(p => p.id))
      expect(there.qa).toEqual(here.qa)
      for (const p of there.products) expect(verifyProduct(p)).toBe(true)
    }, 120_000) // a stage and its example's inputs can take seconds, as in the contract tests
  }
})

describe('serve', () => {
  it('reports a result that cannot be posted instead of failing the worker', () => {
    const sent: unknown[] = []
    const port = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage(m: unknown) {
        // The first reply fails to clone, as a DataCloneError would.
        if (!sent.length && (m as { ok: boolean }).ok) { sent.push('refused'); throw new Error('could not be cloned') }
        sent.push(m)
      },
    }
    serve(port)
    port.onmessage!({ data: { type: 'init', catalog: loadCatalog() } } as MessageEvent)
    port.onmessage!({ data: { type: 'request', id: 7, request: observe(job('b1', 'bias', 0)) } } as MessageEvent)
    expect(sent).toEqual(['refused', { id: 7, ok: false, error: expect.stringMatching(/cannot leave the worker: could not be cloned/) }])
  })
})

describe('workers with real faint stars (Gaia tiles)', () => {
  it('make the same frame as the main thread with the same tiles, and not the simulated-only frame', async () => {
    const catalog = loadCatalog()
    const tiles = loadGaiaTiles()
    const index = tiles.index
    const all = Object.keys(index.tiles).map(Number).map(p => tiles.tile(p)!).filter(Boolean)
    const u = radecToVector(FIELD.ra * DEG, FIELD.dec * DEG)
    const here = vecToPix(index.order, u.x, u.y, u.z) // the tile the field lies in
    const j = job('gaia-sci', 'science', 30)
    const real = observationProduct(UNIVERSE_DEFAULTS, getBody(ASTEROID_PARAMS), j,
      instruments.get('prime-focus')!, createSkyModel(catalog, UNIVERSE_DEFAULTS.seed, tiles))
    const simulated = observationProduct(UNIVERSE_DEFAULTS, getBody(ASTEROID_PARAMS), j,
      instruments.get('prime-focus')!, createSkyModel(catalog, UNIVERSE_DEFAULTS.seed))
    expect(real.id).not.toBe(simulated.id)

    const client = createComputeClient({ spawn: channelWorker, size: 1 })
    try {
      // Tiles split over two requests: the worker must keep what it was sent before.
      const first = await client.run(catalog, observe(j), { index, tiles: all.filter(t => t.pix !== here) })
      const second = await client.run(catalog, observe(j), { index, tiles: all })
      expect(second.products[0].id).toBe(real.id)
      expect(first.products[0].id).not.toBe(real.id)
    } finally {
      client.dispose()
    }
  }, 120_000)
})
