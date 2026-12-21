import { describe, shortId } from './describe'
import ImageView from './ImageView'
import Plot from './Plot'
import { MIN_PAIRS } from '../content/stages/plate-solve'
import PlateChart from './PlateChart'
import { candidates, useWorkbench, type WorkbenchState } from './workbenchState'


/** Your data products, newest first, and where the selected one came from. */
export function ProductsPanel({ wb }: { wb: WorkbenchState }) {
  const { products, viewing, setViewing, viewed } = wb
  return (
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
  )
}

/** The selected product, as an image (catalogs drawn over theirs). */
export function ViewerPanel({ wb }: { wb: WorkbenchState }) {
  const { viewed, plate } = wb
  // Plate solving: the viewer becomes the chart.
  if (plate) return <section className="viewer plate"><PlateChart plate={plate} /></section>
  return (
    <section className="viewer">
      {viewed ? <ImageView product={viewed} /> : <p className="note">Select a product to see it.</p>}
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

/** Choose a stage, its inputs and parameters, run it, and read its diagnostics. */
export function StagePanel({ wb }: { wb: WorkbenchState }) {
  const { products, stageList, stageId, stage, chooseStage, selection, setSelection, params, setParams,
    running, result, run, problems, isLocked, plate } = wb
  return (
    <section className="runner">
      <h3>Run a stage</h3>
      <select value={stageId} onChange={e => chooseStage(e.target.value)}>
        {stageList.map(s => (
          <option key={s.id} value={s.id} disabled={isLocked(s)}>{s.name}{isLocked(s) ? ' (learn it by hand first)' : ''}</option>
        ))}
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
