import { KIND, type CalibratedCatalog } from '../content/products'
import type { ReactNode } from 'react'
import type { DataProduct, Diagnostic } from '../sim/products'
import { describe, isAutomatic, shortId, telescopeName } from './describe'
import ImageView from './ImageView'
import Plot from './Plot'
import { MIN_PAIRS } from '../content/stages/plate-solve'
import PlateChart from './PlateChart'
import { candidates, useWorkbench, type WorkbenchState } from './workbenchState'


/** Your data products, newest first, and where the selected one came from. */
export function ProductsPanel({ wb }: { wb: WorkbenchState }) {
  const { products, viewing, setViewing, viewed } = wb
  const nights = programmeFrames(products)
  return (
    <section className="products">
      <h3>Data products</h3>
      {products.length === 0 && <p className="note">Nothing yet. Take some frames: sit at a console in the control room, Telescope.</p>}
      <ul>
        {nights.map(n => (
          <li key={n.key} className={n.newest.id === viewing ? 'on' : ''} onClick={() => setViewing(n.newest.id)}>
            <span>{n.label}</span><span className="meta">{n.count} frame{n.count === 1 ? '' : 's'}</span>
          </li>
        ))}
        {products.filter(p => !isAutomatic(p)).reverse().map(p => (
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
          <p className="meta">from {viewed.inputs.length ? `${viewed.inputs.slice(0, 12).map(shortId).join(', ')}${viewed.inputs.length > 12 ? ` and ${viewed.inputs.length - 12} more` : ''}` : 'the telescope'}</p>
        </div>
      )}
    </section>
  )
}

/** The catalogs of programmes' frames, one line for each star or field a telescope follows. */
function programmeFrames(products: DataProduct[]) {
  const out = new Map<string, { key: string, label: string, count: number, newest: DataProduct }>()
  for (const p of products) {
    if (!isAutomatic(p)) continue
    const h = (p.data as CalibratedCatalog).header
    const key = `${h.structureId}/${h.target}`
    const old = out.get(key)
    out.set(key, { key, label: `${h.target} (${telescopeName(h.structureId)})`, count: (old?.count ?? 0) + 1, newest: p })
  }
  return [...out.values()].reverse()
}

/** What an image cannot show (light curves, a relation): the stage's own plots. */
function Findings({ product }: { product: DataProduct }) {
  const d = product.qa?.diagnostics ?? []
  return (
    <div className="findings">
      <h3>{describe(product)}</h3>
      <Numbers diagnostics={d} />
      <div className="plots">{d.map(c => c.type === 'curve' && <Plot key={c.label} curve={c} />)}</div>
    </div>
  )
}

const PLOTTED: string[] = [KIND.LIGHT_CURVES, KIND.VARIABLE_CATALOG, KIND.PERIOD_LUMINOSITY, KIND.GALAXY_DISTANCE,
  KIND.MOSAIC_CALIBRATION, KIND.COLOUR_CATALOG, KIND.PHOTOMETRIC_REDSHIFTS]

/** The selected product: an image (catalogs drawn over theirs), or its plots. */
export function ViewerPanel({ wb }: { wb: WorkbenchState }) {
  const { viewed, plate } = wb
  // Plate solving: the viewer becomes the chart.
  if (plate) return <section className="viewer plate"><PlateChart plate={plate} /></section>
  return (
    <section className="viewer">
      {viewed ? (PLOTTED.includes(viewed.kind) || isAutomatic(viewed) ? <Findings product={viewed} /> : <ImageView product={viewed} />) : <p className="note">Select a product to see it.</p>}
    </section>
  )
}

/** Plate solving: how to, your pairs, and the live fit (the same numbers the stage will report). */
function PlatePanel({ plate }: { plate: NonNullable<WorkbenchState['plate']> }) {
  const { pairs, score, selected, setPairs, setSelected, placement } = plate
  const px = (v: number) => (Number.isFinite(v) ? `${v.toFixed(2)} px` : '—')
  const looGood = score.loo < 0.5
  return (
    <div className="plate-panel">
      <ol className="steps note">
        <li className={placement.fit ? 'done' : ''}>Drag the chart until its stars sit on yours (shift-drag or scroll to turn it).</li>
        <li className={pairs.length >= 3 ? 'done' : ''}>Click a chart star, then the detection that is it.</li>
        <li className={pairs.length >= MIN_PAIRS ? 'done' : ''}>Six pairs or more, spread across the frame; then save.</li>
      </ol>
      {selected && <p className="note">Pairing <b>{selected}</b>: click its detection (or the star again to let go).</p>}
      <table className="kv"><tbody>
        <tr><td>Pairs</td><td className={pairs.length >= MIN_PAIRS ? 'good' : ''}>{pairs.length}</td></tr>
        <tr><td>Scatter about the fit</td><td>{px(score.rms)}</td></tr>
        <tr title="Each pair predicted by a fit to the others: if much worse than the scatter, the model is too free for your pairs.">
          <td>Predicting each from the others</td><td className={Number.isFinite(score.loo) ? (looGood ? 'good' : 'bad') : ''}>{px(score.loo)}</td>
        </tr>
      </tbody></table>
      {pairs.length > 0 && (
        <ul className="pairs">
          {pairs.map(([i, id], k) => {
            const r = score.residuals[k]
            const off = r ? Math.hypot(r[0], r[1]) : NaN
            return (
              <li key={`${i}-${id}`}>
                <span>{id}</span>
                <span className={Number.isFinite(off) && off > 1 ? 'bad' : 'meta'}>{Number.isFinite(off) ? `${off.toFixed(2)} px` : ''}</span>
                <button onClick={() => setPairs(ps => ps.filter(([j]) => j !== i))} title="Remove this pair">✕</button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="row">
        <button onClick={() => { setPairs(() => []); setSelected(null) }} disabled={!pairs.length}>Clear pairs</button>
      </div>
    </div>
  )
}

/** A stage's numbers, in a table. */
function Numbers({ diagnostics }: { diagnostics: Diagnostic[] }) {
  return (
    <table className="kv"><tbody>
      {diagnostics.map(d => d.type === 'value' && (
        <tr key={d.label} title={d.help}>
          <td>{d.label}</td>
          <td className={d.pass === undefined ? '' : d.pass ? 'good' : 'bad'}>{d.value}{d.unit ? ` ${d.unit}` : ''}</td>
        </tr>
      ))}
    </tbody></table>
  )
}

/** A long list, folded away behind its summary. */
function Folded({ when, summary, children }: { when: boolean, summary: string, children: ReactNode }) {
  return when ? <details><summary>{summary}</summary>{children}</details> : <>{children}</>
}

/** Choose a stage, its inputs and parameters, run it, and read its diagnostics. */
export function StagePanel({ wb }: { wb: WorkbenchState }) {
  const { products, stageList, stageId, stage, chooseStage, selection, setSelection, params, setParams,
    running, result, run, problems, isLocked, plate, groups, group, chooseGroup } = wb
  return (
    <section className="runner">
      <h3>Run a stage</h3>
      <select value={stageId} onChange={e => chooseStage(e.target.value)}>
        {stageList.map(s => (
          <option key={s.id} value={s.id} disabled={isLocked(s)}>{s.name}{isLocked(s) ? ' (learn it by hand first)' : ''}</option>
        ))}
      </select>
      <p className="note">{stage.description}</p>
      {groups.length > 1 && (
        <label className="param"><span>{groups.some(g => g.includes('|')) ? 'Field' : 'Telescope'}</span>
          <select value={group} onChange={e => chooseGroup(e.target.value)}>
            {groups.map(g => <option key={g} value={g}>{g.split('|')[1] ?? telescopeName(g)}</option>)}
          </select>
        </label>
      )}
      {stage.inputs.map(spec => {
        const list = candidates(stage, spec.name, products).filter(p => !spec.group || spec.group(p) === group)
        const chosen = new Set(selection[spec.name] ?? [])
        const many = (spec.max ?? 1) > 1
        return (
          <fieldset key={spec.name}>
            <legend>{spec.label}{many ? ` (${spec.min ?? 1}–${spec.max})` : ''}</legend>
            {list.length === 0 && <p className="note bad">None available yet.</p>}
            <Folded when={list.length > 12} summary={`${chosen.size} of ${list.length} chosen`}>{list.map(p => (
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
            ))}</Folded>
          </fieldset>
        )
      })}
      {Object.keys(stage.params).length > 0 && (
        <fieldset>
          <legend>Parameters</legend>
          {Object.entries(stage.params).filter(([, spec]) => spec.type !== 'pairs').map(([key, spec]) => (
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
      {plate && <PlatePanel plate={plate} />}
      {problems.length > 0 && <ul className="problems">{[...new Set(problems)].map(p => <li key={p}>{p}</li>)}</ul>}
      <button className="primary" disabled={problems.length > 0 || running} onClick={run}>
        {running ? 'Running…' : plate ? 'Save the solution' : 'Run'}
      </button>
      {result && result.stage === stage.id && (
        <div className="diagnostics">
          <h4 className={result.qa.passed ? 'good' : 'bad'}>{result.qa.passed ? 'Checks passed' : 'Checks not passed'}</h4>
          <Numbers diagnostics={result.qa.diagnostics} />
          {result.qa.diagnostics.map(d => d.type === 'curve' && <Plot key={d.label} curve={d} />)}
        </div>
      )}
    </section>
  )
}

/**
 * The workbench on your field laptop: your data products, a viewer, and
 * the analysis stages you can run on them. Every run makes new products
 * with their provenance; the diagnostics are what a pipeline scientist
 * would look at. (At a control-room console the same panels are on the
 * monitors: ConsoleSeat.tsx.)
 */
export default function Workbench({ onClose }: { onClose: () => void }) {
  const wb = useWorkbench()
  return (
    <div className="panel workbench laptop">
      <header>
        <h2>Field laptop</h2>
        <button onClick={onClose}>Close <kbd>B</kbd></button>
      </header>
      <div className="columns">
        <ProductsPanel wb={wb} />
        <ViewerPanel wb={wb} />
        <StagePanel wb={wb} />
      </div>
    </div>
  )
}
