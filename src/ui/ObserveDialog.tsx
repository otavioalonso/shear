import { useMemo, useState } from 'react'
import { Vector3 } from 'three'
import { vectorToRadec } from '../sim/astro/frames'
import { DEG } from '../sim/astro/constants'
import { submit } from '../sim/runner'
import { altitudeAt, bodyOf, worldTime, type ObservationRequest } from '../sim/world'
import { game, toast } from '../scene/game'
import { nearestTelescope } from './actions'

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

  const target = useMemo(() => {
    const world = runner.world
    const me = world.players[game.localId]
    const body = bodyOf(world, me.bodyId)
    const icrs = new Vector3().copy(game.lookDir).applyMatrix3(body.inertialToIcrs)
    const { ra, dec } = vectorToRadec(icrs)
    const s = scope ? world.structures[scope] : null
    const alt = s ? altitudeAt(body, worldTime(world), s.site, ra / DEG, dec / DEG) : NaN
    const sunSep = Math.acos(Math.max(-1, Math.min(1, game.lookDir.dot(game.sunDir)))) / DEG
    return { ra: ra / DEG, dec: dec / DEG, alt, sunSep }
  }, [runner, scope])

  if (!scope) {
    return (
      <div className="panel dialog">
        <h2>Observe</h2>
        <p>Stand next to your camera to use it. Press <kbd>T</kbd> to set one up here.</p>
        <button onClick={onClose}>Close</button>
      </div>
    )
  }

  const go = () => {
    const id = `${game.localId}:${scope}:${runner.world.tick}`
    submit(runner, {
      type: 'observe', player: game.localId, id, structureId: scope,
      request: { frame, exposure: frame === 'bias' ? 0 : exposure, ra: target.ra, dec: target.dec, rotation: 0 },
    }, r => toast(r.ok ? `Exposing: ${frame}${frame === 'bias' ? '' : `, ${exposure} s`}` : `Cannot observe: ${r.error}`, r.ok ? 'info' : 'bad'))
    onClose()
  }

  return (
    <div className="panel dialog">
      <h2>Observe</h2>
      <div className="row">
        {(['science', 'bias', 'flat', 'dark'] as const).map(f => (
          <button key={f} className={f === frame ? 'on' : ''} onClick={() => { setFrame(f); setExposure(DEFAULT_EXPOSURE[f]) }}>
            {f}
          </button>
        ))}
      </div>
      <p className="note">
        {frame === 'science' && 'Photograph the sky where you are looking.'}
        {frame === 'bias' && 'Shutter closed, zero seconds: the detector\'s offset and read noise.'}
        {frame === 'flat' && 'The calibration lamp lights the detector evenly: how each pixel responds.'}
        {frame === 'dark' && 'Shutter closed: the dark current that builds up during an exposure.'}
      </p>
      {frame !== 'bias' && (
        <label>Exposure (s) <input type="number" min={0.1} max={600} step={0.5} value={exposure}
          onChange={e => setExposure(Math.max(0.1, Math.min(600, Number(e.target.value) || 0.1)))} /></label>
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

