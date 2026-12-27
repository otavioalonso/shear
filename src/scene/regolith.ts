import * as THREE from 'three'
import { chartAt, type Chart } from '../sim/relief'
import { LAYERS, SLOPE_RANGE, RELIEF } from './groundTextures'
import { game } from './game'
import { patchLit } from './render/lit'
import { quality, settings } from './settings'
import { style } from './style'

/**
 * The material of the ground: airless regolith, bedrock ice and frost.
 *
 * Light. Powder does not reflect as Lambert's law says. Its shape follows
 * the lunar-Lambert law (McEwen 1991), a mixture of Lommel–Seeliger single
 * scattering, 2μ₀/(μ₀ + μ), which has no limb darkening (why the full Moon
 * looks like a flat disk), and Lambert, μ₀, weighted by L(α), which falls
 * with phase angle α:
 *   r = A f(α) [ 2 L(α) μ₀/(μ₀ + μ) + (1 − L(α)) μ₀ ]
 *   L(α) = 1 − 0.019 α + 2.42e-4 α² − 1.46e-6 α³   (α in degrees)
 * μ₀ and μ are the cosines of the incidence and emission angles, A the
 * normal albedo. f(α) is the opposition surge: with the Sun behind you every
 * grain hides its own shadow, so the ground brightens round the shadow of
 * your head (Hapke 1986, shadow hiding):
 *   f = (1 + B₀ / (1 + tan(α/2) / h)) / (1 + B₀),  B₀ = 1, h = 0.06,
 * as for the Moon, weaker where the ground is bright, since light scattered
 * many times fills the shadows (B₀ scaled by 1 − A).
 *
 * Surface. The mesh carries the relief down to decimetres near you; the four
 * textures of groundTextures.ts carry on from there to millimetres, laid
 * flat over the ground at their true size, soil on the loose ground, broken
 * ice where the slope is too steep to hold any, pitted ice where volatiles
 * lie, frost in the hollows of slopes turned from the Sun. The larger ones
 * are laid twice, turned and at sizes that share no period. None repeats:
 * the ground is covered with overlapping patches a tile across, one round
 * each corner of a lattice of triangles, and every patch takes its piece
 * from a place in the texture of its own (Heitz & Neyret 2018; the blend by
 * sharpened weights, Mikkelsen 2022). They are moved, not turned, so slopes
 * need no turning back and joints in the rock keep their direction. Hollows are in shadow when the light comes low
 * (micro-shadowing, Chan 2018).
 */

/** How the textures are laid: each look at one is a layer, a tile size (m) and a turn (rad). */
const LOOKS = [
  { layer: 0, tile: LAYERS[0], turn: 0 },
  { layer: 1, tile: LAYERS[1], turn: 0.7 },
  { layer: 1, tile: LAYERS[1] * 8.7, turn: 2.1 },  // the same shapes, nine times larger: swales and patches of 2 to 200 m
  { layer: 2, tile: LAYERS[2], turn: 0.3 },
  { layer: 2, tile: LAYERS[2] * 6.3, turn: 1.7 },
  { layer: 3, tile: LAYERS[3], turn: 0.4 },
]
export const groundUniforms = {
  uGroundMap: { value: null as THREE.DataArrayTexture | null },
  uGroundRelief: { value: null as THREE.DataArrayTexture | null },
  /** Steps of the march into the relief near you (0: the ground is drawn flat, only its slopes shaded). */
  uReliefSteps: { value: 0 },
  /** View-space gradient of each look's two coordinates, per metre along the ground; w: the coordinate where the eye is, in tiles. */
  uLookX: { value: LOOKS.map(() => new THREE.Vector4()) },
  uLookY: { value: LOOKS.map(() => new THREE.Vector4()) },
  uSaturation: { value: 1 },
  /** Colour of the ground about you, for the dust on rocks. */
  uGroundAlbedo: { value: game.groundColor },
}

function flatTexture(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array(Array.from({ length: 4 }, () => [128, 128, 255, 128]).flat()), 1, 1, 4)
  t.needsUpdate = true
  return t
}
function layered(data: Uint8Array<ArrayBuffer>, n: number, anisotropy: number, format: THREE.PixelFormat = THREE.RGBAFormat): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, n, n, 4)
  t.format = format
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true
  t.anisotropy = anisotropy
  t.needsUpdate = true
  return t
}

