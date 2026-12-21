/**
 * HEALPix in the nested scheme (Górski et al. 2005, ApJ 622, 759): the
 * equal-area pixelisation star tiles are cut on. Ported from the reference
 * C implementation (healpix_base.c: ang2pix_nest_z_phi, pix2ang_nest_z_phi,
 * and T_Healpix_Base::max_pixrad from the C++ library); src/sim/sky/healpix.test.ts
 * checks it against healpy.
 *
 * Orders up to 13 (Nside 8192, 0.43′ pixels), so pixel indices and the
 * interleaved bits stay within 32-bit integer arithmetic.
 */

export const MAX_ORDER = 13

const JRLL = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]
const JPLL = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7]
const HALF_PI = Math.PI / 2

function checkOrder(order: number): number {
  if (!Number.isInteger(order) || order < 0 || order > MAX_ORDER) throw new Error(`HEALPix order ${order} out of range 0..${MAX_ORDER}`)
  return 1 << order
}

/** Spread the low 16 bits of v to the even bits. */
function spread(v: number): number {
  v = (v | (v << 8)) & 0x00ff00ff
  v = (v | (v << 4)) & 0x0f0f0f0f
  v = (v | (v << 2)) & 0x33333333
  v = (v | (v << 1)) & 0x55555555
  return v
}

/** Gather the even bits of v into the low 16 bits. */
function compress(v: number): number {
  v &= 0x55555555
  v = (v | (v >>> 1)) & 0x33333333
  v = (v | (v >>> 2)) & 0x0f0f0f0f
  v = (v | (v >>> 4)) & 0x00ff00ff
  v = (v | (v >>> 8)) & 0x0000ffff
  return v
}

/** Number of pixels at this order: 12 × 4^order. */
export function pixelCount(order: number): number {
  const nside = checkOrder(order)
  return 12 * nside * nside
}

/** Nested pixel index of the direction (x, y, z) (need not be normalised). */
export function vecToPix(order: number, x: number, y: number, z: number): number {
  const nside = checkOrder(order)
  const r = Math.hypot(x, y, z)
  const zn = z / r
  const za = Math.abs(zn)
  let tt = (Math.atan2(y, x) / HALF_PI) % 4
  if (tt < 0) tt += 4
  let face: number, ix: number, iy: number
  if (za <= 2 / 3) {
    // Equatorial zone.
    const temp1 = nside * (0.5 + tt)
    const temp2 = nside * zn * 0.75
    const jp = Math.floor(temp1 - temp2)
    const jm = Math.floor(temp1 + temp2)
    const ifp = jp >> order
    const ifm = jm >> order
    face = ifp === ifm ? ifp | 4 : ifp < ifm ? ifp : ifm + 8
    ix = jm & (nside - 1)
    iy = nside - (jp & (nside - 1)) - 1
  } else {
    // Polar caps. 1 − |z| from x and y, which keeps precision near the poles.
    const ntt = Math.min(3, Math.floor(tt))
    const tp = tt - ntt
    const oneMinusZa = (x * x + y * y) / (r * r) / (1 + za)
    const tmp = nside * Math.sqrt(3 * oneMinusZa)
    const jp = Math.min(nside - 1, Math.floor(tp * tmp))
    const jm = Math.min(nside - 1, Math.floor((1 - tp) * tmp))
    if (zn >= 0) { face = ntt; ix = nside - jm - 1; iy = nside - jp - 1 }
    else { face = ntt + 8; ix = jp; iy = jm }
  }
  return face * nside * nside + (spread(ix) | (spread(iy) << 1))
}

/** Unit vector (x, y, z) of the centre of a nested pixel. */
export function pixToVec(order: number, pix: number): [number, number, number] {
  const nside = checkOrder(order)
  const npface = nside * nside
  const face = Math.floor(pix / npface)
  const p = pix - face * npface
  const ix = compress(p)
  const iy = compress(p >>> 1)
  const jr = JRLL[face] * nside - ix - iy - 1
  let nr: number, z: number, kshift: number
  if (jr < nside) {
    nr = jr; z = 1 - (nr * nr) / (3 * npface); kshift = 0
  } else if (jr > 3 * nside) {
    nr = 4 * nside - jr; z = (nr * nr) / (3 * npface) - 1; kshift = 0
  } else {
    nr = nside; z = ((2 * nside - jr) * 2) / (3 * nside); kshift = (jr - nside) & 1
  }
  let jp = (JPLL[face] * nr + ix - iy + 1 + kshift) / 2
  if (jp > 4 * nside) jp -= 4 * nside
  if (jp < 1) jp += 4 * nside
  const phi = (jp - (kshift + 1) * 0.5) * (HALF_PI / nr)
  const s = Math.sqrt((1 - z) * (1 + z))
  return [s * Math.cos(phi), s * Math.sin(phi), z]
}

/**
 * The largest angle (rad) from any pixel centre to any point of its pixel,
 * at this order (healpix_base.cc, T_Healpix_Base::max_pixrad: the distance
 * from the centre of the pixel nearest a polar-cap corner to that corner).
 */
export function maxPixelRadius(order: number): number {
  const nside = checkOrder(order)
  const za = 2 / 3
  const phiA = Math.PI / (4 * nside)
  let t1 = 1 - 1 / nside
  t1 *= t1
  const zb = 1 - t1 / 3
  const sa = Math.sqrt((1 - za) * (1 + za)), sb = Math.sqrt((1 - zb) * (1 + zb))
  const ax = sa * Math.cos(phiA), ay = sa * Math.sin(phiA)
  // b is at phi = 0: (sb, 0, zb)
  const cross = Math.hypot(ay * zb - za * 0, za * sb - ax * zb, ax * 0 - ay * sb)
  return Math.atan2(cross, ax * sb + za * zb)
}

/**
 * Every pixel at `order` that may overlap the cone of `radius` (rad) around
 * the unit vector (x, y, z): a superset (pixels near the rim may not
 * overlap), found by descending from the 12 base pixels and keeping a pixel
 * whenever its centre lies within radius + its maximum radius.
 */
export function queryCone(order: number, x: number, y: number, z: number, radius: number): number[] {
  checkOrder(order)
  const r = Math.hypot(x, y, z)
  const cx = x / r, cy = y / r, cz = z / r
  const out: number[] = []
  const visit = (o: number, pix: number) => {
    const [px, py, pz] = pixToVec(o, pix)
    const reach = radius + maxPixelRadius(o)
    if (reach < Math.PI && px * cx + py * cy + pz * cz < Math.cos(reach)) return
    if (o === order) { out.push(pix); return }
    for (let k = 0; k < 4; k++) visit(o + 1, 4 * pix + k)
  }
  for (let base = 0; base < 12; base++) visit(0, base)
  return out
}
