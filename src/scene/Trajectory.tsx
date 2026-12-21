import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import { toBodyFixed, toInertial, type Body } from '../sim/body'
import { orbitShape, ellipsePoints, pathPoints } from '../sim/kepler'
import type { Impact } from '../sim/predict'
import { load } from '../sim/vec'
import { game, localPlayer } from './game'

// A ground hit within this many seconds shows the landing ring in first
// person; otherwise the orbit is drawn.
const LANDING_HORIZON = 167
const MODE_SWITCH_DELAY = 0.5 // seconds the prediction must agree before the display switches
const ESCAPE_DRAW_TIME = 900  // s of an escape trajectory to draw
const PATH_SEGMENTS = 512

// First-person marker sizes were tuned for a planet of radius 200 and now
// scale with the body (see Trajectory's `body` prop).
const MAP_MARKER_SIZE = 0.012 // fraction of camera distance

function makeLine(color: number, depthTest: boolean): THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial> {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((PATH_SEGMENTS + 1) * 3), 3))
  geo.setDrawRange(0, 0)
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6, depthTest })
  const line = new THREE.Line(geo, mat)
  line.frustumCulled = false
  line.visible = false
  return line
}

/**
 * Fill `out` with the coasting path to show, and return the point count:
 * up to the impact if there is one, else the closed orbit, else the first
 * ESCAPE_DRAW_TIME seconds of an escape.
 */
function pathFor(pos: THREE.Vector3, vel: THREE.Vector3, mu: number, prediction: Impact | null, out: Float32Array): number {
  if (prediction?.reason === 'impact') {
    return pathPoints(pos, vel, mu, prediction.time!, out, PATH_SEGMENTS)
  }
  if (orbitShape(pos, vel, mu).bound) {
    return ellipsePoints(pos, vel, mu, out, PATH_SEGMENTS)
  }
  return pathPoints(pos, vel, mu, ESCAPE_DRAW_TIME, out, PATH_SEGMENTS)
}

/**
 * Trajectory display. In first person: a landing ring where a short coast
 * will touch down, or an arrow ahead plus the orbit drawn side-on (rotated
 * 90° about the direction of travel) when in orbit. In the map: the true
 * path, apsides, the player and the landing point.
 */
