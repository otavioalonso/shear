import { useMemo, useState } from 'react'
import { Vector3 } from 'three'
import { instruments } from '../content/registry'
import { radecToVector, vectorToRadec } from '../sim/astro/frames'
import { julianDate } from '../sim/astro/time'
import { DEG } from '../sim/astro/constants'
import { submit } from '../sim/runner'
import { FOCUSER_RANGE, altitudeAt, bodyOf, worldTime, type ObservationRequest } from '../sim/world'
import { game, toast } from '../scene/game'
import { nearestTelescope } from './actions'
import { nearbyStars } from './targets'

const DEFAULT_EXPOSURE: Record<ObservationRequest['frame'], number> = { science: 10, bias: 0, flat: 5, dark: 10 }

/**
 * Choose a frame type and an exposure. Science frames point where you were
 * looking when you opened the dialog.
 */
export default function ObserveDialog({ onClose }: { onClose: () => void }) {
  const runner = game.runner!
  const scope = nearestTelescope()
  const [frame, setFrame] = useState<ObservationRequest['frame']>('science')
  const [exposure, setExposure] = useState(DEFAULT_EXPOSURE.science)
  // Point where you look, or at a named star (for coming back to the same field).
  const [aim, setAim] = useState('look')
  const stars = useMemo(() => (game.sky
    ? nearbyStars(game.sky, julianDate(runner.world.universe.epochJD, worldTime(runner.world))) : []), [runner])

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
  const instrument = scope ? instruments.get(runner.world.structures[scope]?.instrumentId ?? '') : undefined
  const condition = scope ? runner.world.structures[scope]?.condition : undefined
  const [focuser, setFocuser] = useState(condition?.focuser ?? 0)

  if (!scope) {
    return (
      <div className="panel dialog">
        <h2>Observe</h2>
        <p>Stand next to your telescope to use it. Follow the beacon to find one, and press <kbd>F</kbd> to claim it.</p>
        <button onClick={onClose}>Close</button>
      </div>
    )
  }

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
    <div className="panel dialog">
      <h2>Observe{instrument ? `: ${instrument.name}` : ''}</h2>
      <div className="row">
        {(['science', 'bias', 'flat', 'dark'] as const).map(f => (
          <button key={f} className={f === frame ? 'on' : ''} onClick={() => { setFrame(f); setExposure(DEFAULT_EXPOSURE[f]) }}>
            {f}
          </button>
        ))}
      </div>
      <p className="note">
        {frame === 'science' && (aim === 'look' ? 'Photograph the sky where you are looking.' : 'Photograph the field around this star.')}
        {frame === 'bias' && 'Shutter closed, zero seconds: the detector\'s offset and read noise.'}
        {frame === 'flat' && 'The calibration lamp lights the detector evenly: how each pixel responds.'}
        {frame === 'dark' && 'Shutter closed: the dark current that builds up during an exposure.'}
      </p>
      {frame !== 'bias' && (
        <label>Exposure (s) <input type="number" min={0.1} max={600} step={0.5} value={exposure}
          onChange={e => setExposure(Math.max(0.1, Math.min(600, Number(e.target.value) || 0.1)))} /></label>
      )}
      {condition && (
        <label>Focuser (mm) <input type="number" min={FOCUSER_RANGE[0]} max={FOCUSER_RANGE[1]} step={0.01} value={focuser}
          onChange={e => setFocuser(+Math.max(FOCUSER_RANGE[0], Math.min(FOCUSER_RANGE[1], Number(e.target.value) || 0)).toFixed(3))} /></label>
      )}
      {condition && condition.dust > 0 && <p className="note bad">The lens is dusty: about {Math.round(condition.dust * 100)} % of it is covered. Press C to clean it.</p>}
      {frame === 'science' && stars.length > 0 && (
        <label>Point at <select value={aim} onChange={e => setAim(e.target.value)}>
          <option value="look">where you look</option>
          {stars.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select></label>
      )}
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
    </div>
  )
}

