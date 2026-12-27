import { useMemo, useState } from 'react'
import { Vector3 } from 'three'
import { instruments } from '../content/registry'
import { radecToVector, vectorToRadec } from '../sim/astro/frames'
import { julianDate } from '../sim/astro/time'
import { DEG } from '../sim/astro/constants'
import { submit } from '../sim/runner'
import { FOCUSER_RANGE, altitudeAt, bodyOf, worldTime, type ObservationRequest } from '../sim/world'
import { game, toast } from '../scene/game'
import { telescopesHere } from './actions'
import { telescopeName } from './describe'
import MosaicPanel from './MosaicPanel'
import ProgrammePanel from './ProgrammePanel'
import { fillTime, pixelScaleArcsec } from '../sim/optics/instrument'
import { MIN_EXPOSURE, nearbyStars } from './targets'

const DEFAULT_EXPOSURE: Record<Exclude<ObservationRequest['frame'], 'calibration'>, number> = { science: 30, bias: 0, flat: 5, dark: 30 }

/**
 * Choose a frame type and an exposure. Science frames point where you were
 * looking when you opened the dialog.
 */
export default function ObserveDialog({ onClose }: { onClose: () => void }) {
  const [scopes] = useState(telescopesHere)
  const [scope, setScope] = useState(scopes[0])
  if (!scope) {
    return (
      <div className="panel dialog">
        <h2>Observe</h2>
        <p>Stand next to your telescope to use it. Follow the beacon to find one, and press <kbd>F</kbd> to claim it.</p>
        <button onClick={onClose}>Close</button>
      </div>
    )
  }
  const instrument = instruments.get(game.runner?.world.structures[scope]?.instrumentId ?? '')
  return (
    <div className="panel dialog">
      <h2>Observe</h2>
      {scopes.length > 1 && (
        <div className="row scopes">
          {scopes.map(id => <button key={id} className={id === scope ? 'on' : ''} onClick={() => setScope(id)}>{telescopeName(id)}</button>)}
        </div>
      )}
      {instrument?.chips ? <MosaicPanel key={scope} scope={scope} instrument={instrument} onClose={onClose} />
        : <Controls key={scope} scope={scope} onClose={onClose} />}
    </div>
  )
}

