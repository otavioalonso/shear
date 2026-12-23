import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

import type { Body } from '../sim/body'
import { hazeDepthAt } from '../sim/atmosphere'
import { game } from './game'
import { STYLE } from './style'
import { setAerialPerspective } from './regolith'

const RADIUS = 85000 // between the Sun's disk (80 km) and the stars (90 km), inside the far plane
const SUN_INTENSITY = 3 // as in Sun.tsx: the Sun's illuminance in the scene's light units

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/**
 * Single scattering of sunlight by a thin haze, optically thin:
 *   L = E ω P(θ) (1 − e^(−τ_path))
 * E the Sun's illuminance, ω the single-scattering albedo, P the
 * Henyey–Greenstein phase function (per steradian), τ_path the haze optical
 * depth along the line of sight: the vertical depth at the viewer's height,
 * times the airmass of a uniform shell of thickness H (sim/atmosphere.ts).
 * Computed at three wavelengths (R, G, B); the haze is thicker in blue.
 */
const fragmentShader = /* glsl */ `
  #include <common>
  varying vec3 vDir;
  uniform vec3 uUp;
  uniform vec3 uSun;
  uniform vec3 uTau;        // vertical optical depth at the viewer (R, G, B)
  uniform float uX;         // R / H
  uniform float uG;         // asymmetry
  uniform float uOmega;     // single-scattering albedo
  uniform float uE;         // illuminance, scene units
  uniform float uLit;       // fraction of the haze in sunlight (twilight)
  uniform float uBoost;     // art direction (style.ts)
  void main() {
    vec3 d = normalize(vDir);
    float mu = max(dot(d, uUp), 0.0);
    float airmass = sqrt(uX * uX * mu * mu + 2.0 * uX + 1.0) - uX * mu;
    vec3 tau = uTau * airmass;
    float c = dot(d, uSun);
    float g = uG;
    float hg = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5));
    vec3 L = uBoost * uE * uOmega * hg * (1.0 - exp(-tau)) * uLit;
    gl_FragColor = vec4(L, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/**
 * The haze glow of a thin atmosphere: a faint blue band along the horizon
 * and a bright forward-scattering halo around the Sun, as New Horizons saw
 * over Pluto. Drawn additively over the stars and under everything else.
 */
const aerial = new THREE.Color()

export default function Haze({ body }: { body: Body }) {
  const atm = body.params.atmosphere
  const mesh = useMemo(() => {
    if (!atm) return null
    const mat = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: {
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uTau: { value: new THREE.Vector3() },
        uX: { value: body.radius / atm.hazeScaleHeight },
        uG: { value: atm.hazeAsymmetry },
        uOmega: { value: 0.8 },
        uE: { value: SUN_INTENSITY },
        uLit: { value: 1 },
        uBoost: { value: STYLE.hazeBoost },
      },
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: false,
    })
    const m = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 48, 24), mat)
    m.renderOrder = -800 // after the stars and the Sun's disk, before the ground
    m.frustumCulled = false
    return m
  }, [atm, body.radius])

  useFrame(({ camera }) => {
    if (!mesh || !atm) return
    mesh.position.copy(camera.position)
    const u = (mesh.material as THREE.ShaderMaterial).uniforms
    const up = camera.position.clone().normalize()
    u.uUp.value.copy(up)
    u.uSun.value.copy(game.sunDir)
    // Haze above the viewer thins with height (scale height H).
    const h = Math.max(0, camera.position.length() - body.radius)
    const k = Math.exp(-h / atm.hazeScaleHeight)
    u.uTau.value.set(hazeDepthAt(atm, 610) * k, hazeDepthAt(atm, 550) * k, hazeDepthAt(atm, 465) * k)
    // The haze stays sunlit until the Sun is about sqrt(2H/R) below the horizon.
    const sunAlt = Math.asin(Math.max(-1, Math.min(1, game.sunDir.dot(up))))
    const dip = Math.sqrt((2 * atm.hazeScaleHeight) / body.radius)
    u.uLit.value = THREE.MathUtils.smoothstep(sunAlt, -dip, 0.03)

    // Aerial perspective for the ground (regolith.ts): extinction at the
    // viewer's height, β = τ(550 nm)/H, and the glow of a thick column of
    // sunlit haze, E ω / 4π (the phase function averaged over directions),
    // bluer where the haze is thicker. Exaggerated by STYLE.aerialPerspective.
    const t550 = hazeDepthAt(atm, 550)
    const beta = ((t550 * k) / atm.hazeScaleHeight) * STYLE.aerialPerspective
    const glow = (SUN_INTENSITY * 0.8) / (4 * Math.PI) * u.uLit.value
    aerial.setRGB(glow * (hazeDepthAt(atm, 610) / t550), glow, glow * (hazeDepthAt(atm, 465) / t550))
    setAerialPerspective(aerial, beta)
  })

  return mesh ? <primitive object={mesh} /> : null
}
