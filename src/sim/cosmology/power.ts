import { darkEnergy, hubble, type Cosmology } from './distances'

/**
 * How lumpy matter is, on every scale and at every time: the power spectrum
 * P(k, z), k in h/Mpc, P in (Mpc/h)³ (h = H0 / 100 km/s/Mpc).
 *
 * The shape is that of Eisenstein & Hu (1998, ApJ 496, 605): what gravity,
 * light and sound made of nearly scale-free ripples, k^ns, by the time atoms
 * formed. It grows with the universe as D(z), and its height is set by σ8,
 * the r.m.s. of the matter in spheres of 8 Mpc/h today. Where lumps have
 * collapsed, halofit (Smith et al. 2003, as revised by Takahashi et al. 2012,
 * ApJ 761, 152), fitted to simulations of gravity alone, to 5 %.
 *
 * Left out: neutrinos' masses (a few per cent less on small scales), and that
 * exploding stars and black holes blow gas about (10 % or more beyond
 * k = 1 h/Mpc). The simulated universe leaves out the same.
 */
export interface MatterCosmology extends Cosmology {
  /** Ωb h²: ordinary matter. */
  omegaBh2: number
  ns: number
  sigma8: number
}

/** K: the microwave background (Fixsen 2009). */
const T_CMB = 2.7255

/** Transfer function of Eisenstein & Hu 1998 (their section 3), k in h/Mpc. */
export function transfer(c: MatterCosmology): (k: number) => number {
  const h = c.h0 / 100, om = c.omegaM * h * h, ob = c.omegaBh2, th = T_CMB / 2.7
  const fb = ob / om, fc = 1 - fb
  const zeq = 2.5e4 * om * th ** -4, keq = 7.46e-2 * om * th ** -2 // 1/Mpc
  const b1 = 0.313 * om ** -0.419 * (1 + 0.607 * om ** 0.674), b2 = 0.238 * om ** 0.223
  const zd = (1291 * om ** 0.251 * (1 + b1 * ob ** b2)) / (1 + 0.659 * om ** 0.828)
  const R = (z: number) => 31.5 * ob * th ** -4 * (1000 / z)
  const Rd = R(zd), Req = R(zeq)
  const s = (2 / (3 * keq)) * Math.sqrt(6 / Req) * Math.log((Math.sqrt(1 + Rd) + Math.sqrt(Rd + Req)) / (1 + Math.sqrt(Req)))
  const ksilk = 1.6 * ob ** 0.52 * om ** 0.73 * (1 + (10.4 * om) ** -0.95)
  const a1 = (46.9 * om) ** 0.67 * (1 + (32.1 * om) ** -0.532), a2 = (12 * om) ** 0.424 * (1 + (45 * om) ** -0.582)
  const ac = a1 ** -fb * a2 ** -(fb ** 3)
  const bb1 = 0.944 / (1 + (458 * om) ** -0.708), bb2 = (0.395 * om) ** -0.0266
  const bc = 1 / (1 + bb1 * (fc ** bb2 - 1))
  const y = (1 + zeq) / (1 + zd), sy = Math.sqrt(1 + y)
  const G = y * (-6 * sy + (2 + 3 * y) * Math.log((sy + 1) / (sy - 1)))
  const ab = 2.07 * keq * s * (1 + Rd) ** -0.75 * G
  const bnode = 8.41 * om ** 0.435
  const bb = 0.5 + fb + (3 - 2 * fb) * Math.sqrt((17.2 * om) ** 2 + 1)
  const j0 = (x: number) => (x < 1e-4 ? 1 : Math.sin(x) / x)
  return kh => {
    const k = kh * h, q = k / (13.41 * keq), ks = k * s
    const T0 = (a: number, b: number) => {
      const L = Math.log(Math.E + 1.8 * b * q), C = 14.2 / a + 386 / (1 + 69.9 * q ** 1.08)
      return L / (L + C * q * q)
    }
    const f = 1 / (1 + (ks / 5.4) ** 4)
    const Tc = f * T0(1, bc) + (1 - f) * T0(ac, bc)
    const st = s / Math.cbrt(1 + (bnode / ks) ** 3)
    const Tb = (T0(1, 1) / (1 + (ks / 5.2) ** 2) + (ab / (1 + (bb / ks) ** 3)) * Math.exp(-((k / ksilk) ** 1.4))) * j0(k * st)
    return fb * Tb + fc * Tc
  }
}

