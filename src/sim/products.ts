import { contentHash, type Json } from './hash'

/**
 * A data product: any result of an analysis stage (an image, a catalog, a PSF
 * model, a shear catalog, a two-point vector, a posterior...).
 *
 * Its id is a hash of what it is and how it was made (kind, schema, the stage
 * with its version and parameters, the ids of its inputs, and the data),
 * not of who made it or when. So:
 *  - the same computation run by two players gives the same id, which is how
 *    independent reproduction is recognised;
 *  - any change to inputs, parameters or data changes the id;
 *  - provenance is the graph of input ids, back to raw observations.
 */
export interface StageRef {
  name: string
  version: string
  params: Json
}

export interface DataProduct<T = unknown> {
  id: string
  kind: string
  schema: number
  stage: StageRef
  inputs: string[]
  data: T
  /** Who made this copy, and at which world tick. Not part of the id. */
  createdBy: string
  createdTick: number
}

export interface MakeProductOptions {
  stage: StageRef
  inputs?: string[]
  createdBy: string
  createdTick: number
  schema?: number
}

function productId(kind: string, schema: number, stage: StageRef, inputs: string[], data: unknown): string {
  return contentHash({ kind, schema, stage, inputs, data })
}

export function makeProduct<T>(kind: string, data: T, opts: MakeProductOptions): DataProduct<T> {
  const schema = opts.schema ?? 1
  const inputs = [...(opts.inputs ?? [])]
  return {
    id: productId(kind, schema, opts.stage, inputs, data),
    kind,
    schema,
    stage: opts.stage,
    inputs,
    data,
    createdBy: opts.createdBy,
    createdTick: opts.createdTick,
  }
}

/** True if the product's id matches its content (it has not been altered). */
export function verifyProduct(p: DataProduct): boolean {
  return p.id === productId(p.kind, p.schema, p.stage, p.inputs, p.data)
}

/**
 * Every product the given one depends on, inputs before the products that
 * use them, ending with the product itself. Throws if an input is missing.
 */
export function provenance(id: string, store: ReadonlyMap<string, DataProduct>): DataProduct[] {
  const out: DataProduct[] = []
  const seen = new Set<string>()
  const visit = (pid: string) => {
    if (seen.has(pid)) return
    seen.add(pid)
    const p = store.get(pid)
    if (!p) throw new Error(`missing product ${pid}`)
    for (const input of p.inputs) visit(input)
    out.push(p)
  }
  visit(id)
  return out
}
