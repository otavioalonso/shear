import { useState } from 'react'
import { DAY } from '../sim/astro/constants'
import { julianDate } from '../sim/astro/time'
import { submit } from '../sim/runner'
import { cannotSkip, MAX_WAIT, worldTime } from '../sim/world'
import { game, toast } from '../scene/game'
import { useTick } from './useUi'

/** Calendar date (UTC) of a Julian date. */
function calendar(jd: number): string {
  return new Date((jd - 2440587.5) * DAY * 1000).toISOString().slice(0, 10)
}

const CHOICES = [1, 7, 30, 100, 365]

/**
 * Wait: let days or months pass while you stand still. The world jumps
 * ahead in one step (sim/world.ts, skipAhead); long baselines such as a
 * parallax need it.
 */
export default function WaitDialog({ onClose }: { onClose: () => void }) {
  useTick(250)
  const runner = game.runner!
  const world = runner.world
  const [days, setDays] = useState(30)
  const blocked = cannotSkip(world)
  const jd = julianDate(world.universe.epochJD, worldTime(world))
  const maxDays = MAX_WAIT / DAY

  const go = () => {
    submit(runner, { type: 'wait', player: game.localId, seconds: days * DAY },
      r => toast(r.ok ? `${days} days pass. It is now ${calendar(julianDate(world.universe.epochJD, worldTime(world)))}.`
        : `Cannot wait: ${r.error}`, r.ok ? 'good' : 'bad'))
    onClose()
  }

  return (
    <div className="panel dialog">
      <h2>Wait</h2>
      <p className="note">
        Today is {calendar(jd)}. Stand still and let time pass: the asteroid moves along its orbit, about 84° a year.
      </p>
      <div className="row">
        {CHOICES.map(d => <button key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d} d</button>)}
      </div>
      <label>Days <input type="number" min={1} max={maxDays} step={1} value={days}
        onChange={e => setDays(Math.max(1, Math.min(maxDays, Math.round(Number(e.target.value)) || 1)))} /></label>
      {blocked && <p className="note bad">You can only wait standing still on the ground ({blocked}).</p>}
      <div className="row">
        <button className="primary" disabled={!!blocked} onClick={go}>Wait</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}
