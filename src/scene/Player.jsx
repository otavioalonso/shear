import { useRef, useEffect, useMemo } from 'react'
import { player } from '../World'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { RigidBody } from '@react-three/rapier'

const mouseSensitivity = 0.002
const keyLookSpeed = 1.5
const gravityStrength = 20

const groundSpeed = 10
const upThrust = 50
const tangentialThrust = 25
const maxUpwardSpeed = 5

// Player coordinates: LAT, LON

// Player orbital stats: ALT, INC, LAN
// while on orbit, add: APO, PER, ARL

// Satellite orbit stats: ALT, INC, LAN

// Orbit prediction (base values for planetRadius=200, scaled at runtime)
// Use Rapier's default timestep (1/60s) so prediction matches actual physics
const RAPIER_DT = 1 / 60
const baseOrbitSteps = 2000
const baseFullOrbitSteps = 20000

export default function Player({ radius = 1, getAltitude, planetRadius = 200, hudRef }) {
  const { camera, gl } = useThree()
  const rb = useRef()
  const keys = useRef({})
  const pitch = useRef(0)

  // Persistent forward tangent vector (stays tangent to surface, survives across frames)
  const forwardTangent = useRef(new THREE.Vector3(0, 0, -1))

  // Landing marker
  const landingMarkerRef = useRef()
  const smoothedLandingPos = useRef(new THREE.Vector3())
  const hasSmoothedPos = useRef(false)
  const inOrbitMode = useRef(false)
  const modeStableTime = useRef(0)       // how long the predicted mode has been consistent
  const pendingMode = useRef(false)      // what mode the prediction currently wants
  const MODE_SWITCH_DELAY = 0.5          // seconds the prediction must be stable before switching

  // Scale factor relative to the base planet radius (200)
  const scale = planetRadius / 200

  // Orbit prediction values scaled to planet size
  // Keep Rapier's fixed dt; scale the number of steps to cover more time for larger planets
  const orbitSteps = Math.round(baseOrbitSteps * scale)
  const orbitTimeStep = RAPIER_DT
  const fullOrbitSteps = Math.round(baseFullOrbitSteps * scale)
  const fullOrbitTimeStep = RAPIER_DT

  // Orbit direction triangle (shown when player won't land)
  const orbitTriangleRef = useRef()
  const orbitTriangleGeo = useMemo(() => {
    const s = scale
    const geo = new THREE.BufferGeometry()
    const verts = new Float32Array([
       0,       0,  4 * s,   // tip (forward)
      -2 * s,   0, -2 * s,   // back-left
       2 * s,   0, -2 * s,   // back-right
    ])
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3))
    geo.computeVertexNormals()
    return geo
  }, [scale])

  // Full orbit line (shown when player is in a stable orbit)
  const orbitLineGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const positions = new Float32Array(fullOrbitSteps * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setDrawRange(0, 0)
    return geo
  }, [fullOrbitSteps])
  const orbitLineMat = useMemo(() => new THREE.LineBasicMaterial({
    color: 0x00ffff,
    transparent: true,
    opacity: 0.5,
    depthTest: false,
  }), [])
  const orbitLineObject = useMemo(() => {
    const line = new THREE.Line(orbitLineGeo, orbitLineMat)
    line.frustumCulled = false
    line.visible = false
    return line
  }, [orbitLineGeo, orbitLineMat])

  // Brown noise for jetpack
  const jetpackAudio = useRef(null)
  const jetpackPlaying = useRef(false)

  useEffect(() => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const bufferSize = 4096
    const brownNode = ctx.createScriptProcessor(bufferSize, 1, 1)
    let lastOut = 0
    brownNode.onaudioprocess = (e) => {
      const output = e.outputBuffer.getChannelData(0)
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1
        lastOut = (lastOut + 0.02 * white) / 1.02
        output[i] = lastOut * 3.5 // amplify
      }
    }
    const gainNode = ctx.createGain()
    gainNode.gain.value = 0
    brownNode.connect(gainNode)
    gainNode.connect(ctx.destination)

    jetpackAudio.current = { ctx, gainNode }

    return () => {
      brownNode.disconnect()
      gainNode.disconnect()
      ctx.close()
    }
  }, [])

  // Initial positioning on planet surface
  useEffect(() => {
    if (!getAltitude || !rb.current) return
    const surfaceVec = getAltitude(player.position.x, player.position.y, player.position.z)
    const surfaceRadius = surfaceVec.length()
    const startPos = surfaceVec.clone().normalize().multiplyScalar(surfaceRadius + radius)
    rb.current.setTranslation({ x: startPos.x, y: startPos.y, z: startPos.z }, true)
    rb.current.setLinvel({ x: 0, y: 0, z: 0 }, true)
    player.position.x = startPos.x
    player.position.y = startPos.y
    player.position.z = startPos.z

    // Initialize forward tangent perpendicular to the surface normal
    const normal = startPos.clone().normalize()
    const worldUp = new THREE.Vector3(0, 1, 0)
    let tangent = new THREE.Vector3().crossVectors(worldUp, normal)
    if (tangent.lengthSq() < 1e-6) {
      tangent = new THREE.Vector3().crossVectors(new THREE.Vector3(1, 0, 0), normal)
    }
    forwardTangent.current.copy(tangent.normalize())
  }, [getAltitude])

  function onKey(e) {
    const down = e.type === 'keydown'
    if (e.code === 'KeyW') keys.current.forward = down
    if (e.code === 'KeyS') keys.current.backward = down
    if (e.code === 'KeyA') keys.current.left = down
    if (e.code === 'KeyD') keys.current.right = down
    if (e.code === 'Space') {
      keys.current.up = down
    }
    if (e.code === 'ArrowUp') keys.current.lookUp = down
    if (e.code === 'ArrowDown') keys.current.lookDown = down
    if (e.code === 'ArrowLeft') keys.current.lookLeft = down
    if (e.code === 'ArrowRight') keys.current.lookRight = down
  }

  // Accumulate yaw/pitch deltas from mouse
  const yawDelta = useRef(0)
  const pitchDelta = useRef(0)

  function onMouseMove(e) {
    if (document.pointerLockElement !== gl.domElement) return
    yawDelta.current -= (e.movementX || 0) * mouseSensitivity
    pitchDelta.current -= (e.movementY || 0) * mouseSensitivity
  }

  function onPointerDown() {
    gl.domElement.requestPointerLock()
  }

  useEffect(() => {
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('mousemove', onMouseMove)
    gl.domElement.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('mousemove', onMouseMove)
      gl.domElement.removeEventListener('pointerdown', onPointerDown)
    }
  }, [gl.domElement])

  useFrame((state, delta) => {
    if (!rb.current) return

    // Ensure the camera can see far enough for orbits and the planet
    camera.near = 0.1
    camera.far = 50000
    camera.updateProjectionMatrix()

    const dt = Math.min(delta, 1 / 60)

    const t = rb.current.translation()
    const position = new THREE.Vector3(t.x, t.y, t.z)
    const normal = position.clone().normalize()

    // --- Re-orthogonalize forward tangent against current normal ---
    // This keeps the forward vector tangent to the surface as the player moves around the globe
    forwardTangent.current.sub(normal.clone().multiplyScalar(forwardTangent.current.dot(normal)))
    if (forwardTangent.current.lengthSq() < 1e-6) {
      // Degenerate case: pick an arbitrary tangent
      const worldUp = new THREE.Vector3(0, 1, 0)
      forwardTangent.current.crossVectors(worldUp, normal)
      if (forwardTangent.current.lengthSq() < 1e-6) {
        forwardTangent.current.crossVectors(new THREE.Vector3(1, 0, 0), normal)
      }
    }
    forwardTangent.current.normalize()

    // --- Apply yaw (rotate forward tangent around surface normal) ---
    let yawAmount = yawDelta.current
    yawDelta.current = 0
    if (keys.current.lookLeft) yawAmount += keyLookSpeed * dt
    if (keys.current.lookRight) yawAmount -= keyLookSpeed * dt

    if (Math.abs(yawAmount) > 1e-8) {
      const yawQuat = new THREE.Quaternion().setFromAxisAngle(normal, yawAmount)
      forwardTangent.current.applyQuaternion(yawQuat).normalize()
    }

    // --- Apply pitch (clamp) ---
    let pitchAmount = pitchDelta.current
    pitchDelta.current = 0
    if (keys.current.lookUp) pitchAmount += keyLookSpeed * dt
    if (keys.current.lookDown) pitchAmount -= keyLookSpeed * dt

    pitch.current += pitchAmount
    pitch.current = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, pitch.current))

    // --- Build local coordinate frame ---
    const front = forwardTangent.current.clone() // tangent forward (on surface)
    const right = new THREE.Vector3().crossVectors(normal, front).normalize() // tangent right

    // --- Set camera position and orientation ---
    camera.position.copy(position).addScaledVector(normal, 2)

    // Build camera look target: pitch rotates the look direction between front and normal
    const lookDir = front.clone().multiplyScalar(Math.cos(pitch.current))
      .addScaledVector(normal, Math.sin(pitch.current))
    const lookTarget = camera.position.clone().add(lookDir)

    camera.up.copy(normal)
    camera.lookAt(lookTarget)

    // --- Movement directions (always tangent to surface) ---
    const frontDirection = front
    const rightDirection = right

    // Movement input
    const moveInput = new THREE.Vector3()
    if (keys.current.forward) moveInput.add(frontDirection)
    if (keys.current.backward) moveInput.sub(frontDirection)
    if (keys.current.left) moveInput.add(rightDirection)
    if (keys.current.right) moveInput.sub(rightDirection)

    // Altitude check for grounded/floating
    let isGrounded = false
    let surfacePosition = null
    if (getAltitude) {
      const surfaceVec = getAltitude(position.x, position.y, position.z)
      const altitude = position.distanceTo(surfaceVec)
      isGrounded = altitude < 2.5 * radius
      surfacePosition = surfaceVec
    }

    rb.current.resetForces(true)

    // Apply radial gravity only when NOT grounded
    // (when grounded, we snap to surface + set velocity directly — no gravity needed)
    if (!isGrounded) {
      rb.current.addForce(normal.clone().multiplyScalar(-gravityStrength), true)
    }

    // Jetpack logic — Space immediately activates
    let isJetpacking = false
    if (keys.current.up) {
      // Continuous jetpack thrust (capped at max upward speed)
      const v = rb.current.linvel()
      const upwardSpeed = new THREE.Vector3(v.x, v.y, v.z).dot(normal)
      if (upwardSpeed < maxUpwardSpeed)
        rb.current.addForce(normal.clone().multiplyScalar(upThrust), true)

      // Start jetpack noise
      if (!jetpackPlaying.current && jetpackAudio.current) {
        const { ctx, gainNode } = jetpackAudio.current
        if (ctx.state === 'suspended') ctx.resume()
        gainNode.gain.cancelScheduledValues(ctx.currentTime)
        gainNode.gain.setValueAtTime(0.6, ctx.currentTime)
        jetpackPlaying.current = true
      }

      isJetpacking = true
    }

    // Fade out jetpack noise when not thrusting
    if (!isJetpacking) {
      if (jetpackPlaying.current && jetpackAudio.current) {
        const { ctx, gainNode } = jetpackAudio.current
        gainNode.gain.cancelScheduledValues(ctx.currentTime)
        gainNode.gain.setTargetAtTime(0, ctx.currentTime, 0.15)
        jetpackPlaying.current = false
      }
    }

    // Ground movement (only if not jetpacking)
    if (isGrounded && !isJetpacking) {
      // Snap player to surface to prevent drift/jitter
      if (surfacePosition) {
        const snapPos = surfacePosition.clone().addScaledVector(normal, radius)
        rb.current.setTranslation({ x: snapPos.x, y: snapPos.y, z: snapPos.z }, true)
      }

      if (moveInput.lengthSq() > 0) {
        const moveDir = moveInput.normalize()

        // Sample terrain slightly ahead to get the slope direction
        if (getAltitude) {
          const sampleDist = 0.5
          const aheadWorldPos = position.clone().addScaledVector(moveDir, sampleDist)
          const aheadSurface = getAltitude(aheadWorldPos.x, aheadWorldPos.y, aheadWorldPos.z)

          // Slope vector: direction from current surface to ahead surface
          const slopeDir = aheadSurface.clone().sub(surfacePosition).normalize()

          // Move along the slope at ground speed
          const slopeVel = slopeDir.multiplyScalar(groundSpeed)
          rb.current.setLinvel({ x: slopeVel.x, y: slopeVel.y, z: slopeVel.z }, true)
        } else {
          const tangentialVel = moveDir.multiplyScalar(groundSpeed)
          rb.current.setLinvel({ x: tangentialVel.x, y: tangentialVel.y, z: tangentialVel.z }, true)
        }
      } else {
        rb.current.setLinvel({ x: 0, y: 0, z: 0 }, true)
      }
    } else if (!isGrounded) {
      // Floating: WASD applies impulses
      if (moveInput.lengthSq() > 0) {
        moveInput.normalize().multiplyScalar(tangentialThrust * dt)
        rb.current.applyImpulse({ x: moveInput.x, y: moveInput.y, z: moveInput.z }, true)
      }
    }

    // --- Landing marker / orbit arrow ---
    if (!isGrounded && getAltitude) {
      const v = rb.current.linvel()
      const mass = rb.current.mass()
      const simPos = position.clone().addScaledVector(normal, radius)
      const simVel = new THREE.Vector3(v.x, v.y, v.z)
      const gravAccel = gravityStrength / mass

      // Symplectic Euler (matches Rapier's integrator)
      // a(pos) = -gravAccel * normalize(pos)
      const accel = (p) => p.clone().normalize().multiplyScalar(-gravAccel)

      let landingPoint = null
      for (let i = 0; i < orbitSteps; i++) {
        const h = orbitTimeStep

        // vel += a(pos) * h  (velocity updated first)
        simVel.addScaledVector(accel(simPos), h)

        // pos += vel * h  (uses updated velocity)
        simPos.addScaledVector(simVel, h)

        const surfaceVec = getAltitude(simPos.x, simPos.y, simPos.z)
        if (simPos.distanceTo(surfaceVec) < radius) {
          landingPoint = surfaceVec
          break
        }
      }

      // Time-based debounce: prediction must be stable for MODE_SWITCH_DELAY
      // seconds before actually switching display mode.
      const wantsOrbit = !landingPoint
      if (wantsOrbit !== pendingMode.current) {
        // Prediction changed — reset timer
        pendingMode.current = wantsOrbit
        modeStableTime.current = 0
      } else {
        modeStableTime.current += dt
      }

      // Only switch mode if the prediction has been stable long enough
      if (modeStableTime.current >= MODE_SWITCH_DELAY) {
        inOrbitMode.current = pendingMode.current
      }

      if (!inOrbitMode.current) {
        // Landing mode — show landing ring
        if (landingPoint && landingMarkerRef.current) {
          const surfNormal = landingPoint.clone().normalize()
          const targetPos = landingPoint.clone().addScaledVector(surfNormal, 0.3 * scale)

          if (!hasSmoothedPos.current) {
            smoothedLandingPos.current.copy(targetPos)
            hasSmoothedPos.current = true
          } else {
            const alpha = 1 - Math.pow(0.05, dt)
            smoothedLandingPos.current.lerp(targetPos, alpha)
          }

          landingMarkerRef.current.position.copy(smoothedLandingPos.current)
          const smoothNormal = smoothedLandingPos.current.clone().normalize()
          landingMarkerRef.current.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            smoothNormal
          )
          landingMarkerRef.current.visible = true
        }
        if (orbitTriangleRef.current) orbitTriangleRef.current.visible = false
        orbitLineObject.visible = false
      } else {
        // Orbit mode — show triangle + full orbit line
        if (landingMarkerRef.current) landingMarkerRef.current.visible = false
        hasSmoothedPos.current = false

        const vel = new THREE.Vector3(v.x, v.y, v.z)
        // Get tangential component of velocity (strip out radial part)
        const tangentialVel = vel.clone().addScaledVector(normal, -vel.dot(normal))
        const tangentialSpeed = tangentialVel.length()

        if (tangentialSpeed > 0.1 && getAltitude && orbitTriangleRef.current) {
          const tangentialDir = tangentialVel.clone().normalize()
          // Project a point on the surface ahead in the orbit direction
          const angle = Math.PI / 6
          const aheadPos = position.clone().normalize()
            .multiplyScalar(Math.cos(angle))
            .addScaledVector(tangentialDir, Math.sin(angle))
            .normalize()
          const surfacePoint = getAltitude(aheadPos.x, aheadPos.y, aheadPos.z)
          const surfNormal = surfacePoint.clone().normalize()

          const triForward = tangentialDir.clone()
            .addScaledVector(surfNormal, -tangentialDir.dot(surfNormal))
            .normalize()
          const triRight = new THREE.Vector3().crossVectors(surfNormal, triForward).normalize()

          const rotMatrix = new THREE.Matrix4().makeBasis(triRight, surfNormal, triForward)
          orbitTriangleRef.current.position.copy(surfacePoint).addScaledVector(surfNormal, 1 * scale)
          orbitTriangleRef.current.quaternion.setFromRotationMatrix(rotMatrix)
          orbitTriangleRef.current.visible = true
        } else if (orbitTriangleRef.current) {
          orbitTriangleRef.current.visible = false
        }

        // Trace full orbit line — rotated 90° around the tangential velocity axis
        // so the player can see the shape of the orbit from the side
        {
          const posArr = orbitLineGeo.attributes.position.array
          const simP = position.clone()
          const simV = vel.clone()
          const gAcc = gravAccel
          const startPos = simP.clone()
          let pointCount = 0

          const orbitAccel = (p) => p.clone().normalize().multiplyScalar(-gAcc)

          // Rotation: 90° around the tangential velocity direction (through the origin)
          const rotAxis = tangentialVel.clone().normalize()
          const rotQuat = new THREE.Quaternion().setFromAxisAngle(rotAxis, Math.PI / 2)

          for (let i = 0; i < fullOrbitSteps; i++) {
            // Rotate the simulated point into the display plane
            const displayPoint = simP.clone().applyQuaternion(rotQuat)
            posArr[i * 3] = displayPoint.x
            posArr[i * 3 + 1] = displayPoint.y
            posArr[i * 3 + 2] = displayPoint.z
            pointCount++

            // Symplectic Euler (matches Rapier's integrator)
            const h = fullOrbitTimeStep

            // vel += a(pos) * h  (velocity updated first)
            simV.addScaledVector(orbitAccel(simP), h)

            // pos += vel * h  (uses updated velocity)
            simP.addScaledVector(simV, h)

            // Check if we've come back near the start (closed orbit)
            if (i > 20 && simP.distanceTo(startPos) < simP.length() * 0.02) {
              const closePoint = startPos.clone().applyQuaternion(rotQuat)
              posArr[pointCount * 3] = closePoint.x
              posArr[pointCount * 3 + 1] = closePoint.y
              posArr[pointCount * 3 + 2] = closePoint.z
              pointCount++
              break
            }

            // Stop if it hits the ground
            if (getAltitude) {
              const sv = getAltitude(simP.x, simP.y, simP.z)
              if (simP.distanceTo(sv) < radius) break
            }
          }

          orbitLineGeo.attributes.position.needsUpdate = true
          orbitLineGeo.setDrawRange(0, pointCount)
          orbitLineObject.visible = true
        }
      }
    } else {
      if (landingMarkerRef.current) landingMarkerRef.current.visible = false
      if (orbitTriangleRef.current) orbitTriangleRef.current.visible = false
      orbitLineObject.visible = false
      hasSmoothedPos.current = false
      inOrbitMode.current = false
      modeStableTime.current = 0
      pendingMode.current = false
    }

    // --- HUD Stats ---
    if (hudRef?.current) {
      const posNorm = normal
      const lat = Math.asin(THREE.MathUtils.clamp(posNorm.y, -1, 1)) * 180 / Math.PI
      const lon = Math.atan2(posNorm.z, posNorm.x) * 180 / Math.PI

      const hudStats = { lat, lon, isGrounded }

      if (!isGrounded && surfacePosition) {
        const alt = position.distanceTo(surfacePosition) - radius

        const vv = rb.current.linvel()
        const vel = new THREE.Vector3(vv.x, vv.y, vv.z)
        const mass = rb.current.mass()
        const gA = gravityStrength / mass

        // Angular momentum vector h = r × v
        const hVec = new THREE.Vector3().crossVectors(position, vel)
        const hLen = hVec.length()
        const hNorm = hLen > 1e-6
          ? hVec.clone().divideScalar(hLen)
          : new THREE.Vector3(0, 1, 0)

        // Inclination: angle between h and north pole (Y axis)
        const inc = Math.acos(THREE.MathUtils.clamp(hNorm.y, -1, 1)) * 180 / Math.PI

        // Longitude of Ascending Node: direction of (Y × h) projected onto equatorial plane
        // Y × (hx, hy, hz) = (hz, 0, -hx)
        const nodeVec = new THREE.Vector3(hVec.z, 0, -hVec.x)
        const nodeLen = nodeVec.length()
        const nodeNorm = nodeLen > 1e-6
          ? nodeVec.clone().divideScalar(nodeLen)
          : new THREE.Vector3(1, 0, 0)
        let lan = Math.atan2(nodeNorm.z, nodeNorm.x) * 180 / Math.PI
        if (lan < 0) lan += 360

        // Argument of Latitude: signed angle from ascending node to current position in orbital plane
        const sinARL = new THREE.Vector3().crossVectors(nodeNorm, posNorm).dot(hNorm)
        const cosARL = nodeNorm.dot(posNorm)
        let arl = Math.atan2(sinARL, cosARL) * 180 / Math.PI
        if (arl < 0) arl += 360

        // APO / PER via constant-g orbital mechanics
        // At turning points (radial vel = 0): g*r³ − E*r² + L²/2 = 0
        // where E = v²/2 + g*r  (specific energy for linear gravity potential)
        const L2 = hLen * hLen
        const r  = position.length()
        const E  = vel.lengthSq() / 2 + gA * r
        let apo = null, per = null

        if (L2 > planetRadius) {
          const g   = gA
          const ff  = (rr) => g * rr * rr * rr - E * rr * rr + L2 / 2
          // r_eq: circular orbit radius for this angular momentum (L² = g*r_eq³)
          const r_eq = Math.cbrt(L2 / g)

          // PER: bisect on [tiny, r_eq]  — ff(tiny)>0, ff(r_eq)≤0
          let pLo = r_eq * 0.001, pHi = r_eq
          for (let i = 0; i < 52; i++) {
            const mid = (pLo + pHi) / 2
            if (ff(pLo) * ff(mid) <= 0) pHi = mid
            else pLo = mid
          }
          per = (pLo + pHi) / 2 - planetRadius

          // APO: bisect on [r_eq, large]  — find upper bracket first
          let aHi = Math.max(r_eq * 4, r * 2 + r_eq)
          for (let i = 0; i < 64 && ff(aHi) < 0; i++) aHi *= 2
          let aLo = r_eq
          for (let i = 0; i < 52; i++) {
            const mid = (aLo + aHi) / 2
            if (ff(aLo) * ff(mid) <= 0) aHi = mid
            else aLo = mid
          }
          apo = (aLo + aHi) / 2 - planetRadius
        }

        Object.assign(hudStats, { alt, inc, lan, arl, apo, per })
      }

      hudRef.current.update(hudStats)
    }
  })

  return (
    <>
      <RigidBody ref={rb} type='dynamic' includeInvisible colliders="ball" ccd gravityScale={0} friction={50} restitution={0.2} >
        <mesh visible={false}>
          <sphereGeometry args={[radius, 8, 8]} />
        </mesh>
      </RigidBody>
      <mesh ref={landingMarkerRef} visible={false} frustumCulled={false}>
        <ringGeometry args={[1.5 * scale, 2.5 * scale, 32]} />
        <meshBasicMaterial color={0xff4444} transparent opacity={0.45} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={orbitTriangleRef} geometry={orbitTriangleGeo} visible={false} frustumCulled={false}>
        <meshBasicMaterial color={0xff4444} transparent opacity={0.85} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <primitive object={orbitLineObject} />
    </>
  )
}
