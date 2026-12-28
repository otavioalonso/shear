import * as THREE from 'three'

/**
 * How surfaces are lit. Every standard material in the scene is drawn with
 * this in place of three.js's own light loop, which works through every lamp
 * for every pixel, lit by it or not, and knows no indirect light.
 *
 * - The Sun, with its shadows looked up in cascades around you (shadows.ts).
 * - Lamps, only those that are on, and only in the space they are in: a lamp
 *   under the dome does not reach through its floor.
 * - Light that has bounced: off the sunlit ground outside; off the walls
 *   under the dome (an integrating sphere, dome light below); in the control
 *   room, from a small radiosity solution (roomLight.ts).
 * - Reflections of the same surroundings in smooth materials.
 * - The haze between you and the surface.
 *
 * What fraction of a pixel's light is indirect goes to the alpha channel,
 * for ambient occlusion to darken that part alone (pipeline.ts).
 */
export const CASCADES = 6
export const MAX_LAMPS = 8
/** Shadow tiles: six for the Sun, then these many for work lights. */
export const LAMP_TILES = 4

const mats = (n: number) => Array.from({ length: n }, () => new THREE.Matrix4())
const vec4s = (n: number) => Array.from({ length: n }, () => new THREE.Vector4())

/** Shared by every material; set once a frame (Lighting.tsx, shadows.ts, roomLight.ts). Directions and positions in view space. */
export const LIT = {
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color() },
  uShadowAtlas: { value: null as THREE.Texture | null },
  uShadowMat: { value: mats(CASCADES) },
  /** Size of a shadow texel on the ground, m. */
  uShadowTexel: { value: new Array<number>(CASCADES).fill(1) },
  uTileTexel: { value: 1 / 2048 },
  uAtlasScale: { value: new THREE.Vector4(1 / 3, 2 / 5, 1 / 6, 1 / 5) },

  uLampCount: { value: 0 },
  uLampPos: { value: vec4s(MAX_LAMPS) },     // view position; cosine of the cone's edge (−2: all round)
  uLampDir: { value: vec4s(MAX_LAMPS) },     // view direction; cosine where the edge starts to fade
  uLampColor: { value: vec4s(MAX_LAMPS) },   // candela in scene units; zone (0 outdoors, 2 under the dome, −1 anywhere)
  uLampTile: { value: new Array<number>(MAX_LAMPS).fill(-1) },
  uLampMat: { value: mats(LAMP_TILES) },

  /** The nearest building: view → its local frame; the control room and the dome in it (radius, bottom, top; radius, bottom, spring). */
  uRoomMat: { value: new THREE.Matrix4() },
  uControl: { value: new THREE.Vector3(0, 0, 0) },
  uDome: { value: new THREE.Vector3(0, 0, 0) },
  /** Irradiance of bounced light under the dome. */
  uDomeLight: { value: new THREE.Color() },
  /** The control room's light (roomLight.ts): bounced light, its direction, and how much of each ceiling panel is in view. */
  uRoomBounce: { value: null as THREE.Data3DTexture | null },
  uRoomFlow: { value: null as THREE.Data3DTexture | null },
  uRoomSees: { value: null as THREE.Data3DTexture | null },
  uPanels: { value: vec4s(4) },              // centre (local), and its azimuth
  uPanelHalf: { value: new THREE.Vector2(1, 1) },
  uPanelColor: { value: new THREE.Color() }, // radiance

  /** Counts frames, to move the shadow lookups about from one to the next; −1: keep them still. */
  uFrame: { value: -1 },

  uUp: { value: new THREE.Vector3(0, 1, 0) },
  /** Radiance of the ground around, and of the sky (starlight, haze), as seen by things outdoors. */
  uGroundLight: { value: new THREE.Color() },
  uSkyLight: { value: new THREE.Color() },

  /** The haze: extinction per metre at your height (R, G, B), the Sun's light × single-scattering albedo, asymmetry; 1 / scale height. */
  uHazeBeta: { value: new THREE.Vector3() },
  uHazeSun: { value: new THREE.Color() },
  uHazeG: { value: 0.5 },
  uHazeInvH: { value: 0 },
}

