import { useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from 'react'
import '../ui/theme.css'
import './HUD.css'

type Value = number | null | undefined

const fDist = (v: Value) => v == null ? '–' : v === Infinity ? 'escape' : `${Math.round(v).toLocaleString()} m`
const fTime = (v: Value) => {
  if (v == null) return '–'
  const m = Math.floor(v / 60), s = Math.floor(v % 60)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m}:${String(s).padStart(2, '0')}`
}
const fLatLon = (lat: Value, lon: Value) => lat == null || lon == null ? '–'
  : `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`

/** Values shown on the HUD; any may be missing. */
export type HudStats = Record<string, Value | boolean | string> & { isGrounded?: boolean }

export interface HudHandle {
  update(stats: HudStats): void
}

/** Pixels per degree of heading on the compass strip. */
const PX_PER_DEG = 3
const COMPASS_WIDTH = 420

const KEYS: [string, string][] = [
  ['W A S D', 'walk; steer in flight'], ['Space', 'jetpack up'], ['Shift', 'jetpack down'], ['G', 'take the jetpack off, or put it on'], ['B', 'wrist switch: a signal for its board, and its tiles run on your back'], ['T', 'touch its TAP pad, wherever it is'], ['R', 'call it back'], ['Mouse', 'look'], ['E', 'use'], ['F', 'claim'], ['C', 'clean the mirror'], ['X', 'change the camera'],
  ['Z', 'wait'], ['M', 'map'], ['L', 'headlamp'],
  ['[ ]', 'time warp'], ['J', 'all steps'], ['K', 'next campaign'], ['H', 'this list'],
]

/**
 * The heads-up display: a compass across the top (with the beacon on it
 * while it calls), a small card of where you are, and flight data only
 * while you are off the ground. Values are written straight into the DOM
 * each frame (no React renders).
 */
const HUD = forwardRef<HudHandle>(function HUD(_, ref) {
  const root = useRef<HTMLDivElement>(null)
  const el = useRef<Record<string, HTMLElement | null>>({})
  const set = (key: string) => (e: HTMLElement | null) => { el.current[key] = e }
  const [showKeys, setShowKeys] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (e.code === 'KeyH' && !e.repeat && tag !== 'INPUT' && tag !== 'SELECT') setShowKeys(v => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The compass card: ticks every 15°, letters at the cardinal points, drawn
  // over 1.5 turns so the window can slide without running off the end.
  const ticks = useMemo(() => {
    const out: { deg: number, label: string, major: boolean }[] = []
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }
    for (let d = -180; d <= 540; d += 15) {
      const n = ((d % 360) + 360) % 360
      out.push({ deg: d, label: names[n] ?? (n % 30 === 0 ? String(n) : ''), major: n % 90 === 0 })
    }
    return out
  }, [])

  useImperativeHandle(ref, () => ({
    update(s) {
      if (root.current) root.current.style.display = s.seated ? 'none' : ''
      const text = (key: string, v: string) => { const e = el.current[key]; if (e && e.textContent !== v) e.textContent = v }
      text('pos', fLatLon(s.lat as Value, s.lon as Value))
      const sun = s.sun as Value
      text('sun', sun == null ? '–' : `${sun >= 0 ? '↑' : '↓'} ${Math.abs(sun).toFixed(0)}°`)
      text('speed', s.speed == null ? '–' : `${(s.speed as number).toFixed(1)} m/s`)
      const warp = s.warp as Value
      text('warp', warp == null || warp === 1 ? '' : `time ×${warp}`)

      // Compass: slide the card so the heading sits under the centre mark.
      const heading = s.heading as Value
      const card = el.current.card
      if (card && heading != null) card.style.transform = `translateX(${COMPASS_WIDTH / 2 - (heading + 180) * PX_PER_DEG}px)`
      text('headingDeg', heading == null ? '' : `${Math.round(((heading % 360) + 360) % 360)}°`)
      const beacon = el.current.beacon
      if (beacon) {
        const b = s.beaconBearing as Value
        const on = b != null && s.beaconDbm != null
        beacon.style.display = on ? '' : 'none'
        if (!on) text('signal', '')
        if (on) {
          // Bearing relative to where you face; out of view, it waits at the edge of the visible
          // part of the strip (the ends fade out), pointing the way to turn.
          const lim = COMPASS_WIDTH / 2 - 80
          const x = Math.max(-lim, Math.min(lim, b * PX_PER_DEG))
          beacon.style.transform = `translateX(${x}px)`
          beacon.classList.toggle('left', b * PX_PER_DEG < -lim)
          beacon.classList.toggle('right', b * PX_PER_DEG > lim)
          const dbm = s.beaconDbm as number
          text('signal', dbm < -120 ? 'beacon lost' : `beacon ${dbm.toFixed(0)} dBm`)
        }
      }

      const flight = el.current.flight
      if (flight) flight.style.display = s.isGrounded ? 'none' : ''
      if (!s.isGrounded) {
        text('alt', fDist(s.alt as Value))
        text('vs', s.verticalSpeed == null ? '–' : `${(s.verticalSpeed as number).toFixed(1)} m/s`)
        text('apo', fDist(s.apo as Value))
        text('per', fDist(s.per as Value))
        text('impact', s.impact == null ? '—' : `in ${fTime(s.impact as Value)}`)
      }
    },
  }), [])

  return (
    <div ref={root} className="hud">
      <div className="compass">
        <div className="compass-window" style={{ width: COMPASS_WIDTH }}>
          <div ref={set('card')} className="compass-card">
            {ticks.map(t => (
              <div key={t.deg} className={`tick${t.major ? ' major' : ''}`} style={{ left: (t.deg + 180) * PX_PER_DEG }}>
                <span>{t.label}</span>
              </div>
            ))}
          </div>
          <div ref={set('beacon')} className="compass-beacon" style={{ display: 'none' }} />
          <div className="compass-centre" />
        </div>
        <div className="compass-readout">
          <span ref={set('headingDeg')} />
          <span ref={set('signal')} className="signal" />
        </div>
      </div>

      <div className="hud-card glass where">
        <div ref={set('pos')} className="pos">–</div>
        <div className="row">
          <span className="eyebrow">Sun</span><span ref={set('sun')} className="val">–</span>
          <span className="eyebrow">Speed</span><span ref={set('speed')} className="val">–</span>
        </div>
        <div ref={set('warp')} className="warp" />
      </div>

      <div ref={set('flight')} className="hud-card glass flight" style={{ display: 'none' }}>
        <div className="eyebrow">In flight</div>
        <dl>
          <dt>Altitude</dt><dd ref={set('alt')}>–</dd>
          <dt>Climb</dt><dd ref={set('vs')}>–</dd>
          <dt>Highest</dt><dd ref={set('apo')}>–</dd>
          <dt>Lowest</dt><dd ref={set('per')}>–</dd>
          <dt>Landing</dt><dd ref={set('impact')}>–</dd>
        </dl>
      </div>

      {showKeys ? (
        <div className="hud-card glass keys">
          <div className="eyebrow">Controls</div>
          <dl>{KEYS.map(([k, what]) => [<dt key={k}><kbd>{k}</kbd></dt>, <dd key={`${k}-d`}>{what}</dd>])}</dl>
        </div>
      ) : (
        <div className="keys-chip glass"><kbd>H</kbd> controls</div>
      )}
    </div>
  )
})

export default HUD
