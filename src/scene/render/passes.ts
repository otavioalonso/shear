import * as THREE from 'three'

/** The full-screen passes of the image pipeline (pipeline.ts). Raw GLSL: three.js adds nothing to them. */

const VERTEX = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`
const HEAD = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
`

export function pass(fragment: string, uniforms: Record<string, THREE.IUniform>, more: THREE.ShaderMaterialParameters = {}): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: HEAD + fragment, uniforms, depthTest: false, depthWrite: false, ...more,
  })
}

const TRIANGLE = new THREE.BufferGeometry()
TRIANGLE.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
TRIANGLE.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity)

/** Draws a pass over the whole of a target (null: the canvas). */
export function createQuad() {
  const scene = new THREE.Scene(), camera = new THREE.Camera(), mesh = new THREE.Mesh(TRIANGLE)
  mesh.frustumCulled = false
  scene.matrixAutoUpdate = false
  scene.add(mesh)
  return (gl: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null) => {
    mesh.material = material
    gl.setRenderTarget(target)
    gl.render(scene, camera)
  }
}

/** View-space position from the depth buffer, for a frame that fills only `uSize` pixels of its textures. */
const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec4 uProj;   // projection: x scale, y scale, z row
uniform vec2 uSize;   // the part of the textures this frame fills, pixels
float viewZ( float d ) { return min( uProj.w / min( 2.0 * d - 1.0 + uProj.z, -1e-8 ), 6e4 ); }  // positive, m in front; no more than a half float holds
vec3 viewPos( vec2 uv, float z ) { return vec3( ( uv * 2.0 - 1.0 ) / uProj.xy * z, -z ); }
`

/**
 * Ambient occlusion: how much of the sky of each point is hidden by what is
 * near it, from the depth buffer (ground-truth ambient occlusion, Jimenez et
 * al. 2016): along a few directions on the screen, the horizon each way, and
 * the cosine-weighted share of the arc between them. Half resolution, the
 * directions turning from pixel to pixel and frame to frame; the temporal
 * filter averages them.
 */
export const aoPass = () => pass(/* glsl */ `
${DEPTH}
uniform float uFrame;
uniform float uRadius;
out vec4 color;
const float PI = 3.14159265;
float fastAcos( float x ) { float a = abs( x ); float r = ( -0.156583 * a + PI / 2.0 ) * sqrt( 1.0 - a ); return x >= 0.0 ? r : PI - r; }
vec3 at( ivec2 p ) {
  p = clamp( p, ivec2( 0 ), ivec2( uSize ) - 1 );
  return viewPos( ( vec2( p ) + 0.5 ) / uSize, viewZ( texelFetch( tDepth, p, 0 ).r ) );
}
/** Past the edge of the picture nothing is known, and nothing is taken to be in the way. */
bool inside( ivec2 p ) { return p.x >= 0 && p.y >= 0 && p.x < int( uSize.x ) && p.y < int( uSize.y ); }
void main() {
  ivec2 p = ivec2( gl_FragCoord.xy ) * 2;
  float d = texelFetch( tDepth, min( p, ivec2( uSize ) - 1 ), 0 ).r;
  vec3 c = at( p );
  float z = -c.z;
  if ( d >= 1.0 || z > 400.0 ) { color = vec4( 1.0, z, 0.0, 1.0 ); return; }
  // The normal from the neighbour on the nearer side, so it does not reach over edges.
  vec3 l = c - at( p - ivec2( 1, 0 ) ), r = at( p + ivec2( 1, 0 ) ) - c, b = c - at( p - ivec2( 0, 1 ) ), t = at( p + ivec2( 0, 1 ) ) - c;
  vec3 n = normalize( cross( abs( l.z ) < abs( r.z ) ? l : r, abs( b.z ) < abs( t.z ) ? b : t ) );
  vec3 v = normalize( -c );
  float noise = fract( 52.9829189 * fract( dot( vec2( p / 2 ) + 5.588238 * mod( uFrame, 64.0 ), vec2( 0.06711056, 0.00583715 ) ) ) );
  float jitter = fract( noise * 7.31 + 0.61803399 * mod( uFrame, 64.0 ) );
  float radius = uRadius * ( 1.0 + z * 0.02 );
  float px = min( radius * uProj.y * 0.5 * uSize.y / z, 0.22 * uSize.y );
  float sum = 0.0;
  const int SLICES = 2, STEPS = 5;
  for ( int s = 0; s < SLICES; s ++ ) {
    float phi = ( float( s ) + noise ) * PI / float( SLICES );
    vec2 w = vec2( cos( phi ), sin( phi ) );
    vec3 dir = vec3( w, 0.0 );
    vec3 ortho = dir - dot( dir, v ) * v, axis = cross( ortho, v );
    vec3 pn = n - axis * dot( n, axis ) / max( dot( axis, axis ), 1e-6 );
    float len = length( pn );
    float gamma = sign( dot( ortho, pn ) ) * fastAcos( clamp( dot( pn, v ) / max( len, 1e-5 ), -1.0, 1.0 ) );
    float h0 = -1.0, h1 = -1.0;
    for ( int i = 0; i < STEPS; i ++ ) {
      float k = ( float( i ) + jitter ) / float( STEPS );
      vec2 o = w * ( 1.5 + k * k * px );
      ivec2 pa = p + ivec2( o ), pe = p - ivec2( o );
      vec3 a = at( pa ) - c, e = at( pe ) - c;
      float la = length( a ), le = length( e );
      // What is farther than the radius fades out, so thin things near the eye do not darken what is far behind them.
      if ( inside( pa ) ) h1 = max( h1, mix( -1.0, dot( a, v ) / max( la, 1e-4 ), clamp( 2.0 - 2.0 * la / radius, 0.0, 1.0 ) ) );
      if ( inside( pe ) ) h0 = max( h0, mix( -1.0, dot( e, v ) / max( le, 1e-4 ), clamp( 2.0 - 2.0 * le / radius, 0.0, 1.0 ) ) );
    }
    float a0 = -fastAcos( clamp( h0, -1.0, 1.0 ) ), a1 = fastAcos( clamp( h1, -1.0, 1.0 ) );
    a0 = gamma + max( a0 - gamma, -PI / 2.0 );
    a1 = gamma + min( a1 - gamma, PI / 2.0 );
    float cg = cos( gamma ), sg = sin( gamma );
    sum += len * 0.25 * ( ( cg + 2.0 * a0 * sg - cos( 2.0 * a0 - gamma ) ) + ( cg + 2.0 * a1 * sg - cos( 2.0 * a1 - gamma ) ) );
  }
  color = vec4( clamp( sum / float( SLICES ), 0.0, 1.0 ), z, 0.0, 1.0 );
}`, { tDepth: { value: null }, uProj: { value: new THREE.Vector4() }, uSize: { value: new THREE.Vector2() }, uFrame: { value: 0 }, uRadius: { value: 1.2 } })

/** Smooths the occlusion over 4 × 4 pixels, not across edges in depth. */
export const aoBlurPass = () => pass(/* glsl */ `
uniform highp sampler2D tAo;
uniform vec2 uSize;
out vec4 color;
void main() {
  ivec2 p = ivec2( gl_FragCoord.xy ), hi = ivec2( ceil( uSize * 0.5 ) ) - 1;
  vec2 c = texelFetch( tAo, p, 0 ).rg;
  float sum = 0.0, w = 0.0;
  for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) {
    vec2 s = texelFetch( tAo, clamp( p + ivec2( x, y ), ivec2( 0 ), hi ), 0 ).rg;
    float k = max( 0.0, 1.0 - abs( s.g - c.g ) / ( 0.04 * c.g + 0.02 ) ) + 1e-4;
    sum += k * s.r; w += k;
  }
  color = vec4( sum / w, c.g, 0.0, 1.0 );
}`, { tAo: { value: null }, uSize: { value: new THREE.Vector2() } })

/**
 * Temporal anti-aliasing and upscaling. Each frame is drawn through a
 * camera shifted by a fraction of a pixel; here it is added to the history
 * of frames before it, moved to where things are now. Over eight frames or
 * so every pixel has been looked at in many places: edges and fine texture
 * come out smooth, and at more than the resolution any one frame was drawn
 * at. History that no longer fits what is around it now is pulled back into
 * the range of its neighbours (Karis 2014; variance clipping, Salvi 2016).
 */
export const resolvePass = () => pass(/* glsl */ `
${DEPTH}
uniform sampler2D tColor;
uniform sampler2D tAo;
uniform sampler2D tHistory;
uniform vec2 uJitter;    // of this frame, pixels of it
uniform vec2 uOut;       // output size
uniform mat4 uPrevious;     // view now → clip then, for the ground and what stands on it
uniform mat4 uPreviousSky;  // the same for the sky, which does not turn with them
uniform float uExposure;
uniform float uBlend;    // weight of the new frame (1: no history)
uniform float uAverage;  // over 0: a still, averaging that many frames without clipping
uniform float uAoOn;
out vec4 color;
vec3 squash( vec3 c ) { c *= uExposure; return c / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); }
vec3 stretch( vec3 c ) { return c / max( 1.0 - max( c.r, max( c.g, c.b ) ), 1e-4 ) / uExposure; }
vec3 toYcc( vec3 c ) { return vec3( dot( c, vec3( 0.25, 0.5, 0.25 ) ), 0.5 * ( c.r - c.b ), dot( c, vec3( -0.25, 0.5, -0.25 ) ) ); }
vec3 toRgb( vec3 c ) { float t = c.x - c.z; return vec3( t + c.y, c.x + c.z, t - c.y ); }
/** The history through a Catmull–Rom filter in five taps (Jimenez 2016), which does not blur it frame after frame. */
vec3 history( vec2 uv ) {
  vec2 s = uv * uOut, c = floor( s - 0.5 ) + 0.5, f = s - c;
  vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) ), w1 = 1.0 + f * f * ( -2.5 + 1.5 * f );
  vec2 w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) ), w3 = f * f * ( -0.5 + 0.5 * f );
  vec2 w12 = w1 + w2, p0 = ( c - 1.0 ) / uOut, p3 = ( c + 2.0 ) / uOut, p12 = ( c + w2 / w12 ) / uOut;
  vec4 r = vec4( textureLod( tHistory, vec2( p12.x, p0.y ), 0.0 ).rgb, 1.0 ) * ( w12.x * w0.y );
  r += vec4( textureLod( tHistory, vec2( p0.x, p12.y ), 0.0 ).rgb, 1.0 ) * ( w0.x * w12.y );
  r += vec4( textureLod( tHistory, p12, 0.0 ).rgb, 1.0 ) * ( w12.x * w12.y );
  r += vec4( textureLod( tHistory, vec2( p3.x, p12.y ), 0.0 ).rgb, 1.0 ) * ( w3.x * w12.y );
  r += vec4( textureLod( tHistory, vec2( p12.x, p3.y ), 0.0 ).rgb, 1.0 ) * ( w12.x * w3.y );
  return max( r.rgb / r.a, vec3( 0.0 ) );
}
void main() {
  vec2 s = vUv * uSize + uJitter;             // where this output pixel falls on the frame
  ivec2 c = ivec2( floor( s ) ), hi = ivec2( uSize ) - 1;
  float ao = 1.0;
  if ( uAoOn > 0.0 ) {
    // The occlusion of whichever of the four half-size pixels is nearest in depth.
    float z = viewZ( texelFetch( tDepth, clamp( c, ivec2( 0 ), hi ), 0 ).r );
    vec2 h = s * 0.5 - 0.5; ivec2 b = ivec2( floor( h ) ), hh = ivec2( ceil( uSize * 0.5 ) ) - 1; vec2 f = h - vec2( b );
    float sum = 0.0, w = 0.0;
    for ( int k = 0; k < 4; k ++ ) {
      ivec2 o = ivec2( k & 1, k >> 1 );
      vec2 a = texelFetch( tAo, clamp( b + o, ivec2( 0 ), hh ), 0 ).rg;
      float g = ( o.x == 1 ? f.x : 1.0 - f.x ) * ( o.y == 1 ? f.y : 1.0 - f.y ) + 0.01;
      g /= 1e-3 + abs( a.g - z ) / z;
      sum += g * a.r; w += g;
    }
    ao = sum / w;
  }
  vec3 sum = vec3( 0.0 ), m1 = vec3( 0.0 ), m2 = vec3( 0.0 );
  float wsum = 0.0, best = 0.0, near = 1.0;
  ivec2 nearAt = c;
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
    ivec2 p = clamp( c + ivec2( x, y ), ivec2( 0 ), hi );
    vec4 t = texelFetch( tColor, p, 0 );
    float share = t.a > 0.985 ? 0.0 : t.a / 0.97;
    vec3 v = toYcc( squash( max( t.rgb, vec3( 0.0 ) ) * ( 1.0 - share * ( 1.0 - ao ) ) ) );
    vec2 o = vec2( p ) + 0.5 - s;
    float w = exp( -2.29 * dot( o, o ) );
    sum += w * v; wsum += w; best = max( best, w );
    m1 += v; m2 += v * v;
    float d = texelFetch( tDepth, p, 0 ).r;
    if ( d < near ) { near = d; nearAt = p; }
  }
  vec3 now = sum / wsum;
  // Where was it? The nearest thing in the neighbourhood decides, so edges move with what is in front.
  float z = viewZ( near );
  vec3 p = viewPos( vUv, z );
  vec4 q = near >= 1.0 ? uPreviousSky * vec4( viewPos( vUv, 1.0 ), 0.0 ) : uPrevious * vec4( p, 1.0 );
  vec2 was = q.xy / q.w * 0.5 + 0.5;
  float blend = uBlend;
  if ( q.w <= 0.0 || any( lessThan( was, vec2( 0.0 ) ) ) || any( greaterThan( was, vec2( 1.0 ) ) ) ) blend = 1.0;
  if ( blend < 1.0 ) {
    vec3 old;
    if ( uAverage > 0.0 ) {
      old = toYcc( squash( textureLod( tHistory, vUv, 0.0 ).rgb ) );
      blend = 1.0 / uAverage;
    } else {
      old = toYcc( squash( history( was ) ) );
      vec3 mean = m1 / 9.0, dev = sqrt( max( m2 / 9.0 - mean * mean, vec3( 0.0 ) ) );
      float moved = length( ( was - vUv ) * uOut );
      vec3 e = dev * mix( 1.6, 1.0, clamp( moved * 0.25, 0.0, 1.0 ) ) + 0.002;
      vec3 o = old - mean, k = abs( o / e );
      float m = max( k.x, max( k.y, k.z ) );
      if ( m > 1.0 ) old = mean + o / m;
      // An output pixel this frame hardly looked at takes less from it.
      blend *= clamp( best * 1.6, 0.25, 1.0 ) * mix( 1.0, 1.7, clamp( moved * 0.1, 0.0, 1.0 ) );
    }
    now = mix( old, now, clamp( blend, 0.0, 1.0 ) );
  }
  if ( any( isnan( now ) ) ) now = vec3( 0.0 );
  color = vec4( stretch( clamp( toRgb( now ), vec3( 0.0 ), vec3( 0.9995 ) ) ), 1.0 );
}`, {
  tColor: { value: null }, tDepth: { value: null }, tAo: { value: null }, tHistory: { value: null },
  uProj: { value: new THREE.Vector4() }, uSize: { value: new THREE.Vector2() }, uJitter: { value: new THREE.Vector2() },
  uOut: { value: new THREE.Vector2() }, uPrevious: { value: new THREE.Matrix4() }, uPreviousSky: { value: new THREE.Matrix4() },
  uExposure: { value: 1 }, uBlend: { value: 1 }, uAverage: { value: 0 }, uAoOn: { value: 0 },
})

/** Halves an image, with 13 taps so that small bright things do not flicker (Jimenez 2014). */
export const downPass = () => pass(/* glsl */ `
uniform sampler2D tMap;
uniform vec2 uTexel;
uniform float uCap;
out vec4 color;
vec3 t( float x, float y ) { return min( textureLod( tMap, vUv + vec2( x, y ) * uTexel, 0.0 ).rgb, vec3( uCap ) ); }
void main() {
  vec3 c = t( 0.0, 0.0 ) * 0.125;
  c += ( t( -2.0, 2.0 ) + t( 2.0, 2.0 ) + t( -2.0, -2.0 ) + t( 2.0, -2.0 ) ) * 0.03125;
  c += ( t( 0.0, 2.0 ) + t( -2.0, 0.0 ) + t( 2.0, 0.0 ) + t( 0.0, -2.0 ) ) * 0.0625;
  c += ( t( -1.0, 1.0 ) + t( 1.0, 1.0 ) + t( -1.0, -1.0 ) + t( 1.0, -1.0 ) ) * 0.125;
  color = vec4( c, 1.0 );
}`, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uCap: { value: 1e5 } })

/** Adds a small image back onto the next larger one through a tent filter. */
export const upPass = () => pass(/* glsl */ `
uniform sampler2D tMap;
uniform vec2 uTexel;
uniform float uWeight;
out vec4 color;
vec3 t( float x, float y ) { return textureLod( tMap, vUv + vec2( x, y ) * uTexel, 0.0 ).rgb; }
void main() {
  vec3 c = t( 0.0, 0.0 ) * 4.0 + ( t( -1.0, 0.0 ) + t( 1.0, 0.0 ) + t( 0.0, 1.0 ) + t( 0.0, -1.0 ) ) * 2.0
    + t( -1.0, 1.0 ) + t( 1.0, 1.0 ) + t( -1.0, -1.0 ) + t( 1.0, -1.0 );
  color = vec4( c / 16.0 * uWeight, 1.0 );
}`, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, {
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, transparent: true,
})

/**
 * The camera's image, from scene light to screen: light scattered in the
 * lens, the eye's exposure, the film curve (AgX), the grade, a little
 * sharpening for what the temporal filter softened, a vignette and grain.
 */
export const outputPass = () => pass(/* glsl */ `
uniform sampler2D tMap;
uniform sampler2D tBloom;
uniform vec2 uOut;
uniform float uExposure;
uniform float uBloom;
uniform float uSharpen;
uniform float uFilmic;
uniform float uSaturation;
uniform float uContrast;
uniform float uFrame;
out vec4 color;
vec3 agx( vec3 c ) {
  // AgX (Troy Sobotka), as in Filament and three.js: Rec. 2020 primaries, a log curve, a sigmoid.
  const mat3 to2020 = mat3( 0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956 );
  const mat3 from2020 = mat3( 1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187 );
  const mat3 inset = mat3( 0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859 );
  const mat3 outset = mat3( 1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405 );
  c = inset * ( to2020 * c );
  c = clamp( ( log2( max( c, 1e-10 ) ) + 12.47393 ) / 16.5, 0.0, 1.0 );
  vec3 c2 = c * c, c4 = c2 * c2;
  c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = l + ( pow( max( c, vec3( 0.0 ) ), vec3( uContrast ) ) - l ) * uSaturation;
  return clamp( from2020 * pow( max( outset * c, vec3( 0.0 ) ), vec3( 2.2 ) ), 0.0, 1.0 );
}
vec3 look( vec2 uv ) { return textureLod( tMap, uv, 0.0 ).rgb; }
float curve( float x ) { return x / ( 1.0 + x ); }
void main() {
  vec3 c = look( vUv );
  if ( uSharpen > 0.0 ) {
    // Contrast-adaptive: strong where the neighbours leave room, weak at hard edges (AMD's CAS).
    vec2 e = 1.0 / uOut;
    vec3 n = look( vUv + vec2( 0.0, e.y ) ), s = look( vUv - vec2( 0.0, e.y ) ), w = look( vUv - vec2( e.x, 0.0 ) ), r = look( vUv + vec2( e.x, 0.0 ) );
    float lc = curve( c.g * uExposure ), ln = curve( n.g * uExposure ), ls = curve( s.g * uExposure ), lw = curve( w.g * uExposure ), lr = curve( r.g * uExposure );
    float lo = min( lc, min( min( ln, ls ), min( lw, lr ) ) ), hi = max( lc, max( max( ln, ls ), max( lw, lr ) ) );
    float k = -uSharpen * sqrt( clamp( min( lo, 1.0 - hi ) / max( hi, 1e-4 ), 0.0, 1.0 ) ) * 0.2;
    c = max( ( c + ( n + s + w + r ) * k ) / ( 1.0 + 4.0 * k ), vec3( 0.0 ) );
  }
  if ( uBloom > 0.0 ) c = mix( c, textureLod( tBloom, vUv, 0.0 ).rgb / 6.0, uBloom );
  c *= uExposure;
  vec2 q = vUv - 0.5;
  // Light falls off towards the corners of a lens as cos⁴ of the angle off its axis.
  if ( uFilmic > 0.0 ) { float t = dot( q * vec2( uOut.x / uOut.y, 1.0 ), q * vec2( uOut.x / uOut.y, 1.0 ) ) * 0.55; c *= mix( 1.0, 1.0 / ( ( 1.0 + t ) * ( 1.0 + t ) ), uFilmic ); }
  c = agx( c );
  c = mix( 12.92 * c, 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
  // Grain, and at the least enough noise to hide the steps of an 8-bit screen in dark gradients.
  float g = fract( 52.9829189 * fract( dot( gl_FragCoord.xy + 3.17 * mod( uFrame, 61.0 ), vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
  c += g * ( 1.0 / 255.0 + 0.02 * uFilmic * c * ( 1.0 - c ) );
  color = vec4( c, 1.0 );
}`, {
  tMap: { value: null }, tBloom: { value: null }, uOut: { value: new THREE.Vector2() }, uExposure: { value: 1 }, uBloom: { value: 0 }, uSharpen: { value: 0 },
  uFilmic: { value: 0 }, uSaturation: { value: 1 }, uContrast: { value: 1 }, uFrame: { value: 0 },
})
