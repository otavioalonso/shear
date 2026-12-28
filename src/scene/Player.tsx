import { useRef, useEffect, useMemo, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { PLAYER_PARAMS, defaultHeading, type PlayerInput } from '../sim/player'
import { findImpact } from '../sim/predict'
import { latLon, orbitalElements } from '../sim/orbit'
import { advance, displayPos, displayTime, type Runner } from '../sim/runner'
import { corotatingVelocity, ground, toBodyFixed, toInertial } from '../sim/body'
import { DEG } from '../sim/astro/constants'
import { NOBODY, bodyOf, worldTime } from '../sim/world'
import { DERELICT_ID, beaconSignal } from '../sim/derelict'
import { load, store, type Vec3 } from '../sim/vec'
import { setDepthRange } from './depthRange'
import { Glide, seatView } from './seat'
import { boardView } from './packPose'
import { settings } from './settings'
import { game, toast, ui } from './game'
import { saveWorld } from './save'
import type { HudHandle, HudStats } from './HUD'

const keyLookSpeed = 1.5
const PREDICT_HORIZON = 3600 // s; impacts further ahead are not searched for
const AUTOSAVE_INTERVAL = 10_000 // ms

const WARPS = [1, 10, 100]

const KEY_MAP: Record<string, string> = {
  KeyW: 'forward', KeyS: 'backward', KeyA: 'left', KeyD: 'right', Space: 'up', ShiftLeft: 'down', ShiftRight: 'down',
  ArrowUp: 'lookUp', ArrowDown: 'lookDown', ArrowLeft: 'lookLeft', ArrowRight: 'lookRight',
}

function useJetpackAudio() {
  const audio = useRef<{ ctx: AudioContext, gainNode: GainNode, level: number } | null>(null)
  useEffect(() => {
    const ctx = new AudioContext()
    const bufferSize = 4096
    const brownNode = ctx.createScriptProcessor(bufferSize, 1, 1)
    let lastOut = 0
    brownNode.onaudioprocess = (e) => {
      const output = e.outputBuffer.getChannelData(0)
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1
        lastOut = (lastOut + 0.02 * white) / 1.02
        output[i] = lastOut * 3.5
      }
    }
    const gainNode = ctx.createGain()
    gainNode.gain.value = 0
    brownNode.connect(gainNode)
    gainNode.connect(ctx.destination)
    audio.current = { ctx, gainNode, level: 0 }
    return () => {
      brownNode.disconnect()
      gainNode.disconnect()
      ctx.close()
    }
  }, [])

  /** `push`: 0 to 1. Power goes as its square, so loudness (roughly) as itself. */
  return (push: number) => {
    const a = audio.current
    if (!a || Math.abs(a.level - push) < 0.01) return
    if (push > 0 && a.ctx.state === 'suspended') a.ctx.resume()
    a.gainNode.gain.setTargetAtTime(0.6 * Math.min(1, push), a.ctx.currentTime, 0.04)
    a.level = push
  }
}

/**
 * The local player's client: reads keyboard and mouse into a PlayerInput,
 * advances the world at its fixed tick, drives the first-person camera,
 * predicts the end of the current coast and updates the HUD.
 *
 * The look direction (heading and pitch) belongs to the client; the heading
 * is sent with every input, the pitch never leaves the client. The heading
 * is kept in the body-fixed frame, so you keep facing the same way over the
 * ground as the asteroid turns.
 *
 * [ and ] change the time warp (single player): 1×, 10×, 100×.
 */