export const LIT_GLSL = /* glsl */ `
#define SHEAR_LIT
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform highp sampler2DShadow uShadowAtlas;
uniform mat4 uShadowMat[ ${CASCADES} ];
uniform float uShadowTexel[ ${CASCADES} ];
uniform vec4 uAtlasScale;
uniform float uTileTexel;
uniform int uLampCount;
uniform float uFrame;
uniform vec4 uLampPos[ ${MAX_LAMPS} ];
uniform vec4 uLampDir[ ${MAX_LAMPS} ];
uniform vec4 uLampColor[ ${MAX_LAMPS} ];
uniform int uLampTile[ ${MAX_LAMPS} ];
uniform mat4 uLampMat[ ${LAMP_TILES} ];
uniform vec3 uUp;
uniform vec3 uGroundLight;
uniform vec3 uSkyLight;
uniform vec3 uHazeBeta;
uniform vec3 uHazeSun;
uniform float uHazeG;
uniform float uHazeInvH;
#ifndef GROUND
uniform mat4 uRoomMat;
uniform vec3 uControl;
uniform vec3 uDome;
uniform vec3 uDomeLight;
uniform highp sampler3D uRoomBounce;
uniform highp sampler3D uRoomFlow;
uniform highp sampler3D uRoomSees;
uniform vec4 uPanels[ 4 ];
uniform vec2 uPanelHalf;
uniform vec3 uPanelColor;
#endif

/** A place within a texel or so for this pixel and frame: the temporal filter averages many, and edges come out smooth. */
vec2 shake() {
  if ( uFrame < 0.0 ) return vec2( 0.0 );
  float a = fract( 52.9829189 * fract( dot( gl_FragCoord.xy + 5.588238 * uFrame, vec2( 0.06711056, 0.00583715 ) ) ) );
  return vec2( a, fract( a * 57.31 + 0.61803399 * uFrame ) ) - 0.5;
}

/** 1 in sunlight, 0 in shadow: the finest cascade that holds the point. The Sun is a minute of arc across from here, so edges are sharp. */
float sunSeen( vec3 p, vec3 n ) {
  if ( dot( n, uSunDir ) <= 0.0 ) return 0.0;
  vec2 off = shake() * 2.0;
  for ( int i = 0; i < ${CASCADES}; i ++ ) {
    // Off the surface by a texel and a half, so it does not shadow itself.
    vec3 c = ( uShadowMat[ i ] * vec4( p + n * ( 1.5 * uShadowTexel[ i ] + 0.004 ), 1.0 ) ).xyz;
    if ( max( abs( c.x - 0.5 ), abs( c.y - 0.5 ) ) < 0.496 && c.z < 1.0 && c.z > 0.0 ) {
      vec2 tile = vec2( float( i % 3 ), float( i / 3 ) );
      return textureLod( uShadowAtlas, vec3( ( tile + clamp( c.xy + off * uTileTexel, 0.001, 0.999 ) ) * uAtlasScale.xy, c.z ), 0.0 );
    }
  }
  return 1.0;
}

float lampSeen( int tile, vec3 p, vec3 n ) {
  vec4 c = uLampMat[ tile ] * vec4( p + n * 0.05, 1.0 );
  c.xyz /= c.w;
  if ( max( abs( c.x - 0.5 ), abs( c.y - 0.5 ) ) > 0.495 || c.z > 1.0 ) return 0.0;
  // The lamp has a size: four looks a little apart soften its shadows' edges.
  vec2 base = vec2( float( tile ) * uAtlasScale.z, 2.0 * uAtlasScale.y );
  float e = 0.0022, s = 0.0;
  c.xy += shake() * 0.0035;
  for ( int k = 0; k < 4; k ++ ) {
    vec2 o = vec2( float( k & 1 ), float( k >> 1 ) ) * 2.0 - 1.0;
    s += textureLod( uShadowAtlas, vec3( base + clamp( c.xy + o * e, 0.004, 0.996 ) * uAtlasScale.zw, c.z - 0.0004 ), 0.0 );
  }
  return 0.25 * s;
}

/** Henyey–Greenstein phase function, per steradian. */
float hazePhase( float c ) {
  float g = uHazeG;
  return ( 1.0 - g * g ) / ( 12.566371 * pow( max( 1.0 + g * g - 2.0 * g * c, 1e-4 ), 1.5 ) );
}

/**
 * What the haze between here and a point (view space) does to its light:
 * L = L0 exp(−τ) + E ω P(θ) (1 − exp(−τ)), with τ the extinction along the
 * way through air that thins as exp(−h / H).
 */
vec3 throughHaze( vec3 color, vec3 p ) {
  float d = length( p );
  float dh = dot( p, uUp ) * uHazeInvH;
  float mean = abs( dh ) < 1e-3 ? 1.0 - 0.5 * dh : ( 1.0 - exp( -clamp( dh, -20.0, 40.0 ) ) ) / dh;
  vec3 t = exp( -uHazeBeta * ( d * mean ) );
  return color * t + uHazeSun * hazePhase( dot( p, uSunDir ) / max( d, 1e-3 ) ) * ( 1.0 - t );
}

#ifndef GROUND
/** Which space a point of the nearest building is in: 0 outdoors, 1 the control room, 2 under the dome. */
int zoneOf( vec3 r ) {
  float h = length( r.xz );
  if ( h < uControl.x && r.y > uControl.y && r.y < uControl.z ) return 1;
  if ( h < uDome.x && r.y > uDome.y && length( vec2( h, max( r.y - uDome.z, 0.0 ) ) ) < uDome.x ) return 2;
  return 0;
}
vec3 roomUv( vec3 r ) {
  return vec3( 0.5 + 0.5 * r.x / uControl.x, ( r.y - uControl.y ) / ( uControl.z - uControl.y ), 0.5 + 0.5 * r.z / uControl.x );
}
/** Irradiance of bounced light on a face turned to n: the first two bands of its expansion, E = c0 + c1·n (Ramamoorthi & Hanrahan 2001), worked out for panels of radiance 1. */
vec3 roomIrradiance( vec3 uv, vec3 n ) {
  return uPanelColor * texture( uRoomBounce, uv ).rgb * max( 0.0, 1.0 + dot( texture( uRoomFlow, uv ).xyz, n ) );
}
vec2 panelAxis( vec4 panel, vec2 d ) {
  float c = cos( panel.w ), s = sin( panel.w );
  return vec2( c * d.x - s * d.y, s * d.x + c * d.y );
}
/** How much of a reflection lobe of half width s about x falls on a panel of half width h. */
float lobeOn( float x, float h, float s ) {
  return clamp( ( min( h, x + s ) - max( -h, x - s ) ) / ( 2.0 * s ), 0.0, 1.0 );
}
#endif
`

