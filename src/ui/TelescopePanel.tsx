import { useMemo, useState } from 'react'
import { DEG } from '../sim/astro/constants'
import { submit } from '../sim/runner'
import { FOCUSER_RANGE, type ObservationRequest } from '../sim/world'
import { game, toast } from '../scene/game'
import { telescopeName } from './describe'
import MosaicPanel from './MosaicPanel'
import ProgrammePanel from './ProgrammePanel'
import { fillTime } from '../sim/optics/instrument'
import { telescopeStatus, type Observing } from './observing'
import { MIN_EXPOSURE } from './targets'

const DEFAULT_EXPOSURE: Record<Exclude<ObservationRequest['frame'], 'calibration'>, number> = { science: 30, bias: 0, flat: 5, dark: 30 }

/**
 * The telescope's controls, on a console's right-hand monitor: the camera's
 * frames and exposures, the focuser, and programmes. The left one shows
 * where it is to point (SkyChart.tsx). All observing is done from here.
 */
export default function TelescopePanel({ obs }: { obs: Observing }) {
  const { scopes, scope, setScope, instrument } = obs
  if (!scope || !instrument) return <p className="note">No telescope of yours answers from here.</p>
  return (
    <section className="telescope">
      {scopes.length > 1 && (
        <div className="row scopes">
          {scopes.map(id => <button key={id} className={id === scope ? 'on' : ''} onClick={() => setScope(id)}>{telescopeName(id)}</button>)}
        </div>
      )}
      {instrument.chips ? <MosaicPanel key={scope} obs={obs} instrument={instrument} /> : <Controls key={scope} obs={obs} />}
    </section>
  )
}

/** The controls of a telescope with a single-chip camera. */
function Controls({ obs }: { obs: Observing }) {
  const runner = game.runner!, { scope, marks, aim, setAim, field } = obs
  const instrument = obs.instrument!
  const [programme, setProgramme] = useState(() => Object.values(runner.world.programmes).some(p => p.structureId === scope))
  const [frame, setFrame] = useState<keyof typeof DEFAULT_EXPOSURE>('science')
  const [exposure, setExposure] = useState(DEFAULT_EXPOSURE.science)
  const status = telescopeStatus(runner.world, scope)
  const star = marks.find(m => m.name === aim?.name)
  // A star picked by name, here or on the chart, suggests how long to expose for it.
  const [suggested, setSuggested] = useState(star?.name)
  if (star?.name !== suggested) {
    setSuggested(star?.name)
    if (frame === 'science') setExposure(star?.exposure ?? DEFAULT_EXPOSURE.science)
  }
  // The brightest star the frame will hold: over a few fill times it bleeds down its columns.
  const flood = useMemo(() => {
    if (!game.sky || !aim || frame !== 'science') return null
    const s = game.sky.reference({ ra: aim.ra * DEG, dec: aim.dec * DEG, radius: 0.07 * DEG, magLimit: 12 })
      .sort((a, b) => a.vmag - b.vmag)[0]
    return s && exposure > 100 * fillTime(instrument, s.vmag) ? s : null
  }, [instrument, frame, aim, exposure])
  const condition = runner.world.structures[scope]?.condition
  const [focuser, setFocuser] = useState(condition?.focuser ?? 0)

  // Programmes come with First Light: before, there is nothing to reduce their frames with.
  const known = (runner.world.knowledge[game.localId] ?? []).includes('calibrated-imaging')
  const go = () => {
    if (frame === 'science' && !aim) return
    const id = `${game.localId}:${scope}:${runner.world.tick}`
    // Turn the focuser first: commands apply in order, so the exposure sees the new setting.
    if (condition && focuser !== condition.focuser) {
      submit(runner, { type: 'focus', player: game.localId, structureId: scope, position: focuser },
        r => { if (!r.ok) toast(`Cannot turn the focuser: ${r.error}`, 'bad') })
    }
    submit(runner, {
      type: 'observe', player: game.localId, id, structureId: scope,
      request: { frame, exposure: frame === 'bias' ? 0 : exposure, ra: aim?.ra ?? 0, dec: aim?.dec ?? 0, rotation: 0 },
    }, r => toast(r.ok ? `Exposing: ${frame}${frame === 'bias' ? '' : `, ${exposure} s`}` : `Cannot observe: ${r.error}`, r.ok ? 'info' : 'bad'))
  }

  return (
    <>
      <p className="note">{instrument.name}</p>
      <div className="row">
        {(['science', 'bias', 'flat', 'dark'] as const).map(f => (
          <button key={f} className={f === frame && !programme ? 'on' : ''} onClick={() => { setProgramme(false); setFrame(f); setExposure((f === 'science' && star?.exposure) || DEFAULT_EXPOSURE[f]) }}>
            {f}
          </button>
        ))}
        {known && <button className={programme ? 'on' : ''} onClick={() => setProgramme(true)}>programme</button>}
      </div>
      {programme ? <ProgrammePanel scope={scope} /> : <>
      <p className="note">
        {frame === 'science' && `Photograph ${star ? 'the field around this star' : 'the field you chose on the chart'}: ${field.toFixed(0)}′ across, ${instrument.aperture < 2 ? 'two fifths of' : 'a quarter of'} the Moon's width as seen from Earth.`}
        {frame === 'bias' && 'Shutter closed, zero seconds: the detector\'s offset and read noise.'}
        {frame === 'flat' && 'The calibration lamp lights the detector evenly: how each pixel responds.'}
        {frame === 'dark' && 'Shutter closed: the dark current that builds up during an exposure.'}
      </p>
      {frame !== 'bias' && (
        <label>Exposure (s) <input type="number" min={MIN_EXPOSURE} max={600} step={0.1} value={exposure}
          onChange={e => setExposure(Math.max(MIN_EXPOSURE, Math.min(600, Number(e.target.value) || MIN_EXPOSURE)))} /></label>
      )}
      {condition && (
        <label>Focuser (mm) <input type="number" min={FOCUSER_RANGE[0]} max={FOCUSER_RANGE[1]} step={0.01} value={focuser}
          onChange={e => setFocuser(+Math.max(FOCUSER_RANGE[0], Math.min(FOCUSER_RANGE[1], Number(e.target.value) || 0)).toFixed(3))} /></label>
      )}
      {condition && condition.dust > 0 && <p className="note bad">The mirror is dusty: about {Math.round(condition.dust * 100)} % of it is covered. Go up to it and press C to clean it.</p>}
      {frame === 'science' && marks.length > 0 && (
        <label>Point at <select value={star?.name ?? ''} onChange={e => { const m = marks.find(x => x.name === e.target.value); if (m) setAim(m) }}>
          {!star && <option value="">{aim ? 'the point you chose on the chart' : 'click the sky chart, or choose a star'}</option>}
          {marks.map(m => <option key={m.name} value={m.name}>{m.label}</option>)}
        </select></label>
      )}
      {flood && <p className="note bad">A star of V = {flood.vmag.toFixed(1)} is in this field. It will flood the detector and bleed down it: point beside it with the finder, or expose for less.</p>}
      <div className="row expose">
        <button className="primary" onClick={go} disabled={status.busy || (frame === 'science' && !aim)}>Expose</button>
        <span className="note">{status.text}</span>
      </div>
      </>}
    </>
  )
}