/** Make the ground's textures in workers and use them once they are there (a second or so after the start). */
export function loadGroundTextures(gl: THREE.WebGLRenderer): void {
  if (groundUniforms.uGroundMap.value) return
  groundUniforms.uGroundMap.value = flatTexture()
  groundUniforms.uGroundRelief.value = flatTexture()
  if (typeof Worker === 'undefined') return
  const n = settings.quality === 'low' ? 512 : 1024
  const all = new Uint8Array(n * n * 16), heights = new Uint8Array(n * n * 4)
  let left = 4
  // Two at a time: the terrain's workers are busy at the same moment.
  const start = (layers: number[]) => {
    const w = new Worker(new URL('./groundTextures.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = e => {
      const { layer, surface, relief } = e.data as { layer: number, surface: Uint8Array, relief: Uint8Array }
      all.set(surface, layer * n * n * 4)
      heights.set(relief, layer * n * n)
      if (layers.length) w.postMessage({ size: n, layer: layers.shift() })
      else w.terminate()
      if (--left) return
      groundUniforms.uGroundMap.value?.dispose()
      groundUniforms.uGroundRelief.value?.dispose()
      groundUniforms.uGroundMap.value = layered(all, n, Math.min(8, gl.capabilities.getMaxAnisotropy()))
      groundUniforms.uGroundRelief.value = layered(heights, n, 1, THREE.RedFormat)
    }
    w.postMessage({ size: n, layer: layers.shift() })
  }
  start([0, 2])
  start([1, 3])
}

const chart: Chart = { face: 0, u: 0, v: 0, E: 1, F: 0, G: 1 }
const _u = new THREE.Vector3(), _v = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3()
const _q = { x: 0, y: 0, z: 0 }, _turn = new THREE.Matrix3()

/**
 * Lay the textures for this frame. Their coordinates are metres along the
 * two axes of the chart the craters are scattered in (sim/relief.ts), so
 * they are fixed to the ground. Near the eye the chart is a linear map of
 * position: its value at the eye, in double precision, and its gradient
 * there are all the shader needs, and no number in it is large. The error is
 * d²/R: a centimetre at 100 m.
 */
export function layGround(eye: THREE.Vector3, radius: number, fixedToView: THREE.Matrix4): void {
  const r = eye.length()
  _turn.setFromMatrix4(fixedToView)
  _q.x = eye.x / r; _q.y = eye.y / r; _q.z = eye.z / r
  const { face, u, v } = chartAt(_q.x, _q.y, _q.z, chart)
  // Gradients of u = atan(a), v = atan(b), with a and b ratios of coordinates (chartAt), per metre.
  const [i, j, k] = face < 2 ? [1, 2, 0] : face < 4 ? [2, 0, 1] : [0, 1, 2]
  const q = [_q.x, _q.y, _q.z], m = Math.abs(q[k]), s = Math.sign(q[k])
  const grad = (out: THREE.Vector3, along: number) => {
    const t = q[along] / m, d = 1 / (1 + t * t) / m
    out.set(0, 0, 0).setComponent(along, d).setComponent(k, -t * s * d)
    return out.applyMatrix3(_turn)
  }
  grad(_u, i); grad(_v, j)
  const U = u * radius, V = v * radius
  LOOKS.forEach((l, n) => {
    const c = Math.cos(l.turn), w = Math.sin(l.turn)
    _x.copy(_u).multiplyScalar(c).addScaledVector(_v, w)
    _y.copy(_u).multiplyScalar(-w).addScaledVector(_v, c)
    const fx = (c * U + w * V) / l.tile, fy = (-w * U + c * V) / l.tile
    // Whole periods of the lattice of patches (PERIOD corners) are left out: twice as many along y, which leans half a step a row.
    groundUniforms.uLookX.value[n].set(_x.x, _x.y, _x.z, fx - PERIOD * Math.floor(fx / PERIOD))
    groundUniforms.uLookY.value[n].set(_y.x, _y.y, _y.z, fy - 2 * PERIOD * Math.floor(fy / (2 * PERIOD)))
  })
  groundUniforms.uSaturation.value = style().saturation
  groundUniforms.uReliefSteps.value = quality().reliefSteps
}

/** Corners after which the patches' places come round again: 160 m for the finest texture, over a kilometre for the others. */
const PERIOD = 64

export const GROUND_GLSL = /* glsl */ `
#define LOOKS ${LOOKS.length}
uniform highp sampler2DArray uGroundMap;
uniform highp sampler2DArray uGroundRelief;
uniform int uReliefSteps;
uniform vec4 uLookX[ LOOKS ];
uniform vec4 uLookY[ LOOKS ];
uniform float uSaturation;
uniform vec3 uGroundAlbedo;
float groundOpen;    // how much of the sky the fine relief leaves open here
float groundShade;   // how much of the sunlight its hollows let in
/** Where in the texture the patch round a corner is taken from (Jenkins's one-at-a-time hash of its number). */
vec2 patchPlace( ivec2 c ) {
  c &= ${PERIOD - 1};
  uint h = uint( c.x + c.y * ${PERIOD} );
  h += h << 10u; h ^= h >> 6u; h += h << 3u; h ^= h >> 11u; h += h << 15u;
  h *= 0x9E3779B1u; h ^= h >> 15u;
  return vec2( float( h & 0xffffu ), float( h >> 16u ) ) / 65536.0;
}
/** 0 to 1, evenly spread over neighbouring pixels and over frames (interleaved gradient noise: Jimenez 2014), another for each look. */
float patchDither( float k ) {
  return fract( 52.9829189 * fract( dot( floor( 0.5 * gl_FragCoord.xy ) + 5.588238 * max( uFrame, 0.0 ) + 17.3 * k, vec2( 0.06711056, 0.00583715 ) ) ) );
}
/** Where a point lies on a look's texture, in tiles. */
vec2 spotOf( int k, float tile, vec3 p ) {
  return vec2( uLookX[ k ].w + dot( uLookX[ k ].xyz, p ) / tile, uLookY[ k ].w + dot( uLookY[ k ].xyz, p ) / tile );
}
/** Where the patch to use there is taken from. */
vec2 patchOf( int k, vec2 at ) {
  // Pixels are shaded in blocks of 2 × 2, and the size of a pixel on the texture is worked out from their differences. So all
  // four must take the same patch: the choice is made for the middle of the block.
  vec2 q = 0.5 - mod( floor( gl_FragCoord.xy ), 2.0 ), mid = at + dFdx( at ) * q.x + dFdy( at ) * q.y;
  // The triangle: corners at whole numbers of s.
  vec2 s = vec2( mid.x - 0.5 * mid.y, mid.y ), f = fract( s );
  ivec2 c0 = ivec2( floor( s ) ), c1 = c0 + ivec2( 1, 0 ), c2 = c0 + ivec2( 0, 1 );
  vec3 w = vec3( 1.0 - f.x - f.y, f.x, f.y );
  if ( w.x < 0.0 ) { c0 += ivec2( 1, 1 ); w = vec3( -w.x, 1.0 - f.y, 1.0 - f.x ); }
  // Sharp weights: over most of the ground one patch is all there is to see. Where two or three meet, each block takes one of
  // them by chance, as often as its weight says, and the frames after it average that out (render/pipeline.ts).
  w = w * w * w; w = w * w; w = w * w; w /= w.x + w.y + w.z;
  float pick = patchDither( float( k ) );
  ivec2 c = pick < w.x ? c0 : pick < w.x + w.y ? c1 : c2;
  return patchPlace( c );
}
vec4 lookAt( int k, float tile, float layer, vec3 p ) {
  vec2 at = spotOf( k, tile, p );
  return texture( uGroundMap, vec3( at + patchOf( k, at ), layer ) );
}
/** Height of the relief, m: the soil's grain on the larger texture of the place. */
float reliefAt( vec2 fine, vec3 broad, float range, vec2 lod ) {
  return ( textureLod( uGroundRelief, vec3( fine, 0.0 ), lod.x ).r * 2.0 - 1.0 ) * ${RELIEF[0].toFixed(3)} + ( textureLod( uGroundRelief, broad, lod.y ).r * 2.0 - 1.0 ) * range;
}
vec3 slopeOf( int k, vec4 t ) {
  vec2 s = ( t.xy * 2.0 - 1.0 ) * ${SLOPE_RANGE.toFixed(2)};
  return s.x * uLookX[ k ].xyz + s.y * uLookY[ k ].xyz;
}
vec3 saturateBy( vec3 c, float k ) { float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); return max( l + ( c - l ) * k, vec3( 0.0 ) ); }

/** Reflection of powder: see regolith.ts. */
void RE_Direct_Ground( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float mu0 = saturate( dot( geometryNormal, directLight.direction ) );
  float mu = saturate( dot( geometryNormal, geometryViewDir ) );
  float c = clamp( dot( directLight.direction, geometryViewDir ), -1.0, 1.0 );
  float a = degrees( acos( c ) );
  float L = clamp( 1.0 - 0.019 * a + 2.42e-4 * a * a - 1.46e-6 * a * a * a, 0.0, 1.0 );
  float half_ = sqrt( max( 1.0 - c, 0.0 ) / max( 1.0 + c, 1e-4 ) );  // tan( α / 2 )
  float B0 = 1.0 - min( material.diffuseColor.g, 0.9 );
  float surge = ( 1.0 + B0 / ( 1.0 + half_ / 0.06 ) ) / ( 1.0 + B0 );
  float shape = mu0 * ( 2.0 * L / max( mu0 + mu, 1e-3 ) + 1.0 - L );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( material.diffuseColor ) * ( shape * surge );
}
`

/** Colour, slope and hollows at a point: replaces normal_fragment_maps. Needs vRock and vFrost. */
const SURFACE = /* glsl */ `
{
  vec3 p = - vViewPosition;
  float dist = length( p );
  // Past some 80 m the soil's grain is far below a pixel seen this flat: its mean (the last mipmap) will do.
  float grain = 1.0 - smoothstep( 50.0, 80.0, dist );
  vec2 soilPatch = patchOf( 0, spotOf( 0, ${LAYERS[0].toFixed(2)}, p ) );
  vec2 groundPatch = patchOf( 1, spotOf( 1, ${LAYERS[1].toFixed(2)}, p ) ), rockPatch = vec2( 0.0 ), icePatch = vec2( 0.0 );
  if ( vRock > 0.02 ) rockPatch = patchOf( 3, spotOf( 3, ${LAYERS[2].toFixed(2)}, p ) );
  if ( diffuseColor.g > 0.4 ) icePatch = patchOf( 5, spotOf( 5, ${LAYERS[3].toFixed(2)}, p ) );

  // Near you the ground has depth. The line of sight is followed down through the relief, from its highest to its lowest, to where
  // it meets it, and what is seen there is drawn (relief mapping: Policarpo et al. 2005); then a line from there to the Sun, to see
  // whether a stone stands in it. Starts are scattered by up to a step and averaged over frames.
  vec3 at = p;
  float sunSeen = 1.0, across = min( length( dFdx( p ) ), length( dFdy( p ) ) );
  float mu = dot( normal, p ) / - dist, depth = ( 1.0 - smoothstep( 14.0, 24.0, dist ) ) * smoothstep( 0.05, 0.15, mu );
  if ( uReliefSteps > 0 && depth > 0.0 ) {
    int k = 1; vec3 broad = vec3( groundPatch, 1.0 ); float tile = ${LAYERS[1].toFixed(2)}, range = ${RELIEF[1].toFixed(2)};
    if ( vRock > 0.5 ) { k = 3; broad = vec3( rockPatch, 2.0 ); tile = ${LAYERS[2].toFixed(2)}; range = ${RELIEF[2].toFixed(2)}; }
    else if ( diffuseColor.g > 0.6 ) { k = 5; broad = vec3( icePatch, 3.0 ); tile = ${LAYERS[3].toFixed(2)}; range = ${RELIEF[3].toFixed(2)}; }
    vec2 fine0 = spotOf( 0, ${LAYERS[0].toFixed(2)}, p ) + soilPatch;
    vec3 broad0 = vec3( spotOf( k, tile, p ), 0.0 ) + broad;
    // Texels a pixel covers, across the line of sight (nearly the same for all heights).
    float pixel = across * float( textureSize( uGroundRelief, 0 ).x );
    vec2 lod = max( log2( vec2( pixel / ${LAYERS[0].toFixed(2)}, pixel / tile ) ), 0.0 );
    // How far the look-ups move for each metre of height along the line.
    vec3 v = - p / ( dist * mu );
    vec2 fineV = vec2( dot( uLookX[ 0 ].xyz, v ), dot( uLookY[ 0 ].xyz, v ) ) / ${LAYERS[0].toFixed(2)};
    vec3 broadV = vec3( dot( uLookX[ k ].xyz, v ), dot( uLookY[ k ].xyz, v ), 0.0 ) / tile;
    float top = ( range + ${RELIEF[0].toFixed(3)} ) * depth, stride = 2.0 * top / float( uReliefSteps ), noise = patchDither( 9.0 );
    float z = top - stride * noise, z1 = top, h = 0.0, h1 = 0.0;
    for ( int i = 0; i < uReliefSteps + 1; i ++ ) {
      h = depth * reliefAt( fine0 + fineV * z, broad0 + broadV * z, range, lod );
      if ( h >= z ) break;
      z1 = z; h1 = h; z -= stride;
    }
    // Between the last step above the surface and the first below it.
    float over = z1 - h1, under = h - z;
    z = mix( z1, z, clamp( over / max( over + under, 1e-5 ), 0.0, 1.0 ) );
    at = p + v * z;
    float rise = dot( normal, uSunDir );
    if ( rise > 0.03 ) {
      vec3 s = uSunDir / rise;
      vec2 fineS = vec2( dot( uLookX[ 0 ].xyz, s ), dot( uLookY[ 0 ].xyz, s ) ) / ${LAYERS[0].toFixed(2)};
      vec3 broadS = vec3( dot( uLookX[ k ].xyz, s ), dot( uLookY[ k ].xyz, s ), 0.0 ) / tile;
      fine0 += fineV * z; broad0 += broadV * z;
      float worst = 0.0;
      for ( int i = 0; i < uReliefSteps / 2; i ++ ) {
        float up = ( float( i ) + 0.3 + noise ) / float( uReliefSteps / 2 );
        up = up * up * ( top - z );
        worst = max( worst, depth * reliefAt( fine0 + fineS * up, broad0 + broadS * up, range, lod ) - z - up );
        if ( worst > 0.008 ) break;
      }
      sunSeen = 1.0 - smoothstep( 0.0015, 0.008, worst );
    }
  }
  vec4 soil = textureLod( uGroundMap, vec3( 0.5, 0.5, 0.0 ), 12.0 );
  if ( grain > 0.0 ) soil = mix( soil, texture( uGroundMap, vec3( spotOf( 0, ${LAYERS[0].toFixed(2)}, at ) + soilPatch, 0.0 ) ), grain );
  vec4 ground = texture( uGroundMap, vec3( spotOf( 1, ${LAYERS[1].toFixed(2)}, at ) + groundPatch, 1.0 ) ), wide = lookAt( 2, ${(LAYERS[1] * 8.7).toFixed(3)}, 1.0, p );
  // The mesh near you has the swales already; the texture takes over as its vertices grow apart.
  vec3 slope = slopeOf( 0, soil ) + slopeOf( 1, ground ) + slopeOf( 2, wide ) * smoothstep( 150.0, 900.0, dist );
  float open = soil.z * ground.z;
  float tone = soil.w * 2.0 * ground.w * 2.0;
  float patches = wide.w * 2.0 - 1.0;

  // Bedrock, where the slope is too steep for soil: its edge follows the fine relief, soil lying in the hollows.
  float rock = smoothstep( 0.35, 0.65, vRock + ( ground.w - 0.5 ) * 0.8 + ( soil.z - 0.85 ) * 0.4 );
  if ( vRock > 0.02 ) {
    vec4 near = texture( uGroundMap, vec3( spotOf( 3, ${LAYERS[2].toFixed(2)}, at ) + rockPatch, 2.0 ) ), far = lookAt( 4, ${(LAYERS[2] * 6.3).toFixed(2)}, 2.0, p );
    slope = mix( slope, slopeOf( 3, near ) * 0.65 + slopeOf( 4, far ) * 0.45 + slopeOf( 0, soil ) * 0.4, rock );
    open = mix( open, near.z * mix( 1.0, far.z, 0.6 ), rock );
    tone = mix( tone, near.w * 2.0 * far.w * 2.0, rock );
  }
  // Volatile ices, where the ground is bright, are smoother and pitted.
  float icy = smoothstep( 0.45, 0.7, diffuseColor.g ) * ( 1.0 - rock );
  if ( icy > 0.01 ) {
    vec4 ice = texture( uGroundMap, vec3( spotOf( 5, ${LAYERS[3].toFixed(2)}, at ) + icePatch, 3.0 ) );
    slope = mix( slope, slopeOf( 5, ice ) + 0.35 * slope, icy );
    open = mix( open, ice.z, icy );
    tone = mix( tone, ice.w * 2.0, icy );
  }
  // Frost, in patches a few metres to a few hundred across, thickest in hollows and on slopes turned from the Sun.
  float frost = smoothstep( 0.05, 0.3, vFrost ) * smoothstep( 0.45, 0.75, vFrost + 1.6 * patches + 0.8 * ( ground.w - 0.5 ) + 0.5 * ( 1.0 - open ) ) * ( 1.0 - 0.5 * rock );
  diffuseColor.rgb = saturateBy( diffuseColor.rgb, uSaturation );
  diffuseColor.rgb *= tone * ( 1.0 + 0.9 * patches );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.72, 0.7, 0.71 ), 0.75 * frost * ( 1.0 - icy ) );
  diffuseColor.rgb = min( diffuseColor.rgb, vec3( 0.95 ) );
  slope *= 1.0 - 0.35 * frost;

  // Tilt the normal by the slope along the surface.
  vec3 along = slope - normal * dot( slope, normal );
  normal = normalize( normal - along );
  groundOpen = open;
  // Micro-shadowing: light below the horizon of a hollow does not reach its floor.
  groundShade = clamp( dot( nonPerturbedNormal, uSunDir ) * 1.6 + 2.0 * open * open - 1.0, 0.0, 1.0 ) * sunSeen;
}
`

/** Turns the lighting of a standard material into the ground's: for the terrain, and (with their own surface) rocks. */
export function patchGround(shader: THREE.WebGLProgramParametersWithUniforms, surface = SURFACE): void {
  patchLit(shader)
  Object.assign(shader.uniforms, groundUniforms)
  shader.fragmentShader = `#define GROUND\n${shader.fragmentShader}`
    .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${GROUND_GLSL}
      #undef RE_Direct
      #define RE_Direct RE_Direct_Ground
      #undef RE_IndirectSpecular`)
    .replace('#include <normal_fragment_maps>', surface)
    .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= groundOpen;')
}

export function createRegolithMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  material.onBeforeCompile = shader => {
    patchGround(shader)
    // The packed vertex: normal and bedrock, √albedo and frost (PlanetQuadtree.ts).
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aNormal;\nattribute vec4 aColor;\nvarying vec3 vGround;\nvarying float vRock;\nvarying float vFrost;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = aNormal.xyz;\nvGround = aColor.rgb * aColor.rgb;\nvRock = aNormal.w;\nvFrost = aColor.a;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGround;\nvarying float vRock;\nvarying float vFrost;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vGround;')
  }
  material.customProgramCacheKey = () => 'regolith-v6'
  return material
}

