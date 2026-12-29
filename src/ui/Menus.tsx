import { useState, useSyncExternalStore } from 'react'
import { testing, game, ui, uiChanged } from '../scene/game'
import { play } from './actions'
import { submit } from '../sim/runner'
import { setSetting, settings, settingsVersion, subscribeSettings, type Quality } from '../scene/settings'


const hasSave = () => {
  try { return !!window.localStorage.getItem('shear.world') } catch { return false }
}

/**
 * The title screen and the pause menu: full-screen, over the world (which
 * stands still behind them). Settings and controls are pages of either.
 */
export default function Menus() {
  const [page, setPage] = useState<'main' | 'settings' | 'controls'>('main')
  const [confirmNew, setConfirmNew] = useState(false)
  if (!ui.menu) return null
  const title = ui.menu === 'title'
  const loading = !game.sky
  return (
    <div className={`menu-screen ${title ? 'title' : 'pause'}`}>
      <div className="menu-inner">
        {title ? (
          <div className="wordmark">
            <h1>SHEAR</h1>
            <p className="tagline">From first light to dark energy</p>
          </div>
        ) : <h2 className="menu-heading">Paused</h2>}

        {page === 'main' && (
          <nav className="menu-list">
            {title ? (
              <>
                <button className="menu-item primary" disabled={loading} onClick={play}>
                  {loading ? 'Loading the sky…' : hasSave() ? 'Continue' : 'Begin'}
                </button>
                {hasSave() && !confirmNew && <button className="menu-item" onClick={() => setConfirmNew(true)}>New world</button>}
                {confirmNew && (
                  <div className="menu-confirm">
                    <p>Start over on a new world? Your telescope, frames and progress here are lost.</p>
                    <div className="row">
                      <button className="menu-item danger" onClick={() => { window.location.search = testing ? '?test&fresh' : '?fresh&play' }}>Start over</button>
                      <button className="menu-item" onClick={() => setConfirmNew(false)}>Keep this one</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <button className="menu-item primary" onClick={play}>Resume</button>
                {game.runner && !game.runner.world.players[game.localId]?.grounded && (
                  <button className="menu-item" onClick={() => { submit(game.runner!, { type: 'rescue', player: game.localId }); play() }}>Call for rescue: set me down below</button>
                )}
              </>
            )}
            <button className="menu-item" onClick={() => setPage('settings')}>Settings</button>
            <button className="menu-item" onClick={() => setPage('controls')}>Controls</button>
            {!title && <button className="menu-item" onClick={() => { ui.menu = 'title'; uiChanged() }}>Title screen</button>}
          </nav>
        )}
        {page === 'settings' && <SettingsPage onBack={() => setPage('main')} />}
        {page === 'controls' && <ControlsPage onBack={() => setPage('main')} />}
      </div>
      {title && (
        <footer className="menu-footer">
          A real sky, real physics: every star, image and measurement comes from equations and catalogs.
        </footer>
      )}
    </div>
  )
}

function SettingsPage({ onBack }: { onBack: () => void }) {
  useSyncExternalStore(subscribeSettings, settingsVersion)
  const toggle = (key: 'bloom' | 'antialiasing' | 'filmic' | 'showFps', label: string, help: string) => (
    <label className="setting">
      <span><b>{label}</b><small>{help}</small></span>
      <input type="checkbox" checked={settings[key]} onChange={e => setSetting(key, e.target.checked)} />
    </label>
  )
  return (
    <div className="menu-page">
      <h3>Settings</h3>
      <label className="setting">
        <span><b>Quality</b><small>Detail of the ground, shadows and rocks.</small></span>
        <select value={settings.quality} onChange={e => setSetting('quality', e.target.value as Quality)}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="ultra">Ultra</option>
        </select>
      </label>
      <label className="setting">
        <span><b>Resolution</b><small>Automatic lowers it when the picture would stutter.</small></span>
        <select value={String(settings.resolution)} onChange={e => setSetting('resolution', e.target.value === 'auto' ? 'auto' : Number(e.target.value))}>
          <option value="auto">Automatic</option>
          <option value="1">100 %</option>
          <option value="0.8">80 %</option>
          <option value="0.67">67 %</option>
          <option value="0.5">50 %</option>
        </select>
      </label>
      <label className="setting">
        <span><b>Colours</b><small>As they are, or bolder.</small></span>
        <select value={settings.look} onChange={e => setSetting('look', e.target.value as 'natural' | 'vivid')}>
          <option value="natural">Natural</option>
          <option value="vivid">Vivid</option>
        </select>
      </label>
      {toggle('bloom', 'Glow', 'Light scattering around lamps, screens and the Sun.')}
      {toggle('antialiasing', 'Smooth edges', 'Combines frames, so fine detail does not shimmer.')}
      {toggle('filmic', 'Film grain and vignette', 'A faint grain and darker corners.')}
      {toggle('showFps', 'Frame rate', 'Shown in the corner.')}
      <label className="setting">
        <span><b>Mouse look</b><small>How fast the view turns.</small></span>
        <input type="range" min={0.0005} max={0.005} step={0.00025} value={settings.mouseSensitivity}
          onChange={e => setSetting('mouseSensitivity', Number(e.target.value))} />
      </label>
      <button className="menu-item" onClick={onBack}>Back</button>
    </div>
  )
}

const CONTROLS: [string, string][] = [
  ['W A S D', 'Walk; steer the jetpack in flight'], ['Space', 'Jetpack up'], ['Shift', 'Jetpack down'],
  ['Mouse', 'Look'], ['E', 'Use: breaker, console'], ['F', 'Claim'], ['C', 'Clean the mirror'], ['X', 'Change the camera'],
  ['Z', 'Wait'], ['M', 'Map'], ['L', 'Headlamp'], ['P', 'Photo mode'],
  ['[ ]', 'Time warp'], ['J', 'All objectives'], ['H', 'Controls'], ['Esc', 'Pause'],
]

function ControlsPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="menu-page">
      <h3>Controls</h3>
      <dl className="controls">
        {CONTROLS.map(([k, what]) => [<dt key={k}><kbd>{k}</kbd></dt>, <dd key={`${k}-d`}>{what}</dd>])}
      </dl>
      <button className="menu-item" onClick={onBack}>Back</button>
    </div>
  )
}
