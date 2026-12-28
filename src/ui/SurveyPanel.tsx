import { useEffect, useRef, useState } from 'react'
import { KIND, type GalaxySlices } from '../content/products'
import { DAY } from '../sim/astro/constants'
import { submit } from '../sim/runner'
import { SURVEY_SIZES, shareUp, surveyArea, type Survey } from '../sim/survey'
import { bodyOf, fieldTime, fieldsTaken } from '../sim/world'
import { game, toast } from '../scene/game'
import { surveyStatus } from './observing'
import { useTick } from './useUi'

const EXPOSURE = 300
const days = (s: number) => `${Math.max(1, Math.round(s / DAY))} day${s < 1.5 * DAY ? '' : 's'}`

/** The great survey: how large, how deep, and how it gets on. */
export default function SurveyPanel({ scope, filters, missing }: { scope: string, filters: string[], missing: string[] }) {
  useTick(500)
  const runner = game.runner!, world = runner.world, s = world.structures[scope], body = bodyOf(world, s.bodyId)
  const mine = Object.values(world.surveys).filter(v => v.structureId === scope && v.owner === game.localId)
  const now = mine.find(v => v.running) ?? mine.filter(v => v.done.length < v.across ** 2).at(-1)
  // As long as the deep field you learned on: the one can only stand for the other if both are photographed alike.
  const recipe = game.products.list(KIND.GALAXY_SLICES).filter(p => p.qa?.passed).at(-1)?.data as GalaxySlices | undefined
  const learned = recipe && Math.round(Object.values(recipe.exposures)[0])
  const [across, setAcross] = useState(30)
  const [exposure, setExposure] = useState(learned ?? EXPOSURE)
  const [another, setAnother] = useState(false)
  const lasts = (v: Pick<Survey, 'filters' | 'exposure' | 'across'>, left = v.across ** 2) => days((left * fieldTime(v)) / shareUp(body, s.site, v.across))
  const send = (id: string, what: string) => submit(runner, { type: 'survey', player: game.localId, id, structureId: scope, filters, exposure, across },
    r => toast(r.ok ? what : `Cannot survey: ${r.error}`, r.ok ? 'good' : 'bad'))

  if (now && (now.running || !another)) {
    const n = fieldsTaken(world, now), all = now.across ** 2
    return (
      <>
        <p className="note">{surveyStatus(world, now)}{now.running ? ' It goes on by itself: stand up and press Z to let time pass.' : ''}</p>
        <Fields survey={now} taken={n} />
        <table className="kv"><tbody>
          <tr><td>Taken</td><td>{surveyArea(n).toFixed(0)} of {surveyArea(all).toFixed(0)} square degrees</td></tr>
          <tr><td>Each field</td><td>{now.filters.join(' ')}, {now.exposure} s each</td></tr>
          <tr><td>Still to come</td><td>about {lasts(now, all - n)}</td></tr>
        </tbody></table>
        <div className="row">
          {now.running
            ? <button onClick={() => submit(runner, { type: 'stop-survey', player: game.localId, id: now.id },
              r => toast(r.ok ? 'Survey stopped. What it has taken can be measured, and you can go on later.' : `Cannot stop it: ${r.error}`, r.ok ? 'info' : 'bad'))}>Stop it</button>
            : <>
              <button className="primary" onClick={() => send(now.id, 'The survey goes on.')}>Go on</button>
              <button onClick={() => setAnother(true)}>Begin another</button>
            </>}
        </div>
      </>
    )
  }
  return (
    <>
      <p className="note">
        Field after field of the southern sky, through every filter, by itself. The telescope works on it whenever the fields are up, and does nothing else until you stop it.
      </p>
      <label>How much sky <select value={across} onChange={e => setAcross(Number(e.target.value))}>
        {SURVEY_SIZES.map(a => <option key={a} value={a}>{surveyArea(a * a).toFixed(0)} square degrees, {a * a} fields</option>)}
      </select></label>
      <label>Exposure per filter (s) <input type="number" min={60} max={1800} step={10} value={exposure}
        onChange={e => setExposure(Math.max(1, Math.min(1800, Math.round(Number(e.target.value)) || 1)))} /></label>
      {learned === undefined
        ? <p className="note">Your recipe has to come from a deep field exposed for just as long. It can be taken after the survey too.</p>
        : learned !== exposure && <p className="note bad">You learned your recipe on {learned} s. A survey of {exposure} s needs another.</p>}
      {missing.length > 0 && <p className="note bad">No calibration set in {missing.join(', ')} yet.</p>}
      <table className="kv"><tbody>
        <tr><td>Takes</td><td>about {lasts({ filters, exposure, across })}</td></tr>
        <tr><td>Galaxies</td><td>{recipe && learned === exposure
          ? `some ${((surveyArea(across * across) * 3600 * recipe.slices.reduce((t, q) => t + q.density, 0)) / 1e6).toFixed(1)} million` : 'known once you have a recipe'}</td></tr>
      </tbody></table>
      <div className="row expose">
        <button className="primary" disabled={exposure < 60} onClick={() => send(`${game.localId}:s${world.tick}`, 'The survey has begun.')}>Begin</button>
        {another && <button onClick={() => setAnother(false)}>Back</button>}
      </div>
    </>
  )
}

/** The fields on the sky, north up and east left: those taken are lit. */
function Fields({ survey, taken }: { survey: Survey, taken: number }) {
  const canvas = useRef<HTMLCanvasElement>(null), n = survey.across, cell = Math.floor(456 / n), size = cell * n
  useEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g) return
    g.fillStyle = '#04090d'; g.fillRect(0, 0, size, size)
    const draw = (k: number) => g.fillRect((n - 1 - (k % n)) * cell + 1, (n - 1 - Math.floor(k / n)) * cell + 1, cell - 1, cell - 1)
    g.fillStyle = '#123036'
    for (let k = 0; k < n * n; k++) draw(k)
    g.fillStyle = '#7fe9d2'
    for (const k of survey.done.slice(0, taken)) draw(k)
    g.fillStyle = '#ffb35c'
    for (const k of survey.done.slice(taken)) draw(k)
  }, [survey, taken, n, cell, size])
  return <canvas ref={canvas} width={size} height={size} className="survey-fields" role="img" aria-label={`${taken} of ${n * n} fields taken`} />
}
