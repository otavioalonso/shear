/**
 * Distances in an expanding universe, flat, after recombination (radiation
 * left out: under 0.1 % at these redshifts). Dark energy's pressure over its
 * density is w(a) = w0 + wa (1 − a) (Chevallier & Polarski 2001; Linder
 * 2003); without them it is Einstein's constant, w = −1.
 *
 * H0 = 70 km/s/Mpc and Ωm = 0.3 are the values with which the published
 * masses of the lensing clusters (sky/clusters.ts) were worked out, so they
 * go together. The universe's own, hidden cosmology is in sky/structure.ts.
 */
export interface Cosmology { h0: number, omegaM: number, w0?: number, wa?: number } // km/s/Mpc; the rest is dark energy
export const FIDUCIAL: Cosmology = { h0: 70, omegaM: 0.3 }

export const C_KMS = 299792.458
/** G in Mpc (km/s)² per solar mass. */
export const G_MPC = 4.30091e-9

/** Dark energy's density over today's. */
export function darkEnergy(z: number, c: Cosmology): number {
  const w0 = c.w0 ?? -1, wa = c.wa ?? 0
  return w0 === -1 && wa === 0 ? 1 : (1 + z) ** (3 * (1 + w0 + wa)) * Math.exp((-3 * wa * z) / (1 + z))
}

/** H(z), km/s/Mpc. */
export const hubble = (z: number, c = FIDUCIAL) => c.h0 * Math.sqrt(c.omegaM * (1 + z) ** 3 + (1 - c.omegaM) * darkEnergy(z, c))

/** Comoving distance, Mpc: c ∫ dz / H(z), by Simpson's rule (good to 1e-7 to z = 5). */
export function comovingDistance(z: number, c = FIDUCIAL): number {
  if (z <= 0) return 0
  const n = 2 * Math.max(8, Math.ceil(z * 32)), h = z / n
  let sum = 1 / hubble(0, c) + 1 / hubble(z, c)
  for (let k = 1; k < n; k++) sum += (k % 2 ? 4 : 2) / hubble(k * h, c)
  return (C_KMS * sum * h) / 3
}

/** Angular diameter distance, Mpc, as seen from redshift z1 (0: here) to z2. In flat space comoving distances subtract. */
export const angularDistance = (z1: number, z2: number, c = FIDUCIAL) =>
  Math.max(0, comovingDistance(z2, c) - comovingDistance(z1, c)) / (1 + z2)

/** Critical density, solar masses per Mpc³. */
export const criticalDensity = (z: number, c = FIDUCIAL) => (3 * hubble(z, c) ** 2) / (8 * Math.PI * G_MPC)

/** Surface density at which a lens at zl focuses a source at zs, solar masses per Mpc²: c² Ds / (4πG Dl Dls). Infinite in front of it. */
export function criticalSurfaceDensity(zl: number, zs: number, c = FIDUCIAL): number {
  const dls = angularDistance(zl, zs, c)
  return dls > 0 ? (C_KMS ** 2 * angularDistance(0, zs, c)) / (4 * Math.PI * G_MPC * angularDistance(0, zl, c) * dls) : Infinity
}
