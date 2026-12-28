import { DAY } from './constants'

/** Julian date of a world time (seconds since the world's epoch). */
export function julianDate(epochJD: number, seconds: number): number {
  return epochJD + seconds / DAY
}