export default function Trajectory({ body }: { body: Body }) {
  const markerScale = Math.min(body.radius / 200, 5) // markers a few metres across, whatever the body
  const landingRef = useRef<THREE.Mesh>(null)
  const arrowRef = useRef<THREE.Mesh>(null)
  const playerMarkerRef = useRef<THREE.Mesh>(null)
  const periRef = useRef<THREE.Mesh>(null)
  const apoRef = useRef<THREE.Mesh>(null)

  const display = useRef({ inOrbit: false, pending: false, stable: 0, smoothed: new THREE.Vector3(), hasSmoothed: false })
  const pathBuffer = useMemo(() => new Float32Array((PATH_SEGMENTS + 1) * 3), [])
  const sideOnLine = useMemo(() => makeLine(0x00ffff, false), [])
  const mapLine = useMemo(() => makeLine(0x00ffff, true), [])

  const arrowGeo = useMemo(() => {
    const s = markerScale
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 4 * s,
      -2 * s, 0, -2 * s,
      2 * s, 0, -2 * s,
    ]), 3))
    return geo
  }, [markerScale])

  useEffect(() => () => {
    for (const l of [sideOnLine, mapLine]) {
      l.geometry.dispose()
      l.material.dispose()
    }
    arrowGeo.dispose()
  }, [sideOnLine, mapLine, arrowGeo])

  const tmp = useMemo(() => ({
    up: new THREE.Vector3(), n: new THREE.Vector3(), dir: new THREE.Vector3(),
    ahead: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(),
    v: new THREE.Vector3(), quat: new THREE.Quaternion(), basis: new THREE.Matrix4(),
    zAxis: new THREE.Vector3(0, 0, 1),
    pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  }), [])

  useFrame(({ camera }, delta) => {
    const me = localPlayer()
    if (!me) return
    const t = tmp
    const pos = load(me.pos, t.pos)
    const vel = load(me.vel, t.vel)
    const mu = body.mu
    const pred = game.prediction
    const d = display.current
    const map = game.view.mode === 'map'
    const markers = [landingRef, arrowRef, playerMarkerRef, periRef, apoRef].map(r => r.current)
    if (markers.some(m => !m)) return
    const [landing, arrow, playerMarker, peri, apo] = markers as THREE.Mesh[]

    for (const m of [landing, arrow, playerMarker, peri, apo]) m.visible = false
    sideOnLine.visible = false
    mapLine.visible = false

    // Player marker (map only)
    if (map) {
      playerMarker.position.copy(game.renderPos)
      playerMarker.scale.setScalar(camera.position.distanceTo(game.renderPos) * MAP_MARKER_SIZE)
      playerMarker.visible = true
    }

    if (!pred) {
      d.inOrbit = false
      d.pending = false
      d.stable = 0
      d.hasSmoothed = false
      return
    }

    // Debounced choice between "landing" and "orbit" display.
    const landingSoon = pred.reason === 'impact' && pred.time! <= LANDING_HORIZON
    const wantsOrbit = !landingSoon
    if (wantsOrbit !== d.pending) {
      d.pending = wantsOrbit
      d.stable = 0
    } else {
      d.stable += delta
    }
    if (d.stable >= MODE_SWITCH_DELAY) d.inOrbit = d.pending

    // Landing ring, smoothed so terrain noise does not make it jitter.
    if (pred.landingFixed) {
      // The touchdown point is a place on the turning ground: show it where that place is now.
      const touchdown = toInertial(body, game.renderTime, pred.landingFixed, t.ahead)
      t.n.copy(touchdown).normalize()
      t.v.copy(touchdown).addScaledVector(t.n, 0.3 * markerScale)
      if (!d.hasSmoothed) {
        d.smoothed.copy(t.v)
        d.hasSmoothed = true
      } else {
        d.smoothed.lerp(t.v, 1 - Math.pow(0.05, delta))
      }
      landing.position.copy(d.smoothed)
      landing.quaternion.setFromUnitVectors(t.zAxis, t.n.copy(d.smoothed).normalize())
      landing.scale.setScalar(map ? camera.position.distanceTo(d.smoothed) * MAP_MARKER_SIZE / (2 * markerScale) : 1)
      landing.visible = map || !d.inOrbit
    } else {
      d.hasSmoothed = false
    }

    if (map) {
      const count = pathFor(pos, vel, mu, pred, pathBuffer)
      const dst = mapLine.geometry.attributes.position
      dst.array.set(pathBuffer.subarray(0, count * 3))
      dst.needsUpdate = true
      mapLine.geometry.setDrawRange(0, count)
      mapLine.visible = true

      const shape = orbitShape(pos, vel, mu)
      if (shape.e > 1e-3) {
        t.dir.copy(shape.eVec).divideScalar(shape.e)
        if (shape.rp > body.radius) {
          peri.position.copy(t.dir).multiplyScalar(shape.rp)
          peri.scale.setScalar(camera.position.distanceTo(peri.position) * MAP_MARKER_SIZE * 0.7)
          peri.visible = true
        }
        if (shape.bound) {
          apo.position.copy(t.dir).multiplyScalar(-shape.ra)
          apo.scale.setScalar(camera.position.distanceTo(apo.position) * MAP_MARKER_SIZE * 0.7)
          apo.visible = true
        }
      }
      return
    }

    if (!d.inOrbit) return

    // First person, in orbit: arrow on the ground 30° ahead along the orbit,
    // and the orbit drawn side-on.
    t.up.copy(pos).normalize()
    t.v.copy(vel).addScaledVector(t.up, -vel.dot(t.up))
    if (t.v.length() < 0.1) return
    t.dir.copy(t.v).normalize()

    const angle = Math.PI / 6
    t.ahead.copy(t.up).multiplyScalar(Math.cos(angle)).addScaledVector(t.dir, Math.sin(angle))
    const surfacePoint = toInertial(body, game.renderTime,
      body.terrain.surfacePoint(...toBodyFixed(body, game.renderTime, t.ahead, t.ahead).toArray()))
    t.n.copy(surfacePoint).normalize()
    t.fwd.copy(t.dir).addScaledVector(t.n, -t.dir.dot(t.n)).normalize()
    t.right.crossVectors(t.n, t.fwd).normalize()
    t.basis.makeBasis(t.right, t.n, t.fwd)
    arrow.position.copy(surfacePoint).addScaledVector(t.n, markerScale)
    arrow.quaternion.setFromRotationMatrix(t.basis)
    arrow.visible = true

    const count = pathFor(pos, vel, mu, pred, pathBuffer)
    t.quat.setFromAxisAngle(t.dir, Math.PI / 2)
    const dst = sideOnLine.geometry.attributes.position
    for (let i = 0; i < count; i++) {
      t.v.fromArray(pathBuffer, i * 3).applyQuaternion(t.quat).toArray(dst.array as Float32Array, i * 3)
    }
    dst.needsUpdate = true
    sideOnLine.geometry.setDrawRange(0, count)
    sideOnLine.visible = true
  })

  return (
    <>
      <mesh ref={landingRef} visible={false} frustumCulled={false}>
        <ringGeometry args={[1.5 * markerScale, 2.5 * markerScale, 32]} />
        <meshBasicMaterial color={0xff4444} transparent opacity={0.45} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={arrowRef} geometry={arrowGeo} visible={false} frustumCulled={false}>
        <meshBasicMaterial color={0xff4444} transparent opacity={0.85} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={playerMarkerRef} visible={false}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial color={0xffdd44} depthTest={false} />
      </mesh>
      <mesh ref={periRef} visible={false}>
        <sphereGeometry args={[1, 12, 8]} />
        <meshBasicMaterial color={0x44ffaa} />
      </mesh>
      <mesh ref={apoRef} visible={false}>
        <sphereGeometry args={[1, 12, 8]} />
        <meshBasicMaterial color={0x44aaff} />
      </mesh>
      <primitive object={sideOnLine} />
      <primitive object={mapLine} />
    </>
  )
}
