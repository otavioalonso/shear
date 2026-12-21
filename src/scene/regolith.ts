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
export function createRegolithMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBodyPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBodyPos = position;')

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBodyPos;\n${NOISE_GLSL}\n${PERTURB_GLSL}`)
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
            float h = 0.25 * snoise( q / 4.0 ) + 0.08 * snoise( q ) + 0.025 * snoise( q * 4.0 ) + 0.01 * snoise( q * 12.0 );
            h *= fade;
            normal = perturbRegolith( -vViewPosition, normal, vec2( dFdx( h ), dFdy( h ) ), faceDirection );
            diffuseColor.rgb *= 1.0 + fade * ( 0.07 * snoise( q * 1.7 + 31.0 ) + 0.05 * snoise( q * 7.0 + 17.0 ) );
          }
        }`)
  }
  material.customProgramCacheKey = () => 'regolith-v2'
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
 * 3D simplex noise, by Ian McEwan and Stefan Gustavson (Ashima Arts),
 * https://github.com/ashima/webgl-noise, MIT licence.
 */
const NOISE_GLSL = /* glsl */ `
vec3 mod289( vec3 x ) { return x - floor( x * ( 1.0 / 289.0 ) ) * 289.0; }
vec4 mod289( vec4 x ) { return x - floor( x * ( 1.0 / 289.0 ) ) * 289.0; }
vec4 permute( vec4 x ) { return mod289( ( ( x * 34.0 ) + 10.0 ) * x ); }
vec4 taylorInvSqrt( vec4 r ) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise( vec3 v ) {
  const vec2 C = vec2( 1.0 / 6.0, 1.0 / 3.0 );
  const vec4 D = vec4( 0.0, 0.5, 1.0, 2.0 );
  vec3 i = floor( v + dot( v, C.yyy ) );
  vec3 x0 = v - i + dot( i, C.xxx );
  vec3 g = step( x0.yzx, x0.xyz );
  vec3 l = 1.0 - g;
  vec3 i1 = min( g.xyz, l.zxy );
  vec3 i2 = max( g.xyz, l.zxy );
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289( i );
  vec4 p = permute( permute( permute(
            i.z + vec4( 0.0, i1.z, i2.z, 1.0 ) )
          + i.y + vec4( 0.0, i1.y, i2.y, 1.0 ) )
          + i.x + vec4( 0.0, i1.x, i2.x, 1.0 ) );
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor( p * ns.z * ns.z );
  vec4 x_ = floor( j * ns.z );
  vec4 y_ = floor( j - 7.0 * x_ );
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs( x ) - abs( y );
  vec4 b0 = vec4( x.xy, y.xy );
  vec4 b1 = vec4( x.zw, y.zw );
  vec4 s0 = floor( b0 ) * 2.0 + 1.0;
  vec4 s1 = floor( b1 ) * 2.0 + 1.0;
  vec4 sh = -step( h, vec4( 0.0 ) );
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3( a0.xy, h.x );
  vec3 p1 = vec3( a0.zw, h.y );
  vec3 p2 = vec3( a1.xy, h.z );
  vec3 p3 = vec3( a1.zw, h.w );
  vec4 norm = taylorInvSqrt( vec4( dot( p0, p0 ), dot( p1, p1 ), dot( p2, p2 ), dot( p3, p3 ) ) );
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max( 0.5 - vec4( dot( x0, x0 ), dot( x1, x1 ), dot( x2, x2 ), dot( x3, x3 ) ), 0.0 );
  m = m * m;
  return 105.0 * dot( m * m, vec4( dot( p0, x0 ), dot( p1, x1 ), dot( p2, x2 ), dot( p3, x3 ) ) );
}
`
