import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { stages } from '../content/registry'
import { checkInputs, resolveParams, type ParamValues, type Stage } from '../sim/pipeline/stage'
import type { DataProduct, QA } from '../sim/products'
import { game, toast } from '../scene/game'
import { pipeline } from '../workers/client'
import { workerTiles } from '../scene/skyData'
import { describe, shortId } from './describe'
import ImageView from './ImageView'
import Plot from './Plot'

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
function candidates(stage: Stage, inputName: string, products: DataProduct[]): DataProduct[] {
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

/**
 * The workbench: your data products, a viewer, and the analysis stages you
 * can run on them. Every run makes new products with their provenance; the
 * diagnostics are what a pipeline scientist would look at.
 */
export default function Workbench({ onClose, where = 'laptop' }: { onClose: () => void, where?: 'laptop' | 'console' }) {
  const products = useProducts()
  const stageList = [...stages.values()]
  const [stageId, setStageId] = useState(stageList[0]?.id ?? '')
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

  return (
    <div className={`panel workbench ${where}`}>
      <header>
        <h2>{where === 'console' ? 'Control room' : 'Field laptop'}</h2>
        <button onClick={onClose}>Close <kbd>B</kbd></button>
      </header>
      <div className="columns">
        <section className="products">
          <h3>Data products</h3>
          {products.length === 0 && <p className="note">Nothing yet. Take some frames with your camera (<kbd>O</kbd>).</p>}
          <ul>
            {products.slice().reverse().map(p => (
              <li key={p.id} className={p.id === viewing ? 'on' : ''} onClick={() => setViewing(p.id)}>
                <span>{describe(p)}</span>
                <span className="meta">
                  {p.qa && <span className={p.qa.passed ? 'good' : 'bad'}>{p.qa.passed ? '✓' : '✗'}</span>}
                  {' '}{shortId(p.id)}
                </span>
              </li>
            ))}
          </ul>
          {viewed && (
            <div className="provenance">
              <h4>Provenance</h4>
              <p>{viewed.stage.name} v{viewed.stage.version}</p>
              <p className="meta">from {viewed.inputs.length ? viewed.inputs.map(shortId).join(', ') : 'the telescope'}</p>
            </div>
          )}
        </section>
        <section className="viewer">
          {viewed ? <ImageView product={viewed} /> : <p className="note">Select a product to see it.</p>}
        </section>
        <section className="runner">
          <h3>Run a stage</h3>
          <select value={stageId} onChange={e => chooseStage(e.target.value)}>
            {stageList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <p className="note">{stage.description}</p>
          {stage.inputs.map(spec => {
            const list = candidates(stage, spec.name, products)
            const chosen = new Set(selection[spec.name] ?? [])
            const many = (spec.max ?? 1) > 1
            return (
              <fieldset key={spec.name}>
                <legend>{spec.label}{many ? ` (${spec.min ?? 1}–${spec.max})` : ''}</legend>
                {list.length === 0 && <p className="note bad">None available yet.</p>}
                {list.map(p => (
                  <label key={p.id} className="choice">
                    <input type={many ? 'checkbox' : 'radio'} name={spec.name} checked={chosen.has(p.id)}
                      onChange={e => setSelection(sel => ({
                        ...sel,
                        [spec.name]: many
                          ? (e.target.checked ? [...(sel[spec.name] ?? []), p.id] : (sel[spec.name] ?? []).filter(id => id !== p.id))
                          : [p.id],
                      }))} />
                    {describe(p)} <span className="meta">{shortId(p.id)}</span>
                  </label>
                ))}
              </fieldset>
            )
          })}
          {Object.keys(stage.params).length > 0 && (
            <fieldset>
              <legend>Parameters</legend>
              {Object.entries(stage.params).map(([key, spec]) => (
                <label key={key} className="param" title={spec.help}>
                  <span>{spec.label}{spec.type === 'number' && spec.unit ? ` (${spec.unit})` : ''}</span>
                  {spec.type === 'number' && (
                    <input type="number" value={params[key] as number} min={spec.min} max={spec.max} step={spec.step}
                      onChange={e => setParams(p => ({ ...p, [key]: Number(e.target.value) }))} />
                  )}
                  {spec.type === 'boolean' && (
                    <input type="checkbox" checked={params[key] as boolean}
                      onChange={e => setParams(p => ({ ...p, [key]: e.target.checked }))} />
                  )}
                  {spec.type === 'select' && (
                    <select value={params[key] as string} onChange={e => setParams(p => ({ ...p, [key]: e.target.value }))}>
                      {spec.options.map(o => <option key={o}>{o}</option>)}
                    </select>
                  )}
                </label>
              ))}
            </fieldset>
          )}
          {problems.length > 0 && <ul className="problems">{[...new Set(problems)].map(p => <li key={p}>{p}</li>)}</ul>}
          <button className="primary" disabled={problems.length > 0 || running} onClick={run}>
            {running ? 'Running…' : 'Run'}
          </button>
          {result && result.stage === stage.id && (
            <div className="diagnostics">
              <h4 className={result.qa.passed ? 'good' : 'bad'}>{result.qa.passed ? 'Checks passed' : 'Checks not passed'}</h4>
              <table className="kv"><tbody>
                {result.qa.diagnostics.filter(d => d.type === 'value').map(d => d.type === 'value' && (
                  <tr key={d.label} title={d.help}>
                    <td>{d.label}</td>
                    <td className={d.pass === undefined ? '' : d.pass ? 'good' : 'bad'}>{d.value}{d.unit ? ` ${d.unit}` : ''}</td>
                  </tr>
                ))}
              </tbody></table>
              {result.qa.diagnostics.map(d => d.type === 'curve' && <Plot key={d.label} curve={d} />)}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
