import { concentrationFrom } from '../cosmology/nfw'

/**
 * Clusters of galaxies heavy enough to bend the light of everything behind
 * them: real ones, at their real places, with the masses that astronomers
 * found from that bending. From the compilation LC² of Sereno (2015, MNRAS
 * 450, 3665; VizieR J/MNRAS/450/3665, table lc2all), which converts all to
 * one cosmology (sim/cosmology/distances.ts) and one definition; `source` is
 * the measurement taken from it, an NFW fit. The concentration follows from
 * its M500 and M200. Errors are 10 to 40 % (`error`, on M200).
 *
 * Left out: that real clusters are lumpy and elongated, and that all else
 * along the line of sight bends light too, a few per cent as much.
 */
export interface LensCluster {
  name: string
  ra: number      // deg, ICRS
  dec: number     // deg
  redshift: number
  m500: number    // 1e14 solar masses
  m200: number
  error: number
  note: string
  source: string
}

const hms = (h: number, m: number, s: number) => 15 * (h + m / 60 + s / 3600)
const dms = (sign: number, d: number, m: number, s: number) => sign * (d + m / 60 + s / 3600)
const CLASH = 'Umetsu et al. 2016'

export const LENS_CLUSTERS: readonly LensCluster[] = [
  { name: 'Abell 2744', ra: hms(0, 14, 18.9), dec: dms(-1, 30, 23, 22), redshift: 0.308, m500: 13.849, m200: 20.6, error: 4.2, note: 'in Sculptor', source: 'Medezinski et al. 2016' },
  { name: 'Abell 209', ra: hms(1, 31, 52.54), dec: dms(-1, 13, 36, 40.4), redshift: 0.206, m500: 9.614, m200: 15.368, error: 3.413, note: 'in Cetus', source: CLASH },
  { name: 'Abell 370', ra: hms(2, 39, 50.5), dec: dms(-1, 1, 35, 8), redshift: 0.375, m500: 18.786, m200: 31.614, error: 3.857, note: 'in Cetus', source: 'Umetsu et al. 2011' },
  { name: 'Abell 611', ra: hms(8, 0, 56.82), dec: dms(1, 36, 3, 23.6), redshift: 0.288, m500: 10.695, m200: 15.719, error: 4.478, note: 'in Lynx', source: CLASH },
  { name: 'MACS J1115.9+0129', ra: hms(11, 15, 51.9), dec: dms(1, 1, 29, 55.1), redshift: 0.352, m500: 10.62, m200: 16.598, error: 3.836, note: 'in Leo', source: CLASH },
  { name: 'Abell 1689', ra: hms(13, 11, 29.52), dec: dms(-1, 1, 20, 27.59), redshift: 0.183, m500: 15.033, m200: 18.857, error: 1.286, note: 'in Virgo', source: 'Umetsu et al. 2015' },
  { name: 'Abell 1835', ra: hms(14, 1, 2.3), dec: dms(1, 2, 52, 48), redshift: 0.253, m500: 11.314, m200: 15.057, error: 2.55, note: 'in Virgo', source: 'Okabe & Smith 2016' },
  { name: 'Abell 2261', ra: hms(17, 22, 27.18), dec: dms(1, 32, 7, 57.3), redshift: 0.224, m500: 15.613, m200: 23.057, error: 5.21, note: 'in Hercules', source: CLASH },
  { name: 'Abell 2390', ra: hms(21, 53, 35.5), dec: dms(1, 17, 41, 12), redshift: 0.233, m500: 10.929, m200: 15.629, error: 2.564, note: 'in Pegasus', source: 'Okabe & Smith 2016' },
  { name: 'Abell S1063', ra: hms(22, 48, 43.96), dec: dms(-1, 44, 31, 51.3), redshift: 0.348, m500: 12.4, m200: 18.72, error: 6.698, note: 'in Grus', source: CLASH },
]

/** Where to point a mosaic camera for it, deg: 2′ to the side, or its middle would fall between the detectors. */
export const aimAt = (c: LensCluster) => ({ ra: c.ra + 2 / 60 / Math.cos((c.dec * Math.PI) / 180), dec: c.dec + 2 / 60 })

/** The cluster as a halo (cosmology/nfw.ts). */
export const haloOf = (c: LensCluster) => ({ m200: c.m200 * 1e14, c200: concentrationFrom(c.m500 / c.m200), z: c.redshift })
