import type { Instrument } from '../optics/instrument'
import { makeProduct, type DataProduct, type Diagnostic, type QA } from '../products'
import type { Image } from './image'
import type { SkyModel } from '../sky/model'

/**
 * An analysis stage: one workbench in the game, one step of a real pipeline.
 *
 * A stage declares what it consumes (inputs, by product kind), what the
 * player can tune (params, all with physical meaning and a default), and
 * what it makes. `run` must be a pure function of its inputs, params and
 * context: no clocks, no Math.random (use ctx.random(...)), no I/O. Then the
 * same run by two players gives the same product ids, which is how results
 * are reproduced and verified.
 *
 * Content lives one stage per file in src/content/stages/ and registers
 * itself (src/content/registry.ts); see AGENTS.md for how to add one.
 */
export interface Stage {
  id: string
  /** Bump when the algorithm changes: it is part of every product id. */
  version: string
  name: string
  /** One or two sentences for the player: what this does and why it matters. */
  description: string
  inputs: StageInput[]
  params: Record<string, ParamSpec>
  /**
   * Knowledge needed before a player may run it (ids of the knowledge
   * graph): automatic versions of work first done by hand are earned.
   */
  requires?: string[]
  /** Does it go back to the pixels of its exposures (ctx.reread)? */
  rereads?: boolean
  outputKinds: string[]
  run(inputs: Record<string, DataProduct[]>, params: ParamValues, ctx: StageContext): StageOutput
}

export interface StageInput {
  name: string
  label: string
  kind: string
  /** How many products this input takes (default exactly 1). */
  min?: number
  max?: number
  /** Further restriction, e.g. only bias frames. */
  accepts?: (p: DataProduct) => boolean
  /**
   * What must match across a stage's inputs: every product given to inputs
   * that define a group must be of the same one (e.g. all from one
   * telescope). The workbench offers whole groups at a time.
   */
  group?: (p: DataProduct) => string
}

export type ParamSpec =
  | { type: 'number', label: string, default: number, min?: number, max?: number, step?: number, unit?: string, help?: string }
  | { type: 'boolean', label: string, default: boolean, help?: string }
  | { type: 'select', label: string, default: string, options: string[], help?: string }
  /**
   * Pairings the player made by hand, of an item of an input (by index)
   * with a named thing (e.g. a detection with a catalog star), as JSON:
   * [[index, "name"], ...]. Set by a dedicated tool, not typed.
   */
  | { type: 'pairs', label: string, help?: string }

export type ParamValues = Record<string, number | boolean | string>

export interface StageContext {
  sky: SkyModel
  instrument(id: string): Instrument | undefined
  /**
   * One chip of a mosaic exposure again, detrended: its frames are not kept,
   * but can be made again from the job at any time (content/mosaic.ts).
   * Only for stages with `rereads`.
   */
  reread?(exposure: DataProduct, chip: number): Image
  /** A deterministic random source for this run, e.g. for injecting fake sources. */
  random: () => number
}

export interface StageOutput {
  outputs: { kind: string, data: unknown }[]
  diagnostics: Diagnostic[]
  passed: boolean
}

/** Fill defaults and clamp numbers into range; unknown keys are dropped. */
export function resolveParams(stage: Stage, given: Partial<ParamValues> = {}): ParamValues {
  const out: ParamValues = {}
  for (const [key, spec] of Object.entries(stage.params)) {
    const v = given[key]
    if (spec.type === 'number') {
      let x = typeof v === 'number' && Number.isFinite(v) ? v : spec.default
      if (spec.min !== undefined) x = Math.max(spec.min, x)
      if (spec.max !== undefined) x = Math.min(spec.max, x)
      out[key] = x
    } else if (spec.type === 'boolean') {
      out[key] = typeof v === 'boolean' ? v : spec.default
    } else if (spec.type === 'pairs') {
      out[key] = JSON.stringify(parsePairs(v))
    } else {
      out[key] = typeof v === 'string' && spec.options.includes(v) ? v : spec.default
    }
  }
  return out
}

/** Check that `inputs` satisfies the stage's declared inputs; returns problems, empty if fine. */
export function checkInputs(stage: Stage, inputs: Record<string, DataProduct[]>): string[] {
  const problems: string[] = []
  const groups = new Set<string>()
  for (const spec of stage.inputs) {
    const list = inputs[spec.name] ?? []
    const min = spec.min ?? 1
    const max = spec.max ?? Math.max(1, min)
    if (list.length < min) problems.push(`${spec.label}: needs at least ${min}`)
    if (list.length > max) problems.push(`${spec.label}: takes at most ${max}`)
    for (const p of list) {
      if (p.kind !== spec.kind) problems.push(`${spec.label}: ${p.kind} is not a ${spec.kind}`)
      else if (spec.accepts && !spec.accepts(p)) problems.push(`${spec.label}: does not accept this ${p.kind}`)
      else if (spec.group) groups.add(spec.group(p))
    }
  }
  if (groups.size > 1) problems.push('these do not belong together: they come from different telescopes or fields')
  return problems
}

/**
 * Run a stage and wrap its outputs as data products, with provenance
 * (the stage, its version and resolved params, the input ids) and QA.
 */
export function runStage(
  stage: Stage,
  inputs: Record<string, DataProduct[]>,
  given: Partial<ParamValues>,
  ctx: Omit<StageContext, 'random'> & { random?: () => number, seedRandom: (seed: string) => () => number },
  meta: { createdBy: string, createdTick: number },
): { products: DataProduct[], qa: QA } {
  const problems = checkInputs(stage, inputs)
  if (problems.length) throw new Error(problems.join('; '))
  const params = resolveParams(stage, given)
  const inputIds = stage.inputs.flatMap(spec => (inputs[spec.name] ?? []).map(p => p.id))
  const random = ctx.seedRandom(JSON.stringify([stage.id, stage.version, params, inputIds]))
  const result = stage.run(inputs, params, { sky: ctx.sky, instrument: ctx.instrument, random, ...(stage.rereads && ctx.reread ? { reread: ctx.reread } : {}) })
  const qa: QA = { passed: result.passed, diagnostics: result.diagnostics }
  const products = result.outputs.map(o => makeProduct(o.kind, o.data, {
    stage: { name: stage.id, version: stage.version, params },
    inputs: inputIds,
    qa,
    ...meta,
  }))
  return { products, qa }
}

/** The pairs of a 'pairs' param: well-formed entries only, each index once, sorted by index. */
export function parsePairs(v: unknown): [number, string][] {
  let raw: unknown = v
  if (typeof v === 'string') {
    try { raw = JSON.parse(v) } catch { return [] }
  }
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: [number, string][] = []
  for (const e of raw) {
    if (!Array.isArray(e) || e.length !== 2) continue
    const [i, name] = e
    if (!Number.isInteger(i) || i < 0 || typeof name !== 'string' || !name || seen.has(i)) continue
    seen.add(i)
    out.push([i, name])
  }
  return out.sort((a, b) => a[0] - b[0])
}
