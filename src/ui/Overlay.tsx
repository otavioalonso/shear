import { useEffect } from 'react'
import { createSkyModel } from '../sim/sky/model'
import { SIM_DT } from '../sim/player'
import { game, testing, toast, ui, uiChanged } from '../scene/game'
import { renderer } from '../scene/render/state'
import { click, clunk } from '../scene/sound'
import { settings } from '../scene/settings'
import { loadStarCatalog, loadStarTiles } from '../scene/skyData'
import { claimNearby, cleanNearby, swapCamera, interact, interactPrompt, kneel, nearestFixture, packNearby, recallPack, sendPack, swapPack, tap } from './actions'
import { processFinishedJobs, readoutStatus, reduceMosaics, reduceProgrammes, collectSurveys } from './jobs'
import ConsoleSeat from './ConsoleSeat'
import Menus from './Menus'
import { openPhoto } from './photo'
import PhotoMode from './PhotoMode'
import Objectives from './Objectives'
import { TestCard, TileSlate } from './TileTest'
import WaitDialog from './WaitDialog'
import { surveyStatus } from './observing'
import { useTick, useUi } from './useUi'
import './Overlay.css'

/** Sit at the console in front of you: its monitors drive your telescope, and are your workbench. */
function sit(seat: { structureId: string, consoleId: string }) {
  ui.seat = { ...seat, focus: 0 }
  if (document.pointerLockElement) document.exitPointerLock()
  uiChanged()
}

function stand() {
  ui.seat = null
  uiChanged()
}

function setWaiting(on: boolean) {
  ui.wait = on
  if (on && document.pointerLockElement) document.exitPointerLock()
  uiChanged()
}

/** Everything drawn over the 3D view: objectives, a console's screens, menus, messages. */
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
    const id = window.setInterval(() => { processFinishedJobs(); reduceMosaics(); reduceProgrammes(); collectSurveys() }, 250)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return
      if (ui.photo) return // its own keys (PhotoMode.tsx)
      // Menus: Esc resumes from the pause menu (the title screen stays until you choose).
      if (ui.menu) {
        if (e.code === 'Escape' && ui.menu === 'pause') { ui.menu = null; uiChanged() }
        return
      }
      if (ui.seat) {
        // At a console: Esc or E stands you up; ←/→ turn to the other monitor.
        if (e.code === 'Escape' || e.code === 'KeyE') stand()
        else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
          ui.seat.focus = e.code === 'ArrowLeft' ? 0 : 1
          uiChanged()
        }
        return
      }
      if (e.code === 'KeyB') { ui.wrist = !ui.wrist; click(ui.wrist ? 1500 : 1100); toast(ui.wrist ? 'Wrist switch on: 10 V.' : 'Wrist switch off.', 'info'); return }
      if (ui.board) {
        // The movement keys move its sticks (Player.tsx).
        if (e.code === 'Escape' || e.code === 'KeyE') kneel(false)
        else if (e.code === 'KeyG') { kneel(false); swapPack() }
        else if (e.code === 'KeyV') { ui.side = ui.side === 'tiles' ? 'circuit' : 'tiles'; clunk(); uiChanged() }
        else if (e.code === 'Enter' && ui.side === 'tiles') sendPack()
        else if (e.code === 'KeyT') tap()
        return
      }
      if (e.code === 'Escape') {
        if (ui.wait) setWaiting(false)
        else { ui.menu = 'pause'; uiChanged() }
      }
      else if (ui.blocking) return
      else if (e.code === 'KeyE' && packNearby() && !nearestFixture() && game.runner?.world.packs[game.localId]?.down) kneel(true)
      else if (e.code === 'KeyE') { const seat = interact(); if (seat) sit(seat) }
      else if (e.code === 'KeyG') swapPack()
      else if (e.code === 'KeyR') recallPack()
      else if (e.code === 'KeyT') tap()
      else if (e.code === 'KeyF') claimNearby()
      else if (e.code === 'KeyC') cleanNearby()
      else if (e.code === 'KeyX') swapCamera()
      else if (e.code === 'KeyZ') setWaiting(true)
      else if (e.code === 'KeyP' && game.view.mode === 'surface') openPhoto()
    }
    window.addEventListener('keydown', onKey)
    // Losing the mouse (the browser takes Esc to release it) pauses, unless something here asked for it.
    const onLock = () => {
      if (!document.pointerLockElement && !ui.blocking) { ui.menu = 'pause'; uiChanged() }
    }
    document.addEventListener('pointerlockchange', onLock)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerlockchange', onLock)
    }
  }, [])

  const world = game.runner?.world
  const exposing = world && Object.values(world.jobs).find(j => j.owner === game.localId && j.endTick > world.tick)

  if (ui.photo) return <PhotoMode />
  return (
    <div className="overlay">
      {settings.showFps && <div className="fps">{renderer.fps.toFixed(0)} fps · {Math.round(100 * renderer.scale)} %</div>}
      {!ui.seat && !ui.board && !ui.menu && (testing ? <TestCard /> : <Objectives />)}
      {!ui.blocking && <TileSlate />}
      {exposing && !(ui.seat && ui.screen === 'telescope') && (
        <div className="panel status">
          {exposing.survey ? surveyStatus(world!, world!.surveys[exposing.survey]) : world!.tick < exposing.startTick
            ? `Turning the telescope and dome to the target: ${((exposing.startTick - world!.tick) * SIM_DT).toFixed(0)} s`
            : `Exposing ${exposing.request.frame}: ${((exposing.endTick - world!.tick) * SIM_DT).toFixed(1)} s left`}
        </div>
      )}
      {readoutStatus() && <div className="panel status">{readoutStatus()}</div>}
      {!ui.blocking && interactPrompt() && <div className="prompt">{interactPrompt()}</div>}
      {!game.sky && <div className="panel status">Loading the star catalog…</div>}
      <div className="toasts">
        {ui.toasts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
      {ui.wait && <WaitDialog onClose={() => setWaiting(false)} />}
      {ui.board && ui.side === 'tiles' && <div className="seat-hint board">Drag to draw, right button wipes · <b>T</b> tap · <b>Enter</b> send it off · <b>V</b> other side · <b>G</b> put it on · <b>E</b> stand up</div>}
      {ui.board && ui.side === 'circuit' && <div className="seat-hint board">Drag sockets, knobs and parts · <b>W A S D</b>, <b>Space</b>, <b>Shift</b> move its sticks · <b>V</b> other side · <b>G</b> put it on · <b>E</b> stand up</div>}
      {ui.seat && <ConsoleSeat onStand={stand} />}
      {!ui.blocking && document.pointerLockElement && <div className="crosshair" />}
      <Menus />
    </div>
  )
}