/** Loose rocks: the same powder-coated ice as the bedrock, its texture laid on each by its own shape. Colour from the instance. */
export function createRockMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  material.onBeforeCompile = shader => {
    patchGround(shader, /* glsl */ `
      {
        vec3 q = abs( vPartNormal );
        vec2 at = q.x > q.y && q.x > q.z ? vPart.zy : q.y > q.z ? vPart.xz : vPart.xy;
        // Two sizes of the bedrock's texture, centimetres and decimetres.
        vec4 t = texture( uGroundMap, vec3( at / 1.7, 2.0 ) ), u = texture( uGroundMap, vec3( at / 0.9, 0.0 ) );
        diffuseColor.rgb = saturateBy( diffuseColor.rgb, uSaturation ) * ( t.w * 2.0 ) * ( u.w * 2.0 );
        // Dust lies on what faces up: the ground's own colour, which is redder than the ice.
        float dust = smoothstep( 0.35, 0.95, dot( nonPerturbedNormal, uUp ) + 0.5 * ( t.w - 0.5 ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, uGroundAlbedo, 0.8 * dust );
        vec2 s = ( ( t.xy * 2.0 - 1.0 ) * 0.5 + ( u.xy * 2.0 - 1.0 ) * 0.7 ) * ${SLOPE_RANGE.toFixed(2)};
        vec3 dx = - dFdx( vViewPosition ), dy = - dFdy( vViewPosition );
        vec2 ux = dFdx( at ), uy = dFdy( at );
        float det = ux.x * uy.y - ux.y * uy.x;
        if ( abs( det ) > 1e-14 ) normal = normalize( normal - ( s.x * ( uy.y * dx - ux.y * dy ) + s.y * ( ux.x * dy - uy.x * dx ) ) / det );
        // Its foot stands in the ground's own shade.
        groundOpen = t.z * mix( 0.45, 1.0, smoothstep( -0.2, 0.7, dot( nonPerturbedNormal, uUp ) ) );
        groundShade = clamp( dot( nonPerturbedNormal, uSunDir ) * 1.6 + 2.0 * t.z * t.z - 1.0, 0.0, 1.0 );
      }`)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPart;\nvarying vec3 vPartNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = ( instanceMatrix * vec4( position, 1.0 ) ).xyz; vPartNormal = mat3( instanceMatrix ) * normal;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPart;\nvarying vec3 vPartNormal;')
  }
  material.customProgramCacheKey = () => 'rock-v1'
  return material
}
