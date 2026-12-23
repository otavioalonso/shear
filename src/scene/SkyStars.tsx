import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { DEG } from '../sim/astro/constants'
import { blackbodyRgb, bvToTemperature } from '../sim/sky/photometry'
import { game } from './game'

const RADIUS = 90000 // inside the camera's far plane

const vertexShader = /* glsl */ `
  attribute float mag;
  attribute vec3 color;
  uniform float limitMag;
  uniform float pixelRatio;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // Flux relative to a star 2.5 mag above the eye's current limit (drawn at full
    // intensity); a star at the limit gets a tenth of that, fainter ones fade out.
    float f = pow(10.0, -0.4 * (mag - (limitMag - 2.5)));
    vAlpha = clamp(f, 0.0, 1.0);
    gl_PointSize = clamp(1.7 * pow(f, 0.2), 1.7, 10.0) * pixelRatio;
    // Bright stars saturate the eye towards white.
    vColor = mix(color, vec3(1.0), clamp(0.15 * log(max(f, 1.0)), 0.0, 0.6));
  }
`

const fragmentShader = /* glsl */ `
  uniform float invExposure;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = exp(-dot(d, d) * 14.0) * vAlpha;
    if (a < 0.02) discard;
    // Brightness is in perceived units already: take the eye's exposure back out
    // (the post-processing applies it to the whole frame). The brightest stars
    // reach the glow threshold, as they do in a camera.
    gl_FragColor = vec4(vColor * a * 1.6 * invExposure, 1.0);
  }
`

/**
 * The real stars (the shipped catalog), at their J2000 positions in the
 * body's inertial frame, so they stay fixed while the asteroid turns under
 * them. Brightness follows magnitude; colour follows a blackbody at the
 * star's B−V temperature. How faint the eye reaches depends on adaptation:
 * about V = 6.5 at night, about 3 with sunlit ground in view.
 */
export default function SkyStars({ body }: { body: Body }) {
  const [catalog, setCatalog] = useState(game.catalog)
  useEffect(() => {
    if (catalog) return
    const id = window.setInterval(() => { if (game.catalog) { setCatalog(game.catalog); window.clearInterval(id) } }, 200)
    return () => window.clearInterval(id)
  }, [catalog])

  const points = useMemo(() => {
    if (!catalog) return null
    const n = catalog.count
    const pos = new Float32Array(3 * n)
    const col = new Float32Array(3 * n)
    const mag = new Float32Array(n)
    const v = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      v.set(catalog.unit[3 * i], catalog.unit[3 * i + 1], catalog.unit[3 * i + 2]).applyMatrix3(body.icrsToInertial)
      pos[3 * i] = v.x * RADIUS
      pos[3 * i + 1] = v.y * RADIUS
      pos[3 * i + 2] = v.z * RADIUS
      const [r, g, b] = blackbodyRgb(bvToTemperature(catalog.bv[i]))
      col[3 * i] = r; col[3 * i + 1] = g; col[3 * i + 2] = b
      mag[i] = catalog.vmag[i]
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geo.setAttribute('mag', new THREE.BufferAttribute(mag, 1))
    const mat = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: { limitMag: { value: 6.5 }, pixelRatio: { value: window.devicePixelRatio }, invExposure: { value: 1 } },
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: false,
    })
    const p = new THREE.Points(geo, mat)
    p.renderOrder = -1000 // first, so anything in the scene paints over it
    p.frustumCulled = false
    return p
  }, [catalog, body])

  useEffect(() => () => {
    points?.geometry.dispose()
    ;(points?.material as THREE.Material | undefined)?.dispose()
  }, [points])

  const limit = useRef(6.5)
  useFrame(({ camera, gl }, delta) => {
    if (!points) return
    ;(points.material as THREE.ShaderMaterial).uniforms.invExposure.value = 1 / Math.max(gl.toneMappingExposure, 1e-3)
    points.position.copy(camera.position)
    // Eye adaptation: sunlit ground in view raises the limit; adapt over a few seconds.
    const up = game.renderPos.clone().normalize()
    const sunAlt = Math.asin(Math.max(-1, Math.min(1, game.sunDir.dot(up)))) / DEG
    const day = game.view.mode === 'surface' ? THREE.MathUtils.smoothstep(sunAlt, -3, 3) : 0
    const target = 6.5 - 3.5 * day
    limit.current += (target - limit.current) * Math.min(1, delta * 0.7)
    ;(points.material as THREE.ShaderMaterial).uniforms.limitMag.value = limit.current
  })

  return points ? <primitive object={points} /> : null
}
