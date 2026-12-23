import * as THREE from 'three'

/**
 * The material of an airless, regolith-covered surface.
 *
 * Diffuse reflection follows the lunar-Lambert law (McEwen 1991), which fits
 * the Moon and asteroids far better than Lambert's: a mixture of
 * Lommel–Seeliger single scattering, 2μ₀/(μ₀ + μ), which has no limb
 * darkening (why the full Moon looks like a flat disk), and Lambert, μ₀,
 * weighted by L(α), which falls with phase angle α:
 *   r = A [ 2 L(α) μ₀/(μ₀ + μ) + (1 − L(α)) μ₀ ]
 *   L(α) = 1 − 0.019 α + 2.42e-4 α² − 1.46e-6 α³   (α in degrees)
 * μ₀ and μ are the cosines of the incidence and emission angles. The
 * opposition surge (the brightening within a few degrees of zero phase) is
 * left out.
 *
 * Albedo and colour come from the vertex colours (the terrain's albedo).
 *
 * Close to the viewer the shading also shows regolith roughness on scales
 * from a few metres down to pebbles (fractal noise, amplitudes of 25 cm to
 * 1 cm), and the grain-to-grain variation of albedo (±10 %), which the
 * terrain mesh is too coarse to carry. They only change the shading: the
 * ground the physics walks on is the smooth terrain, which differs from it
 * by at most a few tens of centimetres. Both fade out by 40 m, where they
 * would be smaller than a pixel and would only alias.
 */
/**
 * The fine relief is computed relative to an anchor near the viewer, a
 * multiple of PERIOD metres in body-fixed coordinates, and repeats exactly
 * every PERIOD metres; so the shader works with small, exact numbers on a
 * body a million metres across, and moving the anchor changes nothing.
 */
const PERIOD = 2048 // m
const uniforms = {
  uOriginHi: { value: new THREE.Vector3() },
  uOriginLo: { value: new THREE.Vector3() },
  uHaze: { value: new THREE.Color(0, 0, 0) },
  uHazeBeta: { value: 0 },
}

/**
 * Aerial perspective: light from the ground is dimmed by the haze between
 * it and you, and haze lit by the Sun adds its own glow, so distant ground
 * fades towards the colour of the sky near the horizon:
 *   L = L₀ e^{−βd} + L_haze (1 − e^{−βd})
 * with β the haze's extinction coefficient at the ground (per metre) and d
 * the distance. Haze.tsx sets both each frame.
 */
export function setAerialPerspective(haze: THREE.Color, beta: number): void {
  uniforms.uHaze.value.copy(haze)
  uniforms.uHazeBeta.value = beta
}

/** Move the anchor of the fine relief near `bodyFixed` (call once per frame). */
export function setRegolithOrigin(bodyFixed: THREE.Vector3): void {
  const snap = (x: number) => Math.round(x / PERIOD) * PERIOD
  const o = [snap(bodyFixed.x), snap(bodyFixed.y), snap(bodyFixed.z)]
  const hi = o.map(Math.fround)
  uniforms.uOriginHi.value.set(hi[0], hi[1], hi[2])
  uniforms.uOriginLo.value.set(o[0] - hi[0], o[1] - hi[1], o[2] - hi[2])
}

