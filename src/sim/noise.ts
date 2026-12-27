import { seedRandom } from './random'

/**
 * Gradient noise in three dimensions (Perlin 2002: quintic fade, twelve edge
 * gradients), smooth to the second derivative everywhere and about ±1.
 *
 * Used where the ground is looked at closely. The simplex noise under the
 * large-scale terrain is not quite continuous: its kernels reach past their
 * simplex, so it steps by up to some 0.3 % across the planes between them,
 * which on a mountain 2 km high would be a straight scarp of several metres.
 */
export function createNoise(seed: string): (x: number, y: number, z: number) => number {
  const rng = seedRandom(seed), p = new Uint8Array(512)
  for (let i = 0; i < 256; i++) p[i] = i
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i]
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const grad = (h: number, x: number, y: number, z: number) => {
    const k = h & 15, u = k < 8 ? x : y, v = k < 4 ? y : k === 12 || k === 14 ? x : z
    return (k & 1 ? -u : u) + (k & 2 ? -v : v)
  }
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    x -= X; y -= Y; z -= Z
    const u = fade(x), v = fade(y), w = fade(z)
    const a = p[X & 255] + (Y & 255), b = p[(X + 1) & 255] + (Y & 255), k = Z & 255
    const aa = p[a & 255] + k, ab = p[(a + 1) & 255] + k, ba = p[b & 255] + k, bb = p[(b + 1) & 255] + k
    const g00 = grad(p[aa & 255], x, y, z), g10 = grad(p[ba & 255], x - 1, y, z)
    const g01 = grad(p[ab & 255], x, y - 1, z), g11 = grad(p[bb & 255], x - 1, y - 1, z)
    const h00 = grad(p[(aa + 1) & 255], x, y, z - 1), h10 = grad(p[(ba + 1) & 255], x - 1, y, z - 1)
    const h01 = grad(p[(ab + 1) & 255], x, y - 1, z - 1), h11 = grad(p[(bb + 1) & 255], x - 1, y - 1, z - 1)
    const g0 = g00 + u * (g10 - g00), g1 = g01 + u * (g11 - g01), h0 = h00 + u * (h10 - h00), h1 = h01 + u * (h11 - h01)
    const g = g0 + v * (g1 - g0), h = h0 + v * (h1 - h0)
    return g + w * (h - g)
  }
}
