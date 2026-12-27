import { useMemo, useState } from 'react'
import { vectorToRadec } from '../sim/astro/frames'
import { DEG } from '../sim/astro/constants'
import { mosaicCalibration } from '../content/mosaic'
import { fieldWidth, type Instrument } from '../sim/optics/instrument'
import { submit } from '../sim/runner'
import { SURVEY_RADIUS } from '../sim/sky/fields'
import { FOCUSER_RANGE, SPLITS, altitudeAt, bodyOf, durationOf, worldTime } from '../sim/world'
import { game, toast } from '../scene/game'
import { deepFields } from './targets'
import { useTick } from './useUi'

/** Seconds of the lamp that fill this camera's pixels a third of the way. */
const FLAT_EXPOSURE = 5
const SCIENCE_EXPOSURE = 120

const hours = (s: number) => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : `${(s / 3600).toFixed(1)} h`)

/** The controls of a mosaic camera: which filters, and a field of the sky or a calibration set. */
export default function MosaicPanel({ scope, instrument, onClose }: { scope: string, instrument: Instrument, onClose: () => void }) {
  useTick(1000)
  const runner = game.runner!, world = runner.world
  const names = instrument.filters!.map(f => f.filter.name)
  const products = game.products.list()
  const calibrated = names.filter(f => mosaicCalibration(products, scope, f))
  const taken = Object.values(world.jobs).filter(j => j.structureId === scope && j.request.frame === 'calibration').map(j => j.request.filter)
  const [frame, setFrame] = useState<'science' | 'calibration'>(() => (names.every(f => calibrated.includes(f) || taken.includes(f)) ? 'science' : 'calibration'))
  const [chosen, setChosen] = useState<string[]>(names)
  const [exposure, setExposure] = useState(SCIENCE_EXPOSURE)
  const fields = useMemo(() => deepFields(runner.world, scope), [runner, scope])
  const [aim, setAim] = useState(() => fields[0]?.name ?? 'look')
  const s = world.structures[scope]
  const body = bodyOf(world, s.bodyId)
  const [look] = useState(() => {
    const { ra, dec } = vectorToRadec(game.lookDir.clone().applyMatrix3(body.inertialToIcrs))
    return { ra: ra / DEG, dec: dec / DEG }
  })
  const field = fields.find(f => f.name === aim)
  const at = field ?? look
  const alt = altitudeAt(body, worldTime(world), s.site, at.ra, at.dec)
  const [focuser, setFocuser] = useState(s.condition?.focuser ?? 0)
  const filters = names.filter(f => chosen.includes(f))
  const time = filters.length * durationOf({ frame, exposure: frame === 'science' ? exposure : FLAT_EXPOSURE, filter: 'g', ra: 0, dec: 0, rotation: 0 })
  const missing = filters.filter(f => !calibrated.includes(f) && !taken.includes(f))

  const go = () => {
    if (s.condition && focuser !== s.condition.focuser) {
      submit(runner, { type: 'focus', player: game.localId, structureId: scope, position: focuser },
        r => { if (!r.ok) toast(`Cannot turn the focuser: ${r.error}`, 'bad') })
    }
    submit(runner, {
      type: 'observe', player: game.localId, id: `${game.localId}:${scope}:${world.tick}`, structureId: scope, filters,
      request: {
        frame, exposure: frame === 'science' ? exposure : FLAT_EXPOSURE, ra: at.ra, dec: at.dec, rotation: 0,
        ...(frame === 'science' && field ? { target: field.name } : {}),
      },
    }, r => toast(r.ok ? `${frame === 'science' ? field?.name ?? 'Exposing' : 'Calibration sets'}: ${filters.join(', ')}` : `Cannot observe: ${r.error}`, r.ok ? 'info' : 'bad'))
    onClose()
  }

  return (
    <>
      <p className="note">{instrument.name}</p>
      <div className="row">
        <button className={frame === 'science' ? 'on' : ''} onClick={() => setFrame('science')}>science</button>
        <button className={frame === 'calibration' ? 'on' : ''} onClick={() => setFrame('calibration')}>calibration</button>
      </div>
      <p className="note">
        {frame === 'science'
          ? `${fieldWidth(instrument).toFixed(0)}′ across: the full Moon would just fit, as it looks from Earth. Each filter's exposure is taken in ${SPLITS} parts, to tell cosmic rays from stars.`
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
        <label>Point at <select value={aim} onChange={e => setAim(e.target.value)}>
          {fields.map(f => <option key={f.name} value={f.name}>{f.name}, {f.note}{f.rises > 0 ? ` (up in ${hours(f.rises)})` : ''}</option>)}
          <option value="look">where you look</option>
        </select></label>
        <label>Exposure per filter (s) <input type="number" min={1} max={1800} step={1} value={exposure}
          onChange={e => setExposure(Math.max(1, Math.min(1800, Number(e.target.value) || 1)))} /></label>
      </>}
      {s.condition && (
        <label>Focuser (mm) <input type="number" min={FOCUSER_RANGE[0]} max={FOCUSER_RANGE[1]} step={0.01} value={focuser}
          onChange={e => setFocuser(+Math.max(FOCUSER_RANGE[0], Math.min(FOCUSER_RANGE[1], Number(e.target.value) || 0)).toFixed(3))} /></label>
      )}
      {s.condition && s.condition.dust > 0 && <p className="note bad">The mirror is dusty: about {Math.round(s.condition.dust * 100)} % of it is covered. Press C to clean it.</p>}
      {frame === 'science' && missing.length > 0 && <p className="note bad">No calibration set in {missing.join(', ')} yet: these exposures wait until you take one.</p>}
      <table className="kv"><tbody>
        {frame === 'science' && <>
          <tr><td>RA, Dec</td><td>{(at.ra / 15).toFixed(3)} h, {at.dec.toFixed(2)}°</td></tr>
          <tr><td>Altitude</td><td className={alt < 5 ? 'bad' : ''}>{alt.toFixed(1)}°</td></tr>
          {field && <tr><td>Redshifts on record</td><td>within {SURVEY_RADIUS}° of its centre</td></tr>}
        </>}
        <tr><td>Takes</td><td>{hours(time)}</td></tr>
      </tbody></table>
      <div className="row">
        <button className="primary" onClick={go} disabled={!filters.length}>Expose</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </>
  )
}
