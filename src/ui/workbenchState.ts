import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { stages } from '../content/registry'
import { checkInputs, parsePairs, resolveParams, type ParamValues, type Stage } from '../sim/pipeline/stage'
import type { SourceCatalog } from '../content/products'
import { plateReferences, scorePlate, type PlateModel, type PlateRef, type PlateScore } from '../content/stages/plate-solve'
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

/** The groups (telescopes) that products for this stage come from, newest first; empty if it does not group them. */
export function groupsOf(stage: Stage, products: DataProduct[]): string[] {
  const spec = stage.inputs.find(i => i.group)
  return spec ? [...new Set(candidates(stage, spec.name, products).map(spec.group!))] : []
}

/** Default choice: the newest candidates of one group, as many as the input takes. */
export function defaultSelection(stage: Stage, products: DataProduct[], group = groupsOf(stage, products)[0]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const spec of stage.inputs) {
    const max = spec.max ?? Math.max(1, spec.min ?? 1)
    out[spec.name] = candidates(stage, spec.name, products).filter(p => !spec.group || spec.group(p) === group).slice(0, max).map(p => p.id)
  }
  return out
}

/** Everything one workbench session holds: the products, the chosen stage and inputs, the last result. */
export function useWorkbench() {
  const products = useProducts()
  const stageList = [...stages.values()]
  const known = new Set(game.runner?.world.knowledge[game.localId] ?? [])
  /** Stages are earned: those whose knowledge you lack are shown, but locked. */
  const isLocked = (st: Stage) => (st.requires ?? []).some(r => !known.has(r))
  // Start on a stage you can run now, if there is one.
  const [stageId, setStageId] = useState(() => (stageList.filter(st => !isLocked(st)).find(st => {
    const sel = defaultSelection(st, products)
    const ins = Object.fromEntries(st.inputs.map(spec => [spec.name,
      (sel[spec.name] ?? []).map(id => game.products.get(id)).filter((p): p is DataProduct => !!p)]))
    return checkInputs(st, ins).length === 0
  }) ?? stages.get('master-bias') ?? stageList[0])?.id ?? '')
  const stage = stages.get(stageId)!
  const [selection, setChosen] = useState<Record<string, string[]>>(() => defaultSelection(stage, products))
  // Until you choose inputs yourself the choice follows what there is: you sit here while the frames come in.
  const [byHand, setByHand] = useState(false)
  const setSelection: typeof setChosen = f => { setByHand(true); setChosen(f) }
  const [params, setParams] = useState<ParamValues>(() => resolveParams(stage))
  const [viewing, setViewing] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ stage: string, qa: QA } | null>(null)

  const chooseStage = (id: string) => {
    const next = stages.get(id)!
    setStageId(id)
    setParams(resolveParams(next))
    setChosen(defaultSelection(next, products))
    setByHand(false)
    setResult(null)
  }
  // The telescope whose products are chosen, among those there are.
  const groups = groupsOf(stage, products)
  const group = (() => {
    for (const spec of stage.inputs) {
      const p = spec.group && game.products.get(selection[spec.name]?.[0] ?? '')
      if (p) return spec.group!(p)
    }
    return groups[0]
  })()
  const chooseGroup = (g: string) => setChosen(sel => {
    const fresh = defaultSelection(stage, products, g)
    return Object.fromEntries(stage.inputs.map(spec => [spec.name, spec.group ? fresh[spec.name] : sel[spec.name] ?? []]))
  })
  // As new products appear: the newest of them, or, once you have chosen (or paired stars on a frame), only what is still empty.
  const keep = byHand || parsePairs(params.pairs).length > 0
  useEffect(() => {
    setChosen(sel => {
      const fresh = defaultSelection(stage, products, group)
      if (!keep) return fresh
      const out = { ...sel }
      for (const k of Object.keys(fresh)) if (!out[k]?.length) out[k] = fresh[k]
      return out
    })
  }, [products, stage, group, keep])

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

  const plate = usePlate(stage, selection, params, setParams)

  return {
    products, stageList, stageId, stage, chooseStage, selection, setSelection, params, setParams,
    viewing, setViewing, viewed, running, result, run, inputs, problems, isLocked, plate, groups, group, chooseGroup,
  }
}

export type WorkbenchState = ReturnType<typeof useWorkbench>

/** Where the chart of known stars sits before any pairs pin it: a shift (pixels) and a turn (deg). */
export interface ChartPose { dx: number, dy: number, rot: number }

export interface PlateState {
  cat: SourceCatalog
  catId: string
  refs: PlateRef[]
  pairs: [number, string][]
  setPairs: (f: (p: [number, string][]) => [number, string][]) => void
  chart: ChartPose
  setChart: (f: (c: ChartPose) => ChartPose) => void
  selected: string | null
  setSelected: (id: string | null) => void
  /** The live solution from your pairs, with the model you chose (and a linear one to place the chart). */
  score: PlateScore
  placement: PlateScore
}

/**
 * Plate solving by hand: the frame's catalog, the chart of known stars,
 * your pairs (kept in the stage's `pairs` parameter, so running the stage
 * uses exactly them) and the live fit, the same code the stage runs.
 */
function usePlate(stage: Stage, selection: Record<string, string[]>, params: ParamValues,
  setParams: (f: (p: ParamValues) => ParamValues) => void): PlateState | null {
  const [chart, setChart] = useState<ChartPose>({ dx: 0, dy: 0, rot: 0 })
  const [selected, setSelected] = useState<string | null>(null)
  const active = stage.id === 'plate-solve'
  const catId = active ? selection.sources?.[0] : undefined
  const product = catId ? game.products.get(catId) : undefined
  const cat = product?.data as SourceCatalog | undefined
  const sky = game.sky
  const refs = useMemo(() => (cat && sky ? plateReferences(sky, cat.header, cat.width, cat.height) : []), [cat, sky])
  // A new frame starts a new chart.
  useEffect(() => { setChart({ dx: 0, dy: 0, rot: 0 }); setSelected(null) }, [catId])
  const pairsJson = (params.pairs as string | undefined) ?? '[]'
  const pairs = useMemo(() => parsePairs(pairsJson), [pairsJson])
  const model = (params.model as PlateModel | undefined) ?? 'linear'
  const { score, placement } = useMemo(() => {
    const none: PlateScore = { fit: null, residuals: [], rms: NaN, loo: NaN }
    if (!cat) return { score: none, placement: none }
    const byId = new Map(refs.map(r => [r.id, r]))
    const pts = pairs.filter(([i, id]) => i < cat.x.length && byId.has(id))
      .map(([i, id]) => ({ x: cat.x[i], y: cat.y[i], xi: byId.get(id)!.xi, eta: byId.get(id)!.eta }))
    const cx = (cat.width - 1) / 2, cy = (cat.height - 1) / 2
    const score = scorePlate(pts, model, cx, cy)
    return { score, placement: model === 'linear' ? score : scorePlate(pts, 'linear', cx, cy) }
  }, [cat, refs, pairs, model])
  if (!active || !cat || !catId) return null
  const setPairs = (f: (p: [number, string][]) => [number, string][]) =>
    setParams(p => ({ ...p, pairs: JSON.stringify(f(parsePairs(p.pairs))) }))
  return { cat, catId, refs, pairs, setPairs, chart, setChart, selected, setSelected, score, placement }
}
