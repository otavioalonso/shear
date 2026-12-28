import { Matrix3, Vector3 } from 'three'
import { DEG } from '../astro/constants'
import { radecToVector } from '../astro/frames'

/**
 * The Milky Way's integrated starlight: the glow of the stars too faint to
 * see one by one, as surface brightness in V (mag/arcsec²) along any
 * direction in galactic coordinates.
 *
 * A standard smooth model of the Galaxy, integrated along each line of
 * sight from the Sun:
 * - a thin disk of stars, exponential in radius and height (scale length
 *   2.6 kpc, height 0.3 kpc) and a thick disk (3.6 kpc, 0.9 kpc, 12 % of
 *   the thin disk's density at the Sun) (Jurić et al. 2008, ApJ 673, 864);
 * - a bulge, exponential in radius (0.4 kpc), as bright in total as about a
 *   third of the disk;
 * - dust in a thinner disk (height 0.1 kpc, length 3 kpc) absorbing 1 mag
 *   per kpc in V in the plane at the Sun, which carves the dark lanes;
 * - the Sun 8.2 kpc from the centre, 25 pc above the plane.
 *
 * Calibrated so the galactic poles have 60 S10(V) units, 23.3 mag/arcsec²
 * (Leinert et al. 1998, A&AS 127, 1, from Pioneer 10). Left out: spiral
 * arms, clusters and nebulae, and the clumpiness of the dust (the real
 * Milky Way is patchier); the Sun's own position is fixed for the game's
 * timescales.
 */

const R0 = 8.2, Z0 = 0.025               // kpc, the Sun
const THIN = { hR: 2.6, hz: 0.3 }
const THICK = { hR: 3.6, hz: 0.9, f: 0.12 }
const BULGE = { r: 0.4, k: 0 }           // k: normalisation, set below
const DUST = { hR: 3.0, hz: 0.1, a0: 1.0 / 1.0857 } // optical depth per kpc at the Sun (1 mag/kpc)
const POLE_MU = 23.3                     // mag/arcsec², 60 S10(V) units
const S_MAX = 30                          // kpc, far enough to leave the Galaxy

function disk(R: number, z: number): number {
  const thin = Math.exp(-(R - R0) / THIN.hR - Math.abs(z) / THIN.hz)
  const thick = THICK.f * Math.exp(-(R - R0) / THICK.hR - Math.abs(z) / THICK.hz)
  return thin + thick
}

// The bulge's total light as a third of the thin disk's: ∫ disk = 2π hR² · 2hz · e^{R0/hR}; ∫ bulge = 8π r³ k.
BULGE.k = (2 * Math.PI * THIN.hR ** 2 * 2 * THIN.hz * Math.exp(R0 / THIN.hR)) / 3 / (8 * Math.PI * BULGE.r ** 3)

function emissivity(x: number, y: number, z: number): number {
  const R = Math.hypot(x, y)
  return disk(R, z) + BULGE.k * Math.exp(-Math.hypot(x, y, z) / BULGE.r)
}

function opacity(x: number, y: number, z: number): number {
  const R = Math.hypot(x, y)
  return DUST.a0 * Math.exp(-(R - R0) / DUST.hR - Math.abs(z) / DUST.hz)
}

/** ∫ ε e^{-τ} ds along galactic longitude l, latitude b (rad), in model units. */
function lineOfSight(l: number, b: number): number {
  const cb = Math.cos(b), dx = cb * Math.cos(l), dy = cb * Math.sin(l), dz = Math.sin(b)
  let I = 0, tau = 0, s = 0
  // Steps grow with distance: fine near the Sun, where the dust is.
  while (s < S_MAX) {
    const ds = Math.min(0.5, 0.01 + 0.03 * s)
    const m = s + ds / 2
    // The Galactic centre is at +x from the Sun.
    const x = m * dx - R0, y = m * dy, z = Z0 + m * dz
    const k = opacity(x, y, z)
    I += emissivity(x, y, z) * Math.exp(-(tau + (k * ds) / 2)) * ds
    tau += k * ds
    s += ds
  }
  return I
}

const POLE = (lineOfSight(0, Math.PI / 2) + lineOfSight(0, -Math.PI / 2)) / 2

/** Surface brightness of the Milky Way's starlight, V mag/arcsec², at galactic l, b (rad). */
export function milkyWaySurfaceBrightness(l: number, b: number): number {
  return POLE_MU - 2.5 * Math.log10(lineOfSight(l, b) / POLE)
}

/**
 * The whole sky as a map: `width` columns of longitude from −180° to 180°
 * (left to right) and `height` rows of latitude from +90° to −90°, in
 * mag/arcsec².
 */
export function milkyWayMap(width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  for (let j = 0; j < height; j++) {
    const b = (90 - ((j + 0.5) * 180) / height) * DEG
    for (let i = 0; i < width; i++) {
      const l = (-180 + ((i + 0.5) * 360) / width) * DEG
      out[j * width + i] = milkyWaySurfaceBrightness(l, b)
    }
  }
  return out
}

/** ICRS → galactic rotation (rows: the galactic x, y, z axes in ICRS; J2000, Hipparcos convention). */
export function icrsToGalactic(): Matrix3 {
  // Galactic centre and north pole (ICRS), and y completing the right-handed frame.
  const x = radecToVector(266.40499 * DEG, -28.93617 * DEG)
  const z = radecToVector(192.85948 * DEG, 27.12825 * DEG)
  const y = new Vector3().crossVectors(z, x).normalize()
  return new Matrix3().set(x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z)
}
