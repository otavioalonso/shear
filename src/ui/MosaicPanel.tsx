import { useState } from 'react'
import { mosaicCalibration } from '../content/mosaic'
import type { Instrument } from '../sim/optics/instrument'
import { submit } from '../sim/runner'
import { CLUSTER_SURVEY, SURVEY_RADIUS } from '../sim/sky/fields'
import { FOCUSER_RANGE, SPLITS, durationOf, surveying } from '../sim/world'
import { game, toast } from '../scene/game'
import SurveyPanel from './SurveyPanel'
import { hours, telescopeStatus, type Observing } from './observing'

/** Seconds of the lamp that fill this camera's pixels a third of the way. */
const FLAT_EXPOSURE = 5
const SCIENCE_EXPOSURE = 120
/** In 600 s the 4 m sees some 13 galaxies to the square arcminute well enough to measure their shapes. */
const SHAPE_EXPOSURE = 600
/** What a survey gives each field, and so the deep field it learns from (SurveyPanel.tsx). */
const SURVEY_EXPOSURE = 300

/** The controls of a mosaic camera: which filters, and a field of the sky or a calibration set. */
export default function MosaicPanel({ obs, instrument }: { obs: Observing, instrument: Instrument }) {
  const { scope, marks, aim, setAim, field: width } = obs
  const runner = game.runner!, world = runner.world
  const names = instrument.filters!.map(f => f.filter.name)
  const products = game.products.list()
  const calibrated = names.filter(f => mosaicCalibration(products, scope, f))
  const taken = Object.values(world.jobs).filter(j => j.structureId === scope && j.request.frame === 'calibration').map(j => j.request.filter)
  const [frame, setFrame] = useState<'science' | 'calibration'>(() => (names.every(f => calibrated.includes(f) || taken.includes(f)) ? 'science' : 'calibration'))
  const [chosen, setChosen] = useState<string[]>(names)
  const [exposure, setExposure] = useState(SCIENCE_EXPOSURE)
  const s = world.structures[scope], lensing = (world.knowledge[game.localId] ?? []).includes('weak-lensing')
  const [survey, setSurvey] = useState(() => !!surveying(world, s))
  const field = marks.find(f => f.name === aim?.name)
  const status = telescopeStatus(world, scope)
  const [focuser, setFocuser] = useState(s.condition?.focuser ?? 0)
  const filters = names.filter(f => chosen.includes(f))
  const time = filters.length * durationOf({ frame, exposure: frame === 'science' ? exposure : FLAT_EXPOSURE, filter: 'g', ra: 0, dec: 0, rotation: 0 })
  const missing = filters.filter(f => !calibrated.includes(f) && !taken.includes(f))

  const go = () => {
    if (frame === 'science' && !aim) return
    if (s.condition && focuser !== s.condition.focuser) {
      submit(runner, { type: 'focus', player: game.localId, structureId: scope, position: focuser },
        r => { if (!r.ok) toast(`Cannot turn the focuser: ${r.error}`, 'bad') })
    }
    submit(runner, {
      type: 'observe', player: game.localId, id: `${game.localId}:${scope}:${world.tick}`, structureId: scope, filters,
      request: {
        frame, exposure: frame === 'science' ? exposure : FLAT_EXPOSURE, ra: aim?.ra ?? 0, dec: aim?.dec ?? 0, rotation: 0,
        ...(frame === 'science' && field ? { target: field.name } : {}),
      },
    }, r => toast(r.ok ? `${frame === 'science' ? field?.name ?? 'Exposing' : 'Calibration sets'}: ${filters.join(', ')}` : `Cannot observe: ${r.error}`, r.ok ? 'info' : 'bad'))
  }

  return (
    <>
      <p className="note">{instrument.name}</p>
      <div className="row">
        <button className={frame === 'science' && !survey ? 'on' : ''} onClick={() => { setSurvey(false); setFrame('science') }}>science</button>
        <button className={frame === 'calibration' && !survey ? 'on' : ''} onClick={() => { setSurvey(false); setFrame('calibration') }}>calibration</button>
        {lensing && <button className={survey ? 'on' : ''} onClick={() => setSurvey(true)}>survey</button>}
      </div>
      {survey ? <SurveyPanel scope={scope} filters={names} missing={names.filter(f => !calibrated.includes(f) && !taken.includes(f))} /> : <>
      <p className="note">
        {frame === 'science'
          ? `${width.toFixed(0)}′ across: the full Moon would just fit, as it looks from Earth. Each filter's exposure is taken in ${SPLITS} parts, to tell cosmic rays from stars.`
          : 'Five bias frames and five of the lamp through each filter. Its master frames are made for you.'}
      </p>
      <div className="row filters">
        {names.map(f => (
          <button key={f} className={chosen.includes(f) ? 'on' : ''} title={calibrated.includes(f) ? 'calibrated' : 'no calibration set yet'}
            onClick={() => setChosen(c => (c.includes(f) ? c.filter(x => x !== f) : [...c, f]))}>
            {f}{calibrated.includes(f) ? ' ✓' : ''}
          </button>
        ))}
      </div>
      {frame === 'science' && <>
        <label>Point at <select value={field?.name ?? ''} onChange={e => { const m = marks.find(x => x.name === e.target.value); if (m) setAim(m) }}>
          {!field && <option value="">the point you chose on the chart</option>}
          {[false, true].map(c => (
            <optgroup key={+c} label={c ? 'Clusters of galaxies' : 'Deep fields'}>
              {marks.filter(f => !!f.cluster === c).map(f => <option key={f.name} value={f.name}>{f.label}</option>)}
            </optgroup>
          ))}
        </select></label>
        <label>Exposure per filter (s) <input type="number" min={1} max={1800} step={1} value={exposure}
          onChange={e => setExposure(Math.max(1, Math.min(1800, Number(e.target.value) || 1)))} /></label>
      </>}
      {s.condition && (
        <label>Focuser (mm) <input type="number" min={FOCUSER_RANGE[0]} max={FOCUSER_RANGE[1]} step={0.01} value={focuser}
          onChange={e => setFocuser(+Math.max(FOCUSER_RANGE[0], Math.min(FOCUSER_RANGE[1], Number(e.target.value) || 0)).toFixed(3))} /></label>
      )}
      {frame === 'science' && field?.cluster && exposure < SHAPE_EXPOSURE && (
        <p className="note">To see how the cluster bends the light of the faint galaxies behind it, give it {SHAPE_EXPOSURE} s or more.</p>
      )}
      {frame === 'science' && lensing && field && !field.cluster && exposure < SURVEY_EXPOSURE && (
        <p className="note">To learn a survey's recipe on this field, give it as long as the survey's: {SURVEY_EXPOSURE} s is a good measure.</p>
      )}
      {s.condition && s.condition.dust > 0 && <p className="note bad">The mirror is dusty: about {Math.round(s.condition.dust * 100)} % of it is covered. Go up to it and press C to clean it.</p>}
      {frame === 'science' && missing.length > 0 && <p className="note bad">No calibration set in {missing.join(', ')} yet: these exposures wait until you take one.</p>}
      <table className="kv"><tbody>
        {frame === 'science' && <>
          {field && <tr><td>Redshifts on record</td><td>within {field.cluster ? `${Math.round(CLUSTER_SURVEY.radius * 60)}′` : `${SURVEY_RADIUS}°`} of its centre</td></tr>}
        </>}
        <tr><td>Takes</td><td>{hours(time)}</td></tr>
      </tbody></table>
      <div className="row expose">
        <button className="primary" onClick={go} disabled={!filters.length || status.busy || (frame === 'science' && !aim)}>Expose</button>
        <span className="note">{status.text}</span>
      </div>
      </>}
    </>
  )
}