export function createRegolithMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uOriginHi = uniforms.uOriginHi
    shader.uniforms.uOriginLo = uniforms.uOriginLo
    shader.uniforms.uHaze = uniforms.uHaze
    shader.uniforms.uHazeBeta = uniforms.uHazeBeta
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aCenterHi;
        attribute vec3 aCenterLo;
        uniform vec3 uOriginHi;
        uniform vec3 uOriginLo;
        varying vec3 vBodyPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // Body-fixed position relative to the anchor: the differences of
        // nearly equal 32-bit numbers are exact (Sterbenz), so this keeps
        // millimetres a million metres from the centre.
        vBodyPos = ( ( aCenterHi - uOriginHi ) + ( aCenterLo - uOriginLo ) ) + position;`)

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBodyPos;\nuniform vec3 uHaze;\nuniform float uHazeBeta;\n${NOISE_GLSL}\n${PERTURB_GLSL}`)
      .replace('#include <opaque_fragment>', `{
          // Aerial perspective (setAerialPerspective).
          float t = 1.0 - exp( -uHazeBeta * length( vViewPosition ) );
          outgoingLight = mix( outgoingLight, uHaze, t );
        }
        #include <opaque_fragment>`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
        `{
          // Lunar-Lambert (McEwen 1991): see regolith.ts.
          float dotNVr = saturate( dot( geometryNormal, geometryViewDir ) );
          float alpha = degrees( acos( clamp( dot( directLight.direction, geometryViewDir ), -1.0, 1.0 ) ) );
          float L = clamp( 1.0 - 0.019 * alpha + 2.42e-4 * alpha * alpha - 1.46e-6 * alpha * alpha * alpha, 0.0, 1.0 );
          float shape = 2.0 * L / max( dotNL + dotNVr, 1e-3 ) + ( 1.0 - L );
          reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor ) * shape;
        }`,
      ))
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Regolith roughness, fading out with distance (see regolith.ts).
          float fade = 1.0 - smoothstep( 6.0, 40.0, length( vViewPosition ) );
          if ( fade > 0.0 ) {
            vec3 q = vBodyPos;
            float h = 0.25 * pnoise( q / 4.0, ${PERIOD / 4}.0 ) + 0.08 * pnoise( q, ${PERIOD}.0 )
              + 0.025 * pnoise( q * 4.0, ${PERIOD * 4}.0 ) + 0.01 * pnoise( q * 12.0, ${PERIOD * 12}.0 );
            h *= fade;
            normal = perturbRegolith( -vViewPosition, normal, vec2( dFdx( h ), dFdy( h ) ), faceDirection );
            diffuseColor.rgb *= 1.0 + fade * ( 0.07 * pnoise( q * 2.0 + 31.0, ${PERIOD * 2}.0 ) + 0.05 * pnoise( q * 8.0 + 17.0, ${PERIOD * 8}.0 ) );
          }
          // Patchiness from metres to a few hundred metres: drifts of frost and darker,
          // redder ground (±15 % in albedo), which the mesh's vertices are too far apart to carry.
          float far = 1.0 - smoothstep( 400.0, 1500.0, length( vViewPosition ) );
          if ( far > 0.0 ) {
            vec3 q = vBodyPos;
            float m = 0.6 * pnoise( q / 64.0 + 7.0, ${PERIOD / 64}.0 ) + 0.4 * pnoise( q / 16.0 + 3.0, ${PERIOD / 16}.0 );
            float frost = smoothstep( 0.25, 0.7, m ) * far;
            float dark = smoothstep( -0.2, -0.65, m ) * far;
            diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.84, 0.86 ) * max( diffuseColor.r, 0.5 ), 0.35 * frost );
            diffuseColor.rgb *= 1.0 - 0.18 * dark;
            diffuseColor.r *= 1.0 + 0.06 * dark;
          }
        }`)
  }
  material.customProgramCacheKey = () => 'regolith-v4'
  return material
}

/** Bump mapping from screen-space derivatives of a height (Mikkelsen 2010), as three.js's bumpMap does. */
const PERTURB_GLSL = /* glsl */ `
vec3 perturbRegolith( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
  vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
  vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
  vec3 vN = surf_norm;
  vec3 R1 = cross( vSigmaY, vN );
  vec3 R2 = cross( vN, vSigmaX );
  float fDet = dot( vSigmaX, R1 ) * faceDirection;
  vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
  return normalize( abs( fDet ) * surf_norm - vGrad );
}
`

/**
 * Periodic 3D gradient noise (Perlin's improved fade, hashed gradients) on
 * an integer lattice wrapped every `period` cells, so it tiles exactly with
 * the anchor's period. Values in about [−1, 1].
 */
const NOISE_GLSL = /* glsl */ `
vec3 latticeGrad( vec3 c, float period ) {
  c = mod( c, period );
  vec3 h = vec3( dot( c, vec3( 127.1, 311.7, 74.7 ) ), dot( c, vec3( 269.5, 183.3, 246.1 ) ), dot( c, vec3( 113.5, 271.9, 124.6 ) ) );
  return -1.0 + 2.0 * fract( sin( h ) * 43758.5453123 );
}
float pnoise( vec3 x, float period ) {
  vec3 i = floor( x );
  vec3 f = x - i;
  vec3 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
  float n000 = dot( latticeGrad( i, period ), f );
  float n100 = dot( latticeGrad( i + vec3( 1, 0, 0 ), period ), f - vec3( 1, 0, 0 ) );
  float n010 = dot( latticeGrad( i + vec3( 0, 1, 0 ), period ), f - vec3( 0, 1, 0 ) );
  float n110 = dot( latticeGrad( i + vec3( 1, 1, 0 ), period ), f - vec3( 1, 1, 0 ) );
  float n001 = dot( latticeGrad( i + vec3( 0, 0, 1 ), period ), f - vec3( 0, 0, 1 ) );
  float n101 = dot( latticeGrad( i + vec3( 1, 0, 1 ), period ), f - vec3( 1, 0, 1 ) );
  float n011 = dot( latticeGrad( i + vec3( 0, 1, 1 ), period ), f - vec3( 0, 1, 1 ) );
  float n111 = dot( latticeGrad( i + vec3( 1, 1, 1 ), period ), f - vec3( 1, 1, 1 ) );
  return 1.4 * mix( mix( mix( n000, n100, u.x ), mix( n010, n110, u.x ), u.y ),
                    mix( mix( n001, n101, u.x ), mix( n011, n111, u.x ), u.y ), u.z );
}
`
