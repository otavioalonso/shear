import { useEffect } from 'react'
import { instruments } from '../content/registry'
import { submit } from '../sim/runner'
import { createSkyModel } from '../sim/sky/model'
import { SIM_DT } from '../sim/player'
import { game, toast, ui, uiChanged } from '../scene/game'
import { loadStarCatalog, loadStarTiles } from '../scene/skyData'
import { claimNearby, cleanNearby, interact, interactPrompt } from './actions'
import { processFinishedJobs, readoutStatus } from './jobs'
import Objectives from './Objectives'
import ObserveDialog from './ObserveDialog'
import WaitDialog from './WaitDialog'
import Workbench from './Workbench'
import { useTick, useUi } from './useUi'
import './Overlay.css'

const ASTROGRAPH = 'astrograph'

function deployCamera(instrumentId: string, what: string) {
  const runner = game.runner
  if (!runner) return
  if (!instruments.has(instrumentId)) return
  const id = `${game.localId}:${instrumentId}:${runner.world.tick}`
  submit(runner, { type: 'deploy', player: game.localId, id, kind: 'telescope', instrumentId },
    r => toast(r.ok ? `${what} set up. Stand next to it and press O to observe.` : `Cannot set up here: ${r.error}`, r.ok ? 'good' : 'bad'))
}

/** The astrograph comes after First Light: it needs what you learn there. */
function deployAstrograph() {
  const known = game.runner?.world.knowledge[game.localId] ?? []
  if (!known.includes('calibrated-imaging')) toast('Finish First Light before building the astrograph.', 'bad')
  else deployCamera(ASTROGRAPH, 'Astrograph')
}

function setOverlay(which: 'workbench' | 'observe' | 'wait' | null, where: 'laptop' | 'console' = 'laptop') {
  ui.workbench = which === 'workbench'
  ui.workbenchAt = where
  ui.observe = which === 'observe'
  ui.wait = which === 'wait'
  if (which && document.pointerLockElement) document.exitPointerLock()
  uiChanged()
}

/** Everything drawn over the 3D view: objectives, dialogs, the workbench, messages. */
export default function Overlay() {
  useUi()
  useTick(250)

  // Load the real star catalog once; the sky model needs the universe's seed.
  useEffect(() => {
    if (game.catalog) return
    Promise.all([loadStarCatalog(), loadStarTiles()]).then(([catalog, tiles]) => {
      game.catalog = catalog
      game.sky = createSkyModel(catalog, game.runner?.world.universe.seed ?? 'shear', tiles?.source)
    }).catch(err => toast(`Could not load the star catalog: ${err.message}`, 'bad'))
  }, [])

  useEffect(() => {
    const id = window.setInterval(processFinishedJobs, 250)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return
      if (e.code === 'Escape') setOverlay(null)
      else if (e.code === 'KeyB') setOverlay(ui.workbench ? null : 'workbench')
      else if (ui.blocking) return
      else if (e.code === 'KeyO') setOverlay('observe')
      else if (e.code === 'KeyE') { if (interact() === 'console') setOverlay('workbench', 'console') }
      else if (e.code === 'KeyF') claimNearby()
      else if (e.code === 'KeyC') cleanNearby()
      else if (e.code === 'KeyY') deployAstrograph()
      else if (e.code === 'KeyZ') setOverlay('wait')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const world = game.runner?.world
  const exposing = world && Object.values(world.jobs).find(j => j.owner === game.localId && j.endTick > world.tick)

  return (
    <div className="overlay">
      <Objectives />
      {exposing && (
        <div className="panel status">
          Exposing {exposing.request.frame}: {((exposing.endTick - world!.tick) * SIM_DT).toFixed(1)} s left
        </div>
      )}
      {readoutStatus() && <div className="panel status">{readoutStatus()}</div>}
      {!ui.blocking && interactPrompt() && <div className="prompt">{interactPrompt()}</div>}
      {!game.sky && <div className="panel status">Loading the star catalog…</div>}
      <div className="toasts">
        {ui.toasts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
      {ui.observe && <ObserveDialog onClose={() => setOverlay(null)} />}
      {ui.wait && <WaitDialog onClose={() => setOverlay(null)} />}
      {ui.workbench && <Workbench where={ui.workbenchAt} onClose={() => setOverlay(null)} />}
    </div>
  )
}
