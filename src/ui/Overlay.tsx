import { useEffect } from 'react'
import { instruments } from '../content/registry'
import { submit } from '../sim/runner'
import { createSkyModel } from '../sim/sky/model'
import { SIM_DT } from '../sim/player'
import { game, toast, ui, uiChanged } from '../scene/game'
import { loadStarCatalog, loadStarTiles } from '../scene/skyData'
import { processFinishedJobs, readoutStatus } from './jobs'
import Objectives from './Objectives'
import ObserveDialog from './ObserveDialog'
import Workbench from './Workbench'
import { useTick, useUi } from './useUi'
import './Overlay.css'

const STARTER = 'starter-camera'

function deployCamera() {
  const runner = game.runner
  if (!runner) return
  if (!instruments.has(STARTER)) return
  const id = `${game.localId}:camera:${runner.world.tick}`
  submit(runner, { type: 'deploy', player: game.localId, id, kind: 'telescope', instrumentId: STARTER },
    r => toast(r.ok ? 'Camera set up. Stand next to it and press O to observe.' : `Cannot set up here: ${r.error}`, r.ok ? 'good' : 'bad'))
}

function setOverlay(which: 'workbench' | 'observe' | null) {
  ui.workbench = which === 'workbench'
  ui.observe = which === 'observe'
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
      else if (e.code === 'KeyT') deployCamera()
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
      {!game.sky && <div className="panel status">Loading the star catalog…</div>}
      <div className="toasts">
        {ui.toasts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
      {ui.observe && <ObserveDialog onClose={() => setOverlay(null)} />}
      {ui.workbench && <Workbench onClose={() => setOverlay(null)} />}
    </div>
  )
}
