import { useEffect, useMemo, useRef } from 'react'
import { Vector3 } from 'three'
import { DEG } from '../sim/astro/constants'
import { radecToVector, vectorToRadec } from '../sim/astro/frames'
import { toInertial } from '../sim/body'
import { SUN_AVOIDANCE } from '../sim/programme'
import { AllSky } from '../sim/sky/allsky'
import { PATCH, fromPlane } from '../sim/sky/patch'
import { fromStandard, tangentPlane, toStandard } from '../sim/sky/projection'
import { bodyOf, pointingOf, worldTime } from '../sim/world'
import { game } from '../scene/game'
import { LOWEST, limits, type Observing } from './observing'

const ARCMIN = DEG / 60
/** Canvas pixels: twice their size on the panel, so that they stay sharp up close. */
const CHART = 720, FINDER = 480
/** How near a mark a click takes it, in canvas pixels. */
const PICK = 16
/** Stars on the whole-sky chart, V: what the eye sees well. */
const CHART_DEPTH = 5
/** The finder shows this many camera fields across. */
const FINDER_FIELDS = 4

const INK = '#7fe9d2', DIM = '#1f4a4a', AMBER = '#ffb35c', RED = '#ff9b84', STAR = '#d8f5ee'

/**
 * Pointing the telescope from the console: the sky over the dome (left),
 * and a finder on the field it will photograph (right). Click either to
 * point there, or a mark to point at that star or field by name.
 */
export default function SkyChart({ obs }: { obs: Observing }) {
  return obs.scope ? (
    <div className="sky-chart">
      <WholeSky obs={obs} />
      <div className="side">
        <Finder obs={obs} />
        <Readout obs={obs} />
      </div>
    </div>
  ) : <p className="note">No telescope of yours answers from here.</p>
}

/** The canvas point under the pointer. offsetX/Y are in the canvas's own (untransformed) box, even on a warped monitor. */
function at(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
  const c = e.currentTarget
  return [(e.nativeEvent.offsetX * c.width) / c.clientWidth, (e.nativeEvent.offsetY * c.height) / c.clientHeight]
}

function WholeSky({ obs }: { obs: Observing }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { world, scope, marks, aim, setAim } = obs
  const s = world.structures[scope], body = bodyOf(world, s.bodyId), t = worldTime(world)
  const sky = game.sky
  const stars = useMemo(() => (sky ? sky.stars({ ra: 0, dec: 0, radius: Math.PI, magLimit: CHART_DEPTH })
    .map(x => ({ dir: radecToVector(x.ra, x.dec).applyMatrix3(body.icrsToInertial), v: x.vmag })) : []), [sky, body])
  const R = CHART / 2 - 26, C = CHART / 2
  const chart = new AllSky(body, t, s.site)
  const px = (p: { x: number, y: number }): [number, number] => [C + p.x * R, C - p.y * R]

  useEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g) return
    const ring = (x: number, y: number, r: number, colour: string, width = 1.5) => {
      g.strokeStyle = colour; g.lineWidth = width; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.stroke()
    }
    g.fillStyle = '#04090d'; g.fillRect(0, 0, CHART, CHART)
    g.fillStyle = '#061620'; g.beginPath(); g.arc(C, C, R, 0, 2 * Math.PI); g.fill()
    for (const alt of [0, 30, 60]) ring(C, C, R * (1 - alt / 90), alt ? DIM : INK, alt ? 1 : 2)
    g.font = '600 20px JetBrains Mono, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = INK
    for (const [l, x, y] of [['N', 0, -1], ['S', 0, 1], ['E', -1, 0], ['W', 1, 0]] as const) g.fillText(l, C + x * (R + 13), C + y * (R + 13))
    // Stars: area by brightness, as printed charts do, not to scale.
    g.fillStyle = STAR
    for (const x of stars) {
      const p = chart.project(x.dir)
      if (p.alt < 0) continue
      const [a, b] = px(p)
      g.beginPath(); g.arc(a, b, Math.max(0.8, 1.1 * (CHART_DEPTH + 0.8 - x.v) ** 0.75), 0, 2 * Math.PI); g.fill()
    }
    // Too close to the Sun to point: a small circle on the sky, drawn point by point as the chart bends it.
    const sun = game.sunDir.clone().normalize(), a = new Vector3(1, 0, 0).cross(sun).normalize(), b = sun.clone().cross(a), d = new Vector3()
    g.strokeStyle = RED; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath()
    let pen = false
    for (let i = 0; i <= 120; i++) {
      const w = (i / 60) * Math.PI
      const p = chart.project(d.copy(sun).multiplyScalar(Math.cos(SUN_AVOIDANCE * DEG))
        .addScaledVector(a, Math.sin(SUN_AVOIDANCE * DEG) * Math.cos(w)).addScaledVector(b, Math.sin(SUN_AVOIDANCE * DEG) * Math.sin(w)))
      if (p.alt < 0) { pen = false; continue }
      if (pen) g.lineTo(...px(p)); else g.moveTo(...px(p))
      pen = true
    }
    g.stroke(); g.setLineDash([])
    const sp = chart.project(sun)
    if (sp.alt > 0) { g.fillStyle = '#fff2c8'; g.beginPath(); g.arc(...px(sp), 8, 0, 2 * Math.PI); g.fill(); g.fillStyle = RED; g.fillText('SUN', px(sp)[0], px(sp)[1] + 22) }
    // The patch of sky kept for the survey: its outline, as the chart bends it.
    if (obs.instrument?.chips && (world.knowledge[game.localId] ?? []).includes('weak-lensing')) {
      const h = (PATCH.side / 2) * DEG
      g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath()
      let on = false
      for (let i = 0; i <= 80; i++) {
        const side = Math.floor(i / 20) % 4, f = -h + ((i % 20) / 10) * h
        const p = chart.project(fromPlane(...([[f, -h], [h, f], [-f, h], [-h, -f]] as [number, number][])[side]).applyMatrix3(body.icrsToInertial))
        if (p.alt < 0) { on = false; continue }
        if (on) g.lineTo(...px(p)); else g.moveTo(...px(p))
        on = true
      }
      g.stroke()
      const p = chart.projectRadec(PATCH.ra, PATCH.dec)
      if (p.alt > 0) { g.fillStyle = INK; g.fillText('SURVEY', ...px(p)) }
    }
    // Targets by name.
    g.strokeStyle = AMBER; g.lineWidth = 1.5
    for (const m of marks) {
      const p = chart.projectRadec(m.ra, m.dec)
      if (p.alt < LOWEST) continue
      const [x, y] = px(p)
      g.strokeRect(x - 5, y - 5, 10, 10)
    }
    // Where the telescope looks now.
    const now = pointingOf(world, s), f = s.building
    if (now && f) {
      const dir = new Vector3().addScaledVector(d.set(...f.x), now.dir[0]).addScaledVector(d.set(...f.y), now.dir[1]).addScaledVector(d.set(...f.z), now.dir[2])
      const p = chart.project(toInertial(body, t, dir).normalize())
      if (p.alt > 0) { const [x, y] = px(p); ring(x, y, 11, INK, 2.5) }
    }
    if (aim) {
      const p = chart.projectRadec(aim.ra, aim.dec)
      if (p.alt > 0) {
        const [x, y] = px(p)
        g.strokeStyle = AMBER; g.lineWidth = 2.5; g.beginPath()
        for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + 9 * u, y + 9 * v); g.lineTo(x + 24 * u, y + 24 * v) }
        g.stroke()
      }
    }
  })

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e)
    let best = null as typeof marks[number] | null, near = PICK
    for (const m of marks) {
      const p = chart.projectRadec(m.ra, m.dec)
      if (p.alt < LOWEST) continue
      const [a, b] = px(p), d = Math.hypot(a - x, b - y)
      if (d < near) { near = d; best = m }
    }
    if (best) { setAim(best); return }
    const p = chart.unproject((x - C) / R, (C - y) / R)
    if (p) setAim(p)
  }
  return <canvas ref={canvas} className="whole" width={CHART} height={CHART} onPointerDown={onDown} />
}

