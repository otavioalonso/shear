import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { DEG } from '../sim/astro/constants'
import { blackbodyRgb } from '../sim/sky/photometry'
import { icrsToGalactic, milkyWaySurfaceBrightness } from '../sim/sky/milkyway'
import { game } from './game'
import { STYLE } from './style'

const RADIUS = 95000 // behind the stars (SkyStars draws at 90 km)
const W = 512, H = 256

/**
 * The Milky Way: the integrated starlight of the Galaxy (sim/sky/milkyway.ts,
 * calibrated to Pioneer 10's measurements), drawn on the sky in the body's
 * inertial frame, so it turns overhead with the stars.
 *
 * Brightness is drawn as the star field is (SkyStars.tsx): in units of what
 * the eye perceives, not physical radiance, which the eye's adaptation
 * spans by a factor of a million. A surface brightness of 21 mag/arcsec²
 * (a bright stretch of the band) is drawn at a fixed level times
 * STYLE.milkyWay; brighter and fainter parts scale with their flux. The
 * band fades out as the eye's limit drops (twilight, sunlit ground): under
 * a limiting magnitude of about 5 it is not seen. Only light above the
 * eye's contrast threshold for faint extended glows is seen: the threshold
 * is taken as 22.4 mag/arcsec² (the faint zodiacal and background light the
 * band must stand out against), and only the excess is drawn. At these
 * levels the eye sees with its rods, which do not see colour: the band is
 * drawn a faintly cool white (the Purkinje shift), not in the starlight's
 * real warm colour (an old population, B−V ≈ 0.9).
 */
export default function MilkyWay({ body }: { body: Body }) {
  const { gl } = useThree()
  const texture = useMemo(() => {
    const data = new Uint16Array(W * H)
    const t = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.HalfFloatType)
    t.magFilter = THREE.LinearFilter
    t.minFilter = THREE.LinearFilter
    t.wrapS = THREE.RepeatWrapping
    return t
  }, [])
  // The map takes a moment to integrate: a few rows a frame, so nothing stutters.
  const row = useRef(0)

  const material = useMemo(() => {
    const m = new THREE.Matrix3().multiplyMatrices(icrsToGalactic(), body.inertialToIcrs)
    const [r, g, b] = blackbodyRgb(7500)
    return new THREE.ShaderMaterial({
      uniforms: {
        map: { value: texture }, toGalactic: { value: m }, tint: { value: new THREE.Color(r, g, b) },
        level: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        uniform mat3 toGalactic;
        uniform vec3 tint;
        uniform float level;
        varying vec3 vDir;
        const float PI = 3.141592653589793;
        void main() {
          vec3 g = toGalactic * normalize(vDir);
          float l = atan(g.y, g.x), b = asin(clamp(g.z, -1.0, 1.0));
          float flux = texture2D(map, vec2(0.5 + l / (2.0 * PI), 0.5 - b / PI)).r;
          // The excess over the contrast threshold (22.4 mag/arcsec² is 0.275 of the 21 mag/arcsec² unit).
          float seen = max(flux - 0.275, 0.0);
          gl_FragColor = vec4(tint * seen * level, 1.0);
        }`,
      side: THREE.BackSide, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
    })
  }, [texture, body])
  useEffect(() => () => { texture.dispose(); material.dispose() }, [texture, material])

  const mesh = useRef<THREE.Mesh>(null)
  const seen = useRef(0)
  useFrame(({ camera }, delta) => {
    // Integrate a few more rows of the map.
    if (row.current < H) {
      const data = texture.image.data as Uint16Array
      const end = Math.min(H, row.current + 6)
      for (let j = row.current; j < end; j++) {
        const b = (90 - ((j + 0.5) * 180) / H) * DEG
        for (let i = 0; i < W; i++) {
          const mu = milkyWaySurfaceBrightness((-180 + ((i + 0.5) * 360) / W) * DEG, b)
          data[j * W + i] = THREE.DataUtils.toHalfFloat(10 ** (-0.4 * (mu - 21)))
        }
      }
      row.current = end
      if (end === H) texture.needsUpdate = true
    }
    if (mesh.current) mesh.current.position.copy(camera.position)
    // Visible only to a dark-adapted eye: the same day/night test as the stars.
    const up = game.renderPos.clone().normalize()
    const sunAlt = Math.asin(Math.max(-1, Math.min(1, game.sunDir.dot(up)))) / DEG
    const dark = game.view.mode === 'map' ? 1 : 1 - THREE.MathUtils.smoothstep(sunAlt, -12, -2)
    const indoorsLit = game.indoors?.powered ? 0 : 1
    seen.current += (dark * indoorsLit - seen.current) * Math.min(1, delta * 0.5)
    // Perceived units: take the eye's exposure back out (as the stars do).
    // Less dark-adapted (bright windows near you) sees less of it: by the square root of the
    // adaptation, against the full night adaptation (×12, Sun.tsx).
    const exposure = Math.max(gl.toneMappingExposure, 1e-3)
    const adapted = Math.sqrt(Math.min(1, exposure / 12))
    material.uniforms.level.value = row.current === H
      ? (0.06 * STYLE.milkyWay * seen.current * adapted) / exposure : 0
  })

  return (
    <mesh ref={mesh} material={material} renderOrder={-1001} frustumCulled={false}>
      <sphereGeometry args={[RADIUS, 64, 32]} />
    </mesh>
  )
}
