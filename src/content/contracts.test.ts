/**
 * Contracts every piece of content must meet. When you add a stage,
 * instrument or campaign, these run on it automatically.
 */
import { describe, it, expect } from 'vitest'
import { checkInputs, resolveParams, runStage } from '../sim/pipeline/stage'
import type { DataProduct } from '../sim/products'
import { stageContext } from '../testing/fixtures'
import { campaigns, instruments, stages } from './registry'

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const examples = import.meta.glob<{ example: () => Record<string, DataProduct[]> }>('./stages/*.example.ts', { eager: true })

describe('stages', () => {
  for (const stage of stages.values()) {
    describe(stage.id, () => {
      it('is well formed', () => {
        expect(stage.id).toMatch(ID)
        expect(stage.version).toMatch(/^\d+(\.\d+)*$/)
        expect(stage.name.length).toBeGreaterThan(2)
        expect(stage.description.length).toBeGreaterThan(20)
        expect(stage.outputKinds.length).toBeGreaterThan(0)
        expect(new Set(stage.inputs.map(i => i.name)).size).toBe(stage.inputs.length)
        for (const [key, spec] of Object.entries(stage.params)) {
          expect(key).toMatch(/^[a-zA-Z][a-zA-Z0-9]*$/)
          if (spec.type === 'number') {
            if (spec.min !== undefined) expect(spec.default).toBeGreaterThanOrEqual(spec.min)
            if (spec.max !== undefined) expect(spec.default).toBeLessThanOrEqual(spec.max)
          }
          if (spec.type === 'select') expect(spec.options).toContain(spec.default)
        }
        const defaults = resolveParams(stage)
        expect(resolveParams(stage, defaults)).toEqual(defaults)
      })

      it('has an example, and runs on it deterministically', () => {
        const ex = examples[`./stages/${stage.id}.example.ts`]
        expect(ex, `add src/content/stages/${stage.id}.example.ts exporting example()`).toBeDefined()
        const inputs = ex.example()
        expect(checkInputs(stage, inputs)).toEqual([])
        const meta = { createdBy: 'a', createdTick: 0 }
        const a = runStage(stage, inputs, {}, stageContext(), meta)
        const b = runStage(stage, inputs, {}, stageContext(), { createdBy: 'b', createdTick: 99 })
        expect(a.products.map(p => p.id)).toEqual(b.products.map(p => p.id))
        for (const p of a.products) expect(stage.outputKinds).toContain(p.kind)
        for (const d of a.qa.diagnostics) expect(d.label.length).toBeGreaterThan(0)
      }, 120_000)
    })
  }
})

describe('instruments', () => {
  for (const inst of instruments.values()) {
    it(`${inst.id} is physically sensible`, () => {
      expect(inst.id).toMatch(ID)
      expect(inst.aperture).toBeGreaterThan(0)
      expect(inst.focalLength).toBeGreaterThan(inst.aperture) // slower than f/1
      expect(inst.obstruction).toBeGreaterThanOrEqual(0)
      expect(inst.obstruction).toBeLessThan(1)
      expect(inst.throughput).toBeGreaterThan(0)
      expect(inst.throughput).toBeLessThanOrEqual(1)
      const d = inst.detector
      expect(d.nx * d.ny).toBeLessThanOrEqual(4096 * 4096)
      expect(d.pixelSize).toBeGreaterThan(1e-6)
      expect(d.pixelSize).toBeLessThan(1e-4)
      expect(d.fullWell / d.gain).toBeLessThanOrEqual(65535) // fits the 16-bit ADC
      expect(d.readNoise).toBeGreaterThan(0)
    })
  }
})

describe('stages that must be earned', () => {
  const granted = new Set([...campaigns.values()].flatMap(c => c.grants))
  for (const stage of stages.values()) {
    for (const r of stage.requires ?? []) {
      it(`${stage.id}: some campaign grants ${r}`, () => expect(granted).toContain(r))
    }
  }
})

describe('campaigns', () => {
  const granted = new Set([...campaigns.values()].flatMap(c => c.grants))
  for (const c of campaigns.values()) {
    it(`${c.id} is well formed and reachable`, () => {
      expect(c.id).toMatch(ID)
      expect(c.steps.length).toBeGreaterThan(0)
      expect(new Set(c.steps.map(s => s.id)).size).toBe(c.steps.length)
      for (const s of c.steps) expect(s.id).toMatch(ID)
      for (const r of c.requires) expect(granted, `nothing grants ${r}`).toContain(r)
      for (const g of c.grants) expect(g).toMatch(ID)
    })
  }
})