/** The field and its surroundings, north up and east left, as it will come out in the frame. */
function Finder({ obs }: { obs: Observing }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { aim, setAim, field } = obs
  const sky = game.sky
  const width = FINDER_FIELDS * field * ARCMIN, k = FINDER / width, C = FINDER / 2
  const stars = useMemo(() => {
    if (!sky || !aim) return []
    // Deep enough to show a few hundred stars at most: a wide camera's finder covers more sky.
    return sky.reference({ ra: aim.ra * DEG, dec: aim.dec * DEG, radius: 0.71 * width, magLimit: field > 15 ? 12 : 14 })
  }, [sky, aim, width, field])
  const plane = useMemo(() => (aim ? tangentPlane(aim.ra, aim.dec) : null), [aim])

  useEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g) return
    g.fillStyle = '#04090d'; g.fillRect(0, 0, FINDER, FINDER)
    if (!plane) return
    g.fillStyle = STAR
    const depth = field > 15 ? 12 : 14
    for (const s of stars) {
      const p = toStandard(plane, radecToVector(s.ra, s.dec))
      if (!p) continue
      g.beginPath(); g.arc(C - p[0] * k, C - p[1] * k, Math.max(1, 1.3 * (depth + 0.8 - s.vmag) ** 0.8), 0, 2 * Math.PI); g.fill()
    }
    const w = field * ARCMIN * k
    g.strokeStyle = AMBER; g.lineWidth = 2; g.strokeRect(C - w / 2, C - w / 2, w, w)
    g.fillStyle = INK; g.font = '18px JetBrains Mono, monospace'; g.textAlign = 'left'
    g.fillText(`${(FINDER_FIELDS * field).toFixed(0)}′ across`, 10, FINDER - 12)
  }, [stars, plane, field, k, C])

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!plane) return
    const [x, y] = at(e)
    const { ra, dec } = vectorToRadec(fromStandard(plane, (C - x) / k, (C - y) / k))
    setAim({ ra: ra / DEG, dec: dec / DEG })
  }
  return (
    <div className="finder">
      <canvas ref={canvas} width={FINDER} height={FINDER} onPointerDown={onDown} />
      {!aim && <p className="note">Click the sky to point the telescope there. This finder then shows the field it will photograph.</p>}
    </div>
  )
}

/** The numbers of where it will point, and whether it may. */
function Readout({ obs }: { obs: Observing }) {
  const { world, scope, aim } = obs
  if (!aim) return null
  const { alt, sun } = limits(world, scope, aim)
  return (
    <table className="kv"><tbody>
      {aim.name && <tr><td>Target</td><td>{aim.name}</td></tr>}
      <tr><td>RA, Dec</td><td>{(aim.ra / 15).toFixed(3)} h, {aim.dec.toFixed(2)}°</td></tr>
      <tr><td>Altitude</td><td className={alt < LOWEST ? 'bad' : ''}>{alt.toFixed(1)}°</td></tr>
      <tr><td>From the Sun</td><td className={sun < SUN_AVOIDANCE ? 'bad' : ''}>{sun.toFixed(0)}°</td></tr>
    </tbody></table>
  )
}