/** In place of three.js's lights_fragment_begin. */
const LIGHTS = /* glsl */ `
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = normalize( vViewPosition );
vec3 geometryClearcoatNormal = vec3( 0.0 );
#ifdef USE_CLEARCOAT
  geometryClearcoatNormal = clearcoatNormal;
#endif
IncidentLight directLight;
directLight.visible = true;
float sunlit = sunSeen( geometryPosition, nonPerturbedNormal );
#ifdef GROUND
  sunlit *= groundShade;
#endif
directLight.direction = uSunDir;
directLight.color = uSunColor * sunlit;
if ( sunlit > 0.0 ) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

int zone = 0;
#ifndef GROUND
  vec3 roomPos = ( uRoomMat * vec4( geometryPosition + 0.06 * nonPerturbedNormal, 1.0 ) ).xyz;
  zone = zoneOf( roomPos );
#endif
for ( int i = 0; i < uLampCount; i ++ ) {
  float z = uLampColor[ i ].w;
  if ( z >= 0.0 && int( z ) != zone ) continue;
  vec3 to = uLampPos[ i ].xyz - geometryPosition;
  float d2 = dot( to, to );
  directLight.direction = to * inversesqrt( d2 );
  float cone = uLampPos[ i ].w < -1.0 ? 1.0 : smoothstep( uLampPos[ i ].w, uLampDir[ i ].w, - dot( directLight.direction, uLampDir[ i ].xyz ) );
  if ( cone <= 0.0 || dot( directLight.direction, geometryNormal ) <= 0.0 ) continue;
  if ( uLampTile[ i ] >= 0 ) cone *= lampSeen( uLampTile[ i ], geometryPosition, nonPerturbedNormal );
  directLight.color = uLampColor[ i ].rgb * cone / max( d2, 0.01 );
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}

// Light that has bounced.
vec3 iblIrradiance = vec3( 0.0 );
vec3 clearcoatRadiance = vec3( 0.0 );
float upness = dot( geometryNormal, uUp );
vec3 irradiance = PI * uSkyLight * ( 0.5 + 0.5 * upness );
#ifdef GROUND
  // A slope sees the ground opposite, ( 1 − cos ) / 2 of its view; the floor of a hollow its sides, about half of them sunlit.
  irradiance += PI * uGroundLight * ( 0.5 - 0.5 * upness + 0.5 * ( 1.0 - groundOpen ) );
  vec3 radiance = vec3( 0.0 );
#else
  vec3 mirrored = reflect( - geometryViewDir, geometryNormal );
  float lobe = 0.02 + roughnessFactor;
  // Outdoors: a plain of sunlit ground below, the dark sky above.
  irradiance += PI * uGroundLight * ( 0.5 - 0.5 * upness );
  vec3 radiance = mix( uGroundLight, uSkyLight, smoothstep( - lobe, lobe, dot( mirrored, uUp ) ) );
  if ( zone == 2 ) {
    irradiance = uDomeLight;
    radiance = uDomeLight * RECIPROCAL_PI;
  } else if ( zone == 1 ) {
    vec3 n = mat3( uRoomMat ) * geometryNormal, uv = roomUv( roomPos ), m = mat3( uRoomMat ) * mirrored;
    irradiance = roomIrradiance( uv, n );
    radiance = roomIrradiance( uv, m ) * RECIPROCAL_PI;
    vec4 sees = texture( uRoomSees, uv );
    for ( int i = 0; i < 4; i ++ ) {
      vec3 to = uPanels[ i ].xyz - roomPos;
      float d2 = max( dot( to, to ), 0.2 );
      float dl = inversesqrt( d2 ), down = max( to.y * dl, 0.0 ), onto = max( dot( n, to ) * dl, 0.0 );
      // A panel far off is a small source of radiance L: E = L A cos cos / d².
      reflectedLight.directDiffuse += BRDF_Lambert( material.diffuseColor ) * uPanelColor * ( 4.0 * uPanelHalf.x * uPanelHalf.y * down * onto / ( d2 + uPanelHalf.x * uPanelHalf.y ) * sees[ i ] );
      // Its reflection: where the mirrored ray meets the ceiling, blurred by the roughness.
      if ( m.y > 0.02 && to.y > 0.0 ) {
        float t = to.y / m.y;
        vec2 at = panelAxis( uPanels[ i ], m.xz * t - to.xz );
        float s = 0.01 + t * roughnessFactor * roughnessFactor / max( m.y, 0.2 );
        radiance += uPanelColor * sees[ i ] * lobeOn( at.x, uPanelHalf.x, s ) * lobeOn( at.y, uPanelHalf.y, s );
      }
    }
  }
  #ifdef MIRROR
    radiance = mirrorRadiance( geometryPosition, mirrored, radiance );
  #endif
#endif
`

/** In place of opaque_fragment: the haze, and the share of indirect light in alpha. */
const OUTPUT = /* glsl */ `
#ifdef OPAQUE
{
  float all = dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) );
  float bounced = dot( reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular, vec3( 0.2126, 0.7152, 0.0722 ) );
  // Kept under 1, which is what everything without light of its own writes, and means none.
  diffuseColor.a = clamp( bounced / max( all, 1e-6 ), 0.0, 1.0 ) * 0.97;
}
#endif
outgoingLight = throughHaze( outgoingLight, - vViewPosition );
gl_FragColor = vec4( outgoingLight, diffuseColor.a );
`

/** Replaces the lighting of a standard material. Materials that add more of their own call this first. */
export function patchLit(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, LIT)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${LIT_GLSL}`)
    .replace('#include <lights_fragment_begin>', LIGHTS)
    .replace('#include <lights_fragment_maps>', '')
    .replace('#include <opaque_fragment>', OUTPUT)
}

/** Light every standard material this way from now on (materials that set their own onBeforeCompile call patchLit). */
export function installLighting(): void {
  THREE.MeshStandardMaterial.prototype.onBeforeCompile = patchLit
}
