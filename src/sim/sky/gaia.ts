/**
 * Gaia photometry and astrometry in the game's terms: Johnson V and B−V from
 * Gaia G and BP−RP, and positions moved from Gaia's epoch to J2000.
 */

/** Gaia DR3 reference epoch, as a Julian year (TCB). */
export const GAIA_EPOCH = 2016.0

/** BP−RP range over which the G−V relation was fitted (Riello et al. 2021). */
export const BP_RP_MIN = -0.5
export const BP_RP_MAX = 2.75

/**
 * The Sun's BP−RP, used for sources Gaia gives no colour (about 0.5% of
 * stars to G = 15, mostly close pairs): Casagrande & VandenBerg 2018, MNRAS
 * 479, L102. The same convention as the bright catalog, which gives
 * colourless stars a solar B−V (tools/data/build_star_catalog.py).
 */
export const SOLAR_BP_RP = 0.82

const clampColour = (bpRp: number) =>
  Number.isFinite(bpRp) ? Math.max(BP_RP_MIN, Math.min(BP_RP_MAX, bpRp)) : SOLAR_BP_RP

/**
 * G − V (Johnson) as a function of BP−RP, Gaia EDR3/DR3 photometry: Riello
 * et al. 2021, A&A 649, A3, Table C.2 (also the Gaia DR3 documentation,
 * section 5.5.1):
 *   G − V = −0.02704 + 0.01424 x − 0.2156 x² + 0.01426 x³,  σ = 0.030 mag,
 * fitted for −0.5 < x < 2.75. Outside that range the cubic is not
 * constrained, so the colour is clamped to it (redder stars, under 1% to
 * G = 15, then get the G−V of BP−RP = 2.75, about −1.3; their real V is
 * fainter still, so they are made slightly too bright in V).
 *
 * Checked against Hipparcos: for the 1 153 stars of V = 3–12 in the shipped
 * tiles that cross-match HYG, V from this relation matches HYG's V with
 * median offsets of −0.013 to +0.012 mag and 0.015–0.025 mag scatter by
 * magnitude (tools/data/fit_gaia_colour.py; src/sim/sky/gaia.test.ts
 * repeats it for the shipped bright catalog).
 */
export function gMinusV(bpRp: number): number {
  const x = clampColour(bpRp)
  return -0.02704 + x * (0.01424 + x * (-0.2156 + x * 0.01426))
}

/** Johnson V from Gaia G and BP−RP (NaN when Gaia has no colour). */
export function gaiaToV(g: number, bpRp: number): number {
  return g - gMinusV(bpRp)
}

/**
 * V − G is smallest, +0.027 mag, near BP−RP = 0.03, so every star with
 * V < G_limit + 0.027 has G < G_limit: a tile set cut at G_limit holds every
 * star brighter than this V.
 */
export function vCompleteness(gLimit: number): number {
  return gLimit + MIN_V_MINUS_G
}

const MIN_V_MINUS_G = (() => {
  let m = Infinity
  for (let x = BP_RP_MIN; x <= BP_RP_MAX; x += 0.001) m = Math.min(m, -gMinusV(x))
  return m
})()

/**
 * Johnson B−V from Gaia BP−RP. No published Gaia–Johnson relation gives B
 * (Riello et al. 2021 give V, R and I), so this cubic was fitted to the
 * Hipparcos B−V (HYG v4.1) of the 1 055 stars of V = 6–12 that cross-match
 * the shipped tiles within 3″ (tools/data/fit_gaia_colour.py; 4σ clipping
 * kept 1 010):
 *   B−V = −0.0082 + 0.6319 x + 0.3170 x² − 0.1056 x³,  rms 0.035 mag.
 * Both colours are observed ones (reddened), as a catalog B−V is. Few stars
 * redder than BP−RP = 2 constrain it, and B−V there is clamped to 2.0, the
 * edge of the colour–temperature relation (photometry.ts). B−V only sets
 * the colour a star is drawn with; it does not enter any measurement.
 */
export function bpRpToBv(bpRp: number): number {
  if (!Number.isFinite(bpRp)) return 0.65 // solar, as for colourless bright-catalog stars
  const x = clampColour(bpRp)
  const bv = -0.0082 + x * (0.6319 + x * (0.3170 + x * -0.1056))
  return Math.max(-0.4, Math.min(2.0, bv))
}

const MAS = Math.PI / (180 * 3600 * 1000)

/**
 * Move a Gaia position (rad, epoch J2016.0) to J2000 with its proper motion
 * (mas/yr; pmra includes cos dec), the way src/sim/sky/apparent.ts moves it
 * forward again: linearly in RA and Dec. So the apparent position at
 * J2016.0 is exactly Gaia's. Left out: perspective acceleration (radial
 * velocity) and the curvature of the path, under 0.1″ over 16 years even
 * for the fastest stars.
 */
export function gaiaToJ2000(ra: number, dec: number, pmra: number, pmdec: number): [number, number] {
  const years = 2000 - GAIA_EPOCH
  const dec2000 = dec + pmdec * years * MAS
  // apparent.ts divides by cos of the J2000 Dec, so use the same here.
  const cd = Math.max(1e-9, Math.cos(dec2000))
  return [ra + (pmra * years * MAS) / cd, dec2000]
}