/**
 * Growth of small lumps, 1 today: D″ + (2 + d ln H / d ln a) D′ = (3/2) Ωm(a) D
 * (′ by ln a), from deep in the age of matter, where D ∝ a, by Runge–Kutta.
 */
export function growth(c: Cosmology): (z: number) => number {
  const N = 96, x0 = Math.log(1e-2), dx = -x0 / N
  const wOf = (z: number) => (c.w0 ?? -1) + ((c.wa ?? 0) * z) / (1 + z)
  const slopes = (x: number, D: number, V: number): [number, number] => {
    const z = Math.exp(-x) - 1, m = c.omegaM * (1 + z) ** 3, d = (1 - c.omegaM) * darkEnergy(z, c), Om = m / (m + d)
    const dlnH = -1.5 * (1 + wOf(z) * (1 - Om))
    return [V, 1.5 * Om * D - (2 + dlnH) * V]
  }
  const D = new Float64Array(N + 1)
  let d = 1e-2, v = 1e-2
  D[0] = d
  for (let i = 0; i < N; i++) {
    const x = x0 + i * dx
    const [a1, b1] = slopes(x, d, v), [a2, b2] = slopes(x + dx / 2, d + (dx / 2) * a1, v + (dx / 2) * b1)
    const [a3, b3] = slopes(x + dx / 2, d + (dx / 2) * a2, v + (dx / 2) * b2), [a4, b4] = slopes(x + dx, d + dx * a3, v + dx * b3)
    d += (dx / 6) * (a1 + 2 * a2 + 2 * a3 + a4); v += (dx / 6) * (b1 + 2 * b2 + 2 * b3 + b4)
    D[i + 1] = d
  }
  return z => {
    // Linear between steps of the slowly changing D / a.
    const u = Math.max(0, Math.min(N - 1e-9, (-Math.log(1 + z) - x0) / dx)), i = Math.floor(u), f = u - i
    const at = (k: number) => D[k] * Math.exp(-(x0 + k * dx))
    return ((at(i) * (1 - f) + at(i + 1) * f) / D[N]) / (1 + z)
  }
}

export interface MatterPower {
  growth(z: number): number
  linear(k: number, z: number): number
  /** P at one redshift with collapsed lumps, ready to be asked at many k. */
  nonlinear(z: number): (k: number) => number
}

const LNK0 = Math.log(1e-4), LNK1 = Math.log(300), DLNK = 0.075, NK = Math.ceil((LNK1 - LNK0) / DLNK) + 1
/** ln R (Mpc/h) at which the smoothed lumpiness is tabulated for halofit. */
const LNR0 = Math.log(0.01), DLNR = 0.2, NR = 41
/** k² and k at the table's nodes, and exp(−k² R²): the same for every cosmology. */
const NODE = Float64Array.from({ length: NK }, (_, i) => Math.exp(LNK0 + i * DLNK))
const SMOOTH = Float64Array.from({ length: NR * NK }, (_, n) => Math.exp(-((NODE[n % NK] * Math.exp(LNR0 + Math.floor(n / NK) * DLNR)) ** 2)))
/** (3 j₁(x) / x)² for x = 8 k: spheres of 8 Mpc/h. */
const SPHERE = NODE.map(k => { const x = 8 * k; return x < 0.05 ? 1 - (x * x) / 5 : ((3 * (Math.sin(x) - x * Math.cos(x))) / x ** 3) ** 2 })