export default function Player({ runner, hudRef }: { runner: Runner, hudRef: RefObject<HudHandle | null> }) {
  const { camera, gl } = useThree()
  const params = PLAYER_PARAMS
  const localId = game.localId

  const keys = useRef<Record<string, boolean>>({})
  const yawDelta = useRef(0)
  const pitchDelta = useRef(0)
  const pitch = useRef(0)
  const heading = useRef<THREE.Vector3 | null>(null) // body-fixed
  const beacon = useRef({ time: -Infinity, dbm: -Infinity })
  /** The glide to a console's view, while seated. */
  const glide = useRef<Glide | null>(null)
  if (heading.current === null) {
    const me = runner.world.players[localId]
    heading.current = toBodyFixed(bodyOf(runner.world, me.bodyId), worldTime(runner.world), load(me.heading))
  }

  const setJetpackSound = useJetpackAudio()

  // Input
  useEffect(() => {
    const dom = gl.domElement
    const onKey = (e: KeyboardEvent) => {
      if (ui.blocking && !ui.board) { keys.current = {}; return }
      const action = KEY_MAP[e.code]
      if (action) keys.current[action] = e.type === 'keydown'
      if (e.type === 'keydown' && !e.repeat && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        const i = WARPS.indexOf(runner.warp)
        runner.warp = WARPS[Math.max(0, Math.min(WARPS.length - 1, i + (e.code === 'BracketRight' ? 1 : -1)))]
        toast(`Time ×${runner.warp}`)
      }
    }
    const onBlur = () => { keys.current = {} }
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== dom) return
      yawDelta.current -= (e.movementX || 0) * settings.mouseSensitivity
      pitchDelta.current -= (e.movementY || 0) * settings.mouseSensitivity
    }
    const onPointerDown = () => {
      if (game.view.mode === 'surface' && !ui.blocking) dom.requestPointerLock()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', onBlur)
    window.addEventListener('mousemove', onMouseMove)
    dom.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('mousemove', onMouseMove)
      dom.removeEventListener('pointerdown', onPointerDown)
    }
  }, [gl.domElement, runner])

  // Autosave, and save when the page is hidden or closed.
  useEffect(() => {
    const save = () => saveWorld(runner.world)
    const timer = window.setInterval(save, AUTOSAVE_INTERVAL)
    const onHide = () => { if (document.visibilityState === 'hidden') save() }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [runner])

  const tmp = useMemo(() => ({
    hI: new THREE.Vector3(),
    fixed: new THREE.Vector3(),
    up: new THREE.Vector3(),
    lookDir: new THREE.Vector3(),
    target: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    display: [0, 0, 0] as Vec3,
    seatEye: new THREE.Vector3(),
    north: new THREE.Vector3(),
    east: new THREE.Vector3(),
    seatLook: new THREE.Vector3(),
  }), [])

  const input = useMemo<PlayerInput>(() => ({ forward: 0, right: 0, jet: false, heading: [0, 0, 0] }), [])

  useFrame((_, delta) => {
    if (ui.blocking && !ui.board) keys.current = {}
    const k = keys.current
    const t = tmp
    const surfaceView = game.view.mode === 'surface'
    const me = runner.world.players[localId]
    const body = bodyOf(runner.world, me.bodyId)
    const now = worldTime(runner.world)

    // --- Look: yaw turns the heading about local up, pitch tilts the camera ---
    load(me.pos, t.up).normalize()
    const h = toInertial(body, now, heading.current!, t.hI)
    h.addScaledVector(t.up, -h.dot(t.up))
    if (h.lengthSq() < 1e-6) defaultHeading(t.up, h)
    h.normalize()

    let yaw = yawDelta.current
    yawDelta.current = 0
    let pitchAmount = pitchDelta.current
    pitchDelta.current = 0
    if (surfaceView) {
      if (k.lookLeft) yaw += keyLookSpeed * delta
      if (k.lookRight) yaw -= keyLookSpeed * delta
      if (k.lookUp) pitchAmount += keyLookSpeed * delta
      if (k.lookDown) pitchAmount -= keyLookSpeed * delta
    }
    // Behind the title screen the view drifts slowly across the land.
    if (ui.menu === 'title') yaw += 0.035 * delta
    if (game.faceTo) {
      const d = game.faceTo.clone().sub(load(me.pos))
      const level = d.clone().addScaledVector(t.up, -d.dot(t.up))
      const across = level.length()
      if (across > 1e-3) h.copy(level).divideScalar(across)
      pitch.current = Math.atan2(d.dot(t.up), across)
      game.faceTo = null
    }
    if (yaw !== 0) h.applyQuaternion(t.quat.setFromAxisAngle(t.up, yaw)).normalize()
    toBodyFixed(body, now, h, heading.current!)
    pitch.current = THREE.MathUtils.clamp(pitch.current + pitchAmount, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01)

    // --- Advance the world at its fixed tick ---
    input.forward = (k.forward ? 1 : 0) - (k.backward ? 1 : 0)
    input.right = (k.right ? 1 : 0) - (k.left ? 1 : 0)
    input.jet = !!k.up
    input.down = !!k.down
    input.wrist = ui.wrist
    input.hold = ui.board
    store(h, input.heading)
    // A menu stops the clock (single player; a shared world would keep running).
    const alpha = advance(runner, ui.menu || ui.photo ? 0 : delta, () => ({ [localId]: input }))
    // The jetpack sounds as loud as it pushes.
    const pack = runner.world.packs[localId], pushing = pack ? Math.hypot(pack.push.ahead, pack.push.across, pack.push.up) : 0
    setJetpackSound(ui.menu || ui.photo ? 0 : pack?.down && !ui.board ? 0.3 * pushing : pushing)

    const renderPos = load(displayPos(runner, localId, alpha, t.display), game.renderPos)
    game.renderTime = displayTime(runner, alpha)
    t.up.copy(renderPos).normalize()
    // The heading follows the ground to the rendered moment.
    toInertial(body, game.renderTime, heading.current!, h)
    h.addScaledVector(t.up, -h.dot(t.up)).normalize()

    // --- First-person camera (or, seated at a console, the view of its monitors) ---
    if (surfaceView) {
      const seated = ui.seat !== null ? seatView(ui.seat.focus, game.renderTime, t.seatEye, t.seatLook)
        : ui.board && boardView(runner.world.packs[localId], body, game.renderTime, t.seatEye, t.seatLook)
      if (seated) {
        // Glide over about a third of a second from where the eyes are when you stand.
        if (!glide.current) {
          glide.current = new Glide()
          t.pos.copy(renderPos).addScaledVector(t.up, params.eyeOffset)
          glide.current.start(body, game.renderTime, t.pos, t.target.copy(t.pos).add(game.lookDir))
        }
        glide.current.step(body, game.renderTime, delta, t.seatEye, t.seatLook)
        camera.position.copy(t.seatEye)
        camera.up.copy(t.up)
        camera.lookAt(t.seatLook)
        setDepthRange(camera, 0.05, 4e5)
      } else {
        glide.current = null
        camera.position.copy(renderPos).addScaledVector(t.up, params.eyeOffset)
        t.lookDir.copy(h).multiplyScalar(Math.cos(pitch.current)).addScaledVector(t.up, Math.sin(pitch.current))
        camera.up.copy(t.up)
        camera.lookAt(t.target.copy(camera.position).add(t.lookDir))
        setDepthRange(camera, 0.3, 4e5)
        game.lookDir.copy(t.lookDir)
      }
    }

    // --- Where does the current coast end? ---
    load(me.pos, t.pos)
    load(me.vel, t.vel)
    // Where you go if the jets stop now. While they push that is no place to mark on the ground.
    game.coasting = pushing < 2e-3
    game.prediction = me.grounded ? null : findImpact(t.pos, t.vel, body, {
      t0: worldTime(runner.world),
      contactRadius: params.radius,
      maxTime: PREDICT_HORIZON,
    })

    // --- HUD ---
    if (hudRef.current) {
      const { lat, lon } = latLon(toBodyFixed(body, game.renderTime, renderPos, t.fixed))
      const sunAlt = Math.asin(Math.max(-1, Math.min(1, game.sunDir.dot(t.up)))) / DEG
      const stats: HudStats = {
        lat, lon, isGrounded: me.grounded, sun: sunAlt, warp: runner.warp, seated: ui.seat !== null || ui.board || ui.menu !== null || ui.photo,
      }
      // Heading for the compass: clockwise from north, where north is towards the spin pole (+y)
      // along the ground and east is the way the ground turns (north × up).
      const north = t.north.set(0, 1, 0).addScaledVector(t.up, -t.up.y)
      if (north.lengthSq() > 1e-12) {
        north.normalize()
        const east = t.east.crossVectors(north, t.up)
        stats.heading = (Math.atan2(h.dot(east), h.dot(north)) / DEG + 360) % 360
      }
      if (!me.grounded) {
        const impact = game.prediction?.reason === 'impact' ? game.prediction.time : null
        Object.assign(stats, orbitalElements(t.pos, t.vel, body), {
          alt: t.pos.length() - ground.radiusAt(body, worldTime(runner.world), t.pos) - params.radius,
          impact: game.coasting ? impact : null,
        })
        // A period only means something if the orbit completes.
        if (impact != null) stats.period = null
      }
      // Speed over the ground (the ground itself moves, about 0.4 m/s at the equator).
      stats.speed = t.vel.clone().sub(corotatingVelocity(body, t.pos)).length()
      // The derelict's beacon, until someone claims it (and switches it off).
      const derelict = runner.world.structures[DERELICT_ID]
      if (derelict && derelict.owner === NOBODY && derelict.bodyId === body.id) {
        if (game.renderTime - beacon.current.time > 0.5 || game.renderTime < beacon.current.time) {
          // The receiver's antenna is 1.5 m above the ground.
          const rx = toBodyFixed(body, game.renderTime, renderPos.clone().addScaledVector(t.up, 1.5))
          beacon.current = { time: game.renderTime, dbm: beaconSignal(body, load(derelict.site), rx).dbm }
        }
        // Bearing: the direction to it in the horizontal plane, against where you face.
        const to = toInertial(body, game.renderTime, load(derelict.site)).sub(renderPos)
        to.addScaledVector(t.up, -to.dot(t.up))
        const right = h.clone().cross(t.up)
        stats.beaconDbm = beacon.current.dbm
        stats.beaconBearing = Math.atan2(to.dot(right), to.dot(h)) / DEG
      }
      hudRef.current.update(stats)
    }
  })

  return null
}
