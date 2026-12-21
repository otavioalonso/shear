import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { stages } from '../content/registry'
import { checkInputs, resolveParams, type ParamValues, type Stage } from '../sim/pipeline/stage'
import type { DataProduct, QA } from '../sim/products'
import { game, toast, ui } from '../scene/game'
import { pipeline } from '../workers/client'
import { workerTiles } from '../scene/skyData'

function useProducts(): DataProduct[] {
  const store = game.products
  const list = useSyncExternalStore(
    fn => store.subscribe(fn),
    () => store.list().length,
  )
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => store.list().sort((a, b) => a.createdTick - b.createdTick), [list, store])
}

/** Candidates for one input of a stage: right kind, accepted, newest first. */
export function candidates(stage: Stage, inputName: string, products: DataProduct[]): DataProduct[] {
  const spec = stage.inputs.find(i => i.name === inputName)!
  return products.filter(p => p.kind === spec.kind && (!spec.accepts || spec.accepts(p))).reverse()
}

/** Default choice: the newest candidates, as many as the input takes. */
function defaultSelection(stage: Stage, products: DataProduct[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const spec of stage.inputs) {
    const max = spec.max ?? Math.max(1, spec.min ?? 1)
    out[spec.name] = candidates(stage, spec.name, products).slice(0, max).map(p => p.id)
  }
  return out
}

/** Everything one workbench session holds: the products, the chosen stage and inputs, the last result. */
export function useWorkbench() {
  const products = useProducts()
  const stageList = [...stages.values()]
  // Start on a stage you can run now, if there is one.
  const [stageId, setStageId] = useState(() => (stageList.find(st => {
    const sel = defaultSelection(st, products)
    const ins = Object.fromEntries(st.inputs.map(spec => [spec.name,
      (sel[spec.name] ?? []).map(id => game.products.get(id)).filter((p): p is DataProduct => !!p)]))
    return checkInputs(st, ins).length === 0
  }) ?? stages.get('master-bias') ?? stageList[0])?.id ?? '')
  const stage = stages.get(stageId)!
  const [selection, setSelection] = useState<Record<string, string[]>>(() => defaultSelection(stage, products))
  const [params, setParams] = useState<ParamValues>(() => resolveParams(stage))
  const [viewing, setViewing] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ stage: string, qa: QA } | null>(null)

  const chooseStage = (id: string) => {
    const next = stages.get(id)!
    setStageId(id)
    setParams(resolveParams(next))
    setSelection(defaultSelection(next, products))
    setResult(null)
  }
  // Fill empty inputs as new products appear.
  useEffect(() => {
    setSelection(sel => {
      const fresh = defaultSelection(stage, products)
      const out = { ...sel }
      for (const k of Object.keys(fresh)) if (!out[k]?.length) out[k] = fresh[k]
      return out
    })
  }, [products, stage])

  const inputs = Object.fromEntries(stage.inputs.map(spec => [
    spec.name, (selection[spec.name] ?? []).map(id => game.products.get(id)).filter((p): p is DataProduct => !!p),
  ]))
  const problems = checkInputs(stage, inputs)
  const viewed = viewing ? game.products.get(viewing) ?? null : null

  // The stage runs in a pipeline worker (workers/client.ts): the same code on
  // copies of the inputs, giving the same product ids, while this thread
  // keeps drawing.
  const run = () => {
    const catalog = game.catalog
    const world = game.runner?.world
    if (!catalog || !world) { toast('The star catalog is still loading.', 'bad'); return }
    setRunning(true)
    pipeline().run(catalog, {
      type: 'stage', seed: world.universe.seed, stageId: stage.id, inputs, params,
      meta: { createdBy: game.localId, createdTick: world.tick },
    }, workerTiles()).then(out => {
      for (const p of out.products) game.products.put(p)
      if (out.qa) setResult({ stage: stage.id, qa: out.qa })
      if (out.products[0]) setViewing(out.products[0].id)
      const passed = out.qa?.passed ?? false
      toast(`${stage.name}: ${passed ? 'checks passed' : 'checks not passed'}`, passed ? 'good' : 'bad')
    }).catch(err => {
      toast(`${stage.name} failed: ${(err as Error).message}`, 'bad')
    }).finally(() => setRunning(false))
  }

  // The control room's wall screen shows what you are looking at.
  useEffect(() => { ui.viewing = viewing }, [viewing])

  return {
    products, stageList, stageId, stage, chooseStage, selection, setSelection, params, setParams,
    viewing, setViewing, viewed, running, result, run, inputs, problems,
  }
}

export type WorkbenchState = ReturnType<typeof useWorkbench>