export function matterPower(c: MatterCosmology): MatterPower {
  const T = transfer(c), D = growth(c)
  // Δ²(k) = k³ P / 2π² today, on the table, scaled to σ8.
  const delta = NODE.map(k => k ** (3 + c.ns) * T(k) ** 2)
  let s8 = 0
  for (let i = 0; i < NK; i++) s8 += delta[i] * SPHERE[i] * DLNK
  const norm = c.sigma8 ** 2 / s8
  const lnDelta = delta.map(v => Math.log(v * norm))
  const linear0 = (lnk: number) => { // Δ², a parabola through the three nearest nodes of ln Δ²
    const u = (lnk - LNK0) / DLNK, i = Math.max(1, Math.min(NK - 2, Math.round(u))), f = u - i
    const a = lnDelta[i - 1], b = lnDelta[i], d = lnDelta[i + 1]
    return Math.exp(b + (f * (d - a)) / 2 + (f * f * (d - 2 * b + a)) / 2)
  }
  // σ²(R) with a Gaussian window, and its first two slopes by ln R.
  const lnS = new Float64Array(NR), n1 = new Float64Array(NR), n2 = new Float64Array(NR)
  for (let r = 0; r < NR; r++) {
    const R2 = Math.exp(2 * (LNR0 + r * DLNR))
    let a = 0, b = 0, d = 0
    for (let i = 0; i < NK; i++) {
      const w = delta[i] * norm * SMOOTH[r * NK + i] * DLNK, q = NODE[i] * NODE[i] * R2
      if (w === 0) break
      a += w; b += w * q; d += w * q * q
    }
    lnS[r] = Math.log(a)
    n1[r] = (-2 * b) / a // d ln σ² / d ln R
    n2[r] = (4 * d - 4 * b) / a - n1[r] ** 2
  }
  return {
    growth: D,
    linear: (k, z) => (linear0(Math.log(k)) * D(z) ** 2 * 2 * Math.PI ** 2) / k ** 3,
    nonlinear(z) {
      const g2 = D(z) ** 2, want = -Math.log(g2)
      // Where σ(R) = 1 at this redshift. (So early that nothing has collapsed on any scale here: linear.)
      let r = 0
      while (r < NR - 1 && lnS[r + 1] > want) r++
      const two = 2 * Math.PI ** 2
      if (lnS[0] <= want || r >= NR - 1) return k => (linear0(Math.log(k)) * g2 * two) / k ** 3
      const f = (lnS[r] - want) / (lnS[r] - lnS[r + 1])
      const ks = Math.exp(-(LNR0 + (r + f) * DLNR)), n = -3 - (n1[r] + f * (n1[r + 1] - n1[r])), C = -(n2[r] + f * (n2[r + 1] - n2[r]))
      const E = (c.h0 / hubble(z, c)) ** 2, Om = c.omegaM * (1 + z) ** 3 * E, Ow = (1 - Om) * (1 + (c.w0 ?? -1) + ((c.wa ?? 0) * z) / (1 + z))
      // Takahashi et al. 2012, equations A6 to A13.
      const an = 10 ** (1.5222 + 2.8553 * n + 2.3706 * n ** 2 + 0.9903 * n ** 3 + 0.225 * n ** 4 - 0.6038 * C + 0.1749 * Ow)
      const bn = 10 ** (-0.5642 + 0.5864 * n + 0.5716 * n ** 2 - 1.5474 * C + 0.2279 * Ow)
      const cn = 10 ** (0.3698 + 2.0404 * n + 0.8161 * n ** 2 + 0.5869 * C)
      const gn = 0.1971 - 0.0843 * n + 0.846 * C
      const al = Math.abs(6.0835 + 1.3373 * n - 0.1959 * n ** 2 - 5.5274 * C)
      const be = 2.0379 - 0.7354 * n + 0.3157 * n ** 2 + 1.249 * n ** 3 + 0.398 * n ** 4 - 0.1682 * C
      const nu = 10 ** (5.2105 + 3.6902 * n)
      const f1 = 3 * Om ** -0.0307, f2 = Om ** -0.0585, f3 = Om ** 0.0743
      return k => {
        const lnk = Math.log(k), L = linear0(lnk) * g2, lny = lnk + Math.log(1 / ks), y = Math.exp(lny)
        const Q = y > 40 ? 0 : L * ((1 + L) ** be / (1 + al * L)) * Math.exp(-y / 4 - (y * y) / 8)
        const H = (an * Math.exp(f1 * lny)) / (1 + bn * Math.exp(f2 * lny) + Math.exp((3 - gn) * (Math.log(cn * f3) + lny))) / (1 + nu / (y * y))
        return ((Q + H) * two) / k ** 3
      }
    },
  }
}
