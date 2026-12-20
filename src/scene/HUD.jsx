import { useRef, useImperativeHandle, forwardRef } from 'react'
import './HUD.css'

const fDeg = (v) => v == null ? '–' : v.toFixed(1) + '°'
const fDist = (v) => v == null ? '–' : Math.round(v).toLocaleString() + ' m'
const fSpeed = (v) => v == null ? '–' : v.toFixed(1) + ' m/s'
const fLat = (v) => v == null ? '–' : (v >= 0 ? 'N ' : 'S ') + Math.abs(v).toFixed(2) + '°'
const fLon = (v) => v == null ? '–' : (v >= 0 ? 'E ' : 'W ') + Math.abs(v).toFixed(2) + '°'

const NAV_FIELDS = [['lat', 'LAT', fLat], ['lon', 'LON', fLon], ['speed', 'SPD', fSpeed]]
const ORBIT_FIELDS = [
  ['alt', 'ALT', fDist], ['verticalSpeed', 'V/S', fSpeed],
  ['inc', 'INC', fDeg], ['lan', 'LAN', fDeg],
  ['apo', 'APO', fDist], ['per', 'PER', fDist], ['arl', 'ARL', fDeg],
]

function Fields({ fields, refs }) {
  return fields.map(([key, label]) => [
    <span key={key + '-l'} className="hud-label">{label}</span>,
    <span key={key + '-v'} className="hud-value" ref={el => { refs.current[key] = el }}>–</span>,
  ])
}

const HUD = forwardRef(function HUD(_, ref) {
  const valueRefs = useRef({})
  const orbitBlockRef = useRef()

  useImperativeHandle(ref, () => ({
    update(stats) {
      for (const [key, , fmt] of [...NAV_FIELDS, ...ORBIT_FIELDS]) {
        const el = valueRefs.current[key]
        if (el) el.textContent = fmt(stats[key])
      }
      if (orbitBlockRef.current)
        orbitBlockRef.current.style.display = stats.isGrounded ? 'none' : 'block'
    },
  }), [])

  return (
    <div className="hud">
      <div className="hud-panel hud-coords">
        <div className="hud-title">NAVIGATION</div>
        <div className="hud-grid"><Fields fields={NAV_FIELDS} refs={valueRefs} /></div>
      </div>
      <div ref={orbitBlockRef} className="hud-panel hud-orbit" style={{ display: 'none' }}>
        <div className="hud-title">ORBITAL TELEMETRY</div>
        <div className="hud-grid"><Fields fields={ORBIT_FIELDS} refs={valueRefs} /></div>
      </div>
    </div>
  )
})

export default HUD