/** The controls of one telescope. */
function Controls({ scope, onClose }: { scope: string, onClose: () => void }) {
  const runner = game.runner!
  const [programme, setProgramme] = useState(() => Object.values(runner.world.programmes).some(p => p.structureId === scope))
  const [frame, setFrame] = useState<keyof typeof DEFAULT_EXPOSURE>('science')
  const [exposure, setExposure] = useState(DEFAULT_EXPOSURE.science)
  // Point where you look, or at a named star (for coming back to the same field).
  const [aim, setAim] = useState('look')
  const instrument = scope ? instruments.get(runner.world.structures[scope]?.instrumentId ?? '') : undefined
  const stars = useMemo(() => (game.sky && instrument
    ? nearbyStars(game.sky, julianDate(runner.world.universe.epochJD, worldTime(runner.world)), instrument) : []), [runner, instrument])

  const target = useMemo(() => {
    const world = runner.world
    const me = world.players[game.localId]
    const body = bodyOf(world, me.bodyId)
    const star = stars.find(s => s.id === aim)
    const dir = star
      ? radecToVector(star.ra * DEG, star.dec * DEG).applyMatrix3(body.icrsToInertial)
      : new Vector3().copy(game.lookDir)
    const icrs = vectorToRadec(dir.clone().applyMatrix3(body.inertialToIcrs))
    const ra = star ? star.ra : icrs.ra / DEG
    const dec = star ? star.dec : icrs.dec / DEG
    const s = scope ? world.structures[scope] : null
    const alt = s ? altitudeAt(body, worldTime(world), s.site, ra, dec) : NaN
    const sunSep = Math.acos(Math.max(-1, Math.min(1, dir.dot(game.sunDir)))) / DEG
    return { ra, dec, alt, sunSep }
  }, [runner, scope, aim, stars])
  // The brightest star the frame will hold: over a few fill times it bleeds down its columns.
  const flood = useMemo(() => {
    if (!game.sky || !instrument || frame !== 'science') return null
    const s = game.sky.reference({ ra: target.ra * DEG, dec: target.dec * DEG, radius: 0.07 * DEG, magLimit: 12 })
      .sort((a, b) => a.vmag - b.vmag)[0]
    return s && exposure > 100 * fillTime(instrument, s.vmag) ? s : null
  }, [instrument, frame, target, exposure])
  const condition = scope ? runner.world.structures[scope]?.condition : undefined
  const [focuser, setFocuser] = useState(condition?.focuser ?? 0)

  // Programmes come with First Light: before, there is nothing to reduce their frames with.
  const known = (runner.world.knowledge[game.localId] ?? []).includes('calibrated-imaging')
  const go = () => {
    const id = `${game.localId}:${scope}:${runner.world.tick}`
    // Turn the focuser first: commands apply in order, so the exposure sees the new setting.
    if (condition && focuser !== condition.focuser) {
      submit(runner, { type: 'focus', player: game.localId, structureId: scope, position: focuser },
        r => { if (!r.ok) toast(`Cannot turn the focuser: ${r.error}`, 'bad') })
    }
    submit(runner, {
      type: 'observe', player: game.localId, id, structureId: scope,
      request: { frame, exposure: frame === 'bias' ? 0 : exposure, ra: target.ra, dec: target.dec, rotation: 0 },
    }, r => toast(r.ok ? `Exposing: ${frame}${frame === 'bias' ? '' : `, ${exposure} s`}` : `Cannot observe: ${r.error}`, r.ok ? 'info' : 'bad'))
    onClose()
  }

  return (
    <>
      {instrument && <p className="note">{instrument.name}</p>}
      <div className="row">
        {(['science', 'bias', 'flat', 'dark'] as const).map(f => (
          <button key={f} className={f === frame && !programme ? 'on' : ''} onClick={() => { setProgramme(false); setFrame(f); setExposure(DEFAULT_EXPOSURE[f]) }}>
            {f}
          </button>
        ))}
        {known && <button className={programme ? 'on' : ''} onClick={() => setProgramme(true)}>programme</button>}
      </div>
      {programme ? <ProgrammePanel scope={scope} onClose={onClose} /> : <>
      <p className="note">
        {frame === 'science' && (aim === 'look' ? `Photograph the sky where you are looking: ${instrument ? ((instrument.detector.nx * pixelScaleArcsec(instrument)) / 60).toFixed(0) : 7}′ across, ${instrument && instrument.aperture < 2 ? 'two fifths of' : 'a quarter of'} the Moon's width as seen from Earth.` : 'Photograph the field around this star.')}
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
      {condition && condition.dust > 0 && <p className="note bad">The mirror is dusty: about {Math.round(condition.dust * 100)} % of it is covered. Press C to clean it.</p>}
      {frame === 'science' && stars.length > 0 && (
        <label>Point at <select value={aim} onChange={e => {
          setAim(e.target.value)
          setExposure(stars.find(s => s.id === e.target.value)?.exposure ?? DEFAULT_EXPOSURE.science)
        }}>
          <option value="look">where you look</option>
          {stars.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select></label>
      )}
      {flood && <p className="note bad">A star of V = {flood.vmag.toFixed(1)} is in this field. It will flood the detector and bleed down it: look beside it, or expose for less.</p>}
      {frame === 'science' && (
        <table className="kv"><tbody>
          <tr><td>RA</td><td>{(target.ra / 15).toFixed(3)} h</td></tr>
          <tr><td>Dec</td><td>{target.dec.toFixed(2)}°</td></tr>
          <tr><td>Altitude</td><td className={target.alt < 5 ? 'bad' : ''}>{target.alt.toFixed(1)}°</td></tr>
          <tr><td>From the Sun</td><td className={target.sunSep < 30 ? 'bad' : ''}>{target.sunSep.toFixed(0)}°</td></tr>
        </tbody></table>
      )}
      <div className="row">
        <button className="primary" onClick={go}>Expose</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      </>}
    </>
  )
}

