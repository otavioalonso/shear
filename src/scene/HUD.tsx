import { useRef, useImperativeHandle, forwardRef, type RefObject } from 'react'
import './HUD.css'

type Value = number | null | undefined
type Formatter = (v: Value) => string

const fDeg: Formatter = (v) => v == null ? '–' : v.toFixed(1) + '°'
const fDist: Formatter = (v) => v == null ? '–' : v === Infinity ? 'escape' : Math.round(v).toLocaleString() + ' m'
const fTime: Formatter = (v) => {
  if (v == null) return '–'
  const m = Math.floor(v / 60)
  const sec = Math.floor(v % 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(sec).padStart(2, '0')}`
}
const fNum: Formatter = (v) => v == null ? '–' : v.toFixed(3)
const fSun: Formatter = (v) => v == null ? '–' : `${v >= 0 ? '↑' : '↓'} ${Math.abs(v).toFixed(0)}°`
const fWarp: Formatter = (v) => v == null ? '–' : `×${v}`
const fSpeed: Formatter = (v) => v == null ? '–' : v.toFixed(1) + ' m/s'
const fLat: Formatter = (v) => v == null ? '–' : (v >= 0 ? 'N ' : 'S ') + Math.abs(v).toFixed(2) + '°'
const fLon: Formatter = (v) => v == null ? '–' : (v >= 0 ? 'E ' : 'W ') + Math.abs(v).toFixed(2) + '°'

const fDbm: Formatter = (v) => v == null ? '–' : v < -120 ? 'lost' : `${v.toFixed(0)} dBm`
/** Bearing relative to where you face: negative to the left. */
const fBearing: Formatter = (v) => v == null ? '–' : Math.abs(v) < 5 ? '↑ ahead' : `${v < 0 ? '←' : '→'} ${Math.abs(v).toFixed(0)}°`

type Field = [key: string, label: string, format: Formatter]

const NAV_FIELDS: Field[] = [
  ['lat', 'LAT', fLat], ['lon', 'LON', fLon], ['speed', 'SPD', fSpeed], ['sun', 'SUN', fSun], ['warp', 'TIME', fWarp],
]
const BEACON_FIELDS: Field[] = [['beaconDbm', 'SIG', fDbm], ['beaconBearing', 'BRG', fBearing]]
const ORBIT_FIELDS: Field[] = [
  ['alt', 'ALT', fDist], ['verticalSpeed', 'V/S', fSpeed],
  ['inc', 'INC', fDeg], ['lan', 'LAN', fDeg],
  ['apo', 'APO', fDist], ['per', 'PER', fDist], ['ecc', 'ECC', fNum],
  ['period', 'PRD', fTime], ['arl', 'ARL', fDeg], ['impact', 'IMP', fTime],
]

function Fields({ fields, refs }: { fields: Field[], refs: RefObject<Record<string, HTMLSpanElement | null>> }) {
  return fields.map(([key, label]) => [
    <span key={key + '-l'} className="hud-label">{label}</span>,
    <span key={key + '-v'} className="hud-value" ref={el => { refs.current[key] = el }}>–</span>,
  ])
}

/** Values shown on the HUD; any may be missing. */
export type HudStats = Record<string, Value | boolean | string> & { isGrounded?: boolean }

export interface HudHandle {
  update(stats: HudStats): void
}

const HUD = forwardRef<HudHandle>(function HUD(_, ref) {
  const valueRefs = useRef<Record<string, HTMLSpanElement | null>>({})
  const orbitBlockRef = useRef<HTMLDivElement>(null)
  const beaconBlockRef = useRef<HTMLDivElement>(null)

  useImperativeHandle(ref, () => ({
    update(stats) {
      for (const [key, , fmt] of [...NAV_FIELDS, ...BEACON_FIELDS, ...ORBIT_FIELDS]) {
        const el = valueRefs.current[key]
        if (el) el.textContent = fmt(stats[key] as Value)
      }
      if (orbitBlockRef.current)
        orbitBlockRef.current.style.display = stats.isGrounded ? 'none' : 'block'
      if (beaconBlockRef.current)
        beaconBlockRef.current.style.display = stats.beaconDbm == null ? 'none' : 'block'
    },
  }), [])

  return (
    <div className="hud">
      <div className="hud-panel hud-coords">
        <div className="hud-title">NAVIGATION</div>
        <div className="hud-grid"><Fields fields={NAV_FIELDS} refs={valueRefs} /></div>
        <div className="hud-hint">[E] use · [F] claim · [C] clean · [O] observe · [B] laptop · [Y] astrograph · [Z] wait · [M] map · [L] lamp · [ ] time</div>
      </div>
      <div ref={beaconBlockRef} className="hud-panel hud-beacon" style={{ display: 'none' }}>
        <div className="hud-title">BEACON · 406 MHz</div>
        <div className="hud-grid"><Fields fields={BEACON_FIELDS} refs={valueRefs} /></div>
      </div>
      <div ref={orbitBlockRef} className="hud-panel hud-orbit" style={{ display: 'none' }}>
        <div className="hud-title">ORBITAL TELEMETRY</div>
        <div className="hud-grid"><Fields fields={ORBIT_FIELDS} refs={valueRefs} /></div>
      </div>
    </div>
  )
})

export default HUD
