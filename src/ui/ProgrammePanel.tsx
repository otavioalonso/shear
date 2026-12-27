import { useMemo, useState } from 'react'
import { instruments } from '../content/registry'
import { mastersOf } from '../content/reduce'
import { KIND } from '../content/products'
import { DAY } from '../sim/astro/constants'
import { MAX_TARGETS, MAX_VISITS, nextVisit } from '../sim/programme'
import { submit } from '../sim/runner'
import { bodyOf, worldTime } from '../sim/world'
import { game, toast } from '../scene/game'
import { programmeChoices } from './targets'
import { useTick } from './useUi'

/**
 * A telescope's observing programme: choose what to follow, how often and
 * how many times, and it does the rest; or see how the one it is running
 * gets on.
 */
export default function ProgrammePanel({ scope, onClose }: { scope: string, onClose: () => void }) {
  useTick(500)
  const runner = game.runner!, world = runner.world
  const s = world.structures[scope]
  const instrument = instruments.get(s.instrumentId ?? '')
  const running = Object.values(world.programmes).find(p => p.structureId === scope)
  const choices = useMemo(
    () => (game.sky && instrument ? programmeChoices(runner.world, scope, game.sky, instrument) : []), [runner, scope, instrument])
  const [chosen, setChosen] = useState<string[]>([])
  const [visits, setVisits] = useState(30)
  const [interval, setEvery] = useState(2)
  const masters = mastersOf(game.products.list(KIND.IMAGE), scope)
  const needMasters = !masters && (
    <p className="note bad">This telescope has no master bias and flat yet. Its frames wait until you have built them.</p>
  )

  if (running) {
    const next = nextVisit(bodyOf(world, s.bodyId), s.site, world.universe.epochJD, running, world.tick)
    const wait = next ? next.tick / 120 - worldTime(world) : 0
    return (
      <>
        <p className="note">
          Under way: every {(running.interval / DAY).toFixed(1)} days on average.{' '}
          {next && (wait > 60 ? `Next, ${running.targets[next.target].name} in ${duration(wait)}. Press Z to let time pass.` : `Now: ${running.targets[next.target].name}.`)}
        </p>
        {needMasters}
        <ul className="programme">
          {running.targets.map(g => (
            <li key={g.name}><span>{g.name}</span><progress max={running.visits} value={g.done} /><span className="meta">{g.done} / {running.visits}</span></li>
          ))}
        </ul>
        <div className="row">
          <button onClick={() => submit(runner, { type: 'stop-programme', player: game.localId, id: running.id },
            r => toast(r.ok ? 'Programme ended. The frames it took are yours to keep.' : `Cannot stop it: ${r.error}`, r.ok ? 'info' : 'bad'))}>End it now</button>
          <button className="primary" onClick={onClose}>Close</button>
        </div>
      </>
    )
  }

  const start = () => {
    const targets = choices.filter(c => chosen.includes(c.name)).map(({ name, ra, dec, exposure }) => ({ name, ra, dec, exposure }))
    submit(runner, {
      type: 'programme', player: game.localId, id: `${game.localId}:p${world.tick}`, structureId: scope, targets, visits, interval: interval * DAY,
    }, r => toast(r.ok ? 'Programme started. The telescope will see to it.' : `Cannot start it: ${r.error}`, r.ok ? 'good' : 'bad'))
    onClose()
  }
  const days = visits * interval
  return (
    <>
      <p className="note">The telescope comes back to each star by itself, at uneven intervals so that no beat can hide, and its frames are reduced for you.</p>
      {needMasters}
      <div className="choices">
        {choices.length === 0 && <p className="note bad">Nothing on the list is up at night from here just now.</p>}
        {choices.map(c => (
          <label key={c.name}>
            <input type="checkbox" checked={chosen.includes(c.name)} disabled={!chosen.includes(c.name) && chosen.length >= MAX_TARGETS}
              onChange={e => setChosen(l => (e.target.checked ? [...l, c.name] : l.filter(n => n !== c.name)))} />
            <span>{c.name}</span><span className="meta">{c.note}, {c.exposure} s</span>
          </label>
        ))}
      </div>
      <label>Visits to each <input type="number" min={5} max={MAX_VISITS} value={visits}
        onChange={e => setVisits(Math.max(1, Math.min(MAX_VISITS, Math.round(Number(e.target.value)) || 1)))} /></label>
      <label>Days apart, on average <input type="number" min={0.1} max={100} step={0.5} value={interval}
        onChange={e => setEvery(Math.max(0.1, Math.min(100, Number(e.target.value) || 0.1)))} /></label>
      <p className="note">About {days.toFixed(0)} days in all: long enough for beats of up to {(days / 1.5).toFixed(0)} days.</p>
      <div className="row">
        <button className="primary" disabled={!chosen.length} onClick={start}>Start</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </>
  )
}

const duration = (s: number) => (s > DAY ? `${(s / DAY).toFixed(1)} days` : s > 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.ceil(s / 60)} min`)
