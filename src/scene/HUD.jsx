import { useRef, useImperativeHandle, forwardRef } from 'react'
import './HUD.css'

const HUD = forwardRef(function HUD(_, ref) {
  const latRef  = useRef()
  const lonRef  = useRef()
  const altRef  = useRef()
  const incRef  = useRef()
  const lanRef  = useRef()
  const apoRef  = useRef()
  const perRef  = useRef()
  const arlRef  = useRef()
  const orbitBlockRef = useRef()

  useImperativeHandle(ref, () => ({
    update({ lat, lon, alt, inc, lan, apo, per, arl, isGrounded }) {
      const fDeg  = (v) => v == null ? '–' : v.toFixed(1) + '°'
      const fAlt  = (v) => v == null ? '–' : Math.round(v).toLocaleString()
      const fLat  = (v) => v == null ? '–' : (v >= 0 ? 'N ' : 'S ') + Math.abs(v).toFixed(2) + '°'
      const fLon  = (v) => v == null ? '–' : (v >= 0 ? 'E ' : 'W ') + Math.abs(v).toFixed(2) + '°'

      if (latRef.current)  latRef.current.textContent  = fLat(lat)
      if (lonRef.current)  lonRef.current.textContent  = fLon(lon)

      if (orbitBlockRef.current)
        orbitBlockRef.current.style.display = isGrounded ? 'none' : 'block'

      if (altRef.current)  altRef.current.textContent  = fAlt(alt)
      if (incRef.current)  incRef.current.textContent  = fDeg(inc)
      if (lanRef.current)  lanRef.current.textContent  = fDeg(lan)
      if (apoRef.current)  apoRef.current.textContent  = fAlt(apo)
      if (perRef.current)  perRef.current.textContent  = fAlt(per)
      if (arlRef.current)  arlRef.current.textContent  = fDeg(arl)
    }
  }), [])

  return (
    <div className="hud">
      <div className="hud-panel hud-coords">
        <div className="hud-title">NAVIGATION</div>
        <div className="hud-grid">
          <span className="hud-label">LAT</span><span className="hud-value" ref={latRef}>–</span>
          <span className="hud-label">LON</span><span className="hud-value" ref={lonRef}>–</span>
        </div>
      </div>
      <div ref={orbitBlockRef} className="hud-panel hud-orbit" style={{ display: 'none' }}>
        <div className="hud-title">ORBITAL TELEMETRY</div>
        <div className="hud-grid">
          <span className="hud-label">ALT</span><span className="hud-value" ref={altRef}>–</span>
          <span className="hud-label">INC</span><span className="hud-value" ref={incRef}>–</span>
          <span className="hud-label">LAN</span><span className="hud-value" ref={lanRef}>–</span>
          <span className="hud-label">APO</span><span className="hud-value" ref={apoRef}>–</span>
          <span className="hud-label">PER</span><span className="hud-value" ref={perRef}>–</span>
          <span className="hud-label">ARL</span><span className="hud-value" ref={arlRef}>–</span>
        </div>
      </div>
    </div>
  )
})

export default HUD
