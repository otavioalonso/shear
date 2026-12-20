/** Physical and astronomical constants (SI unless named otherwise). */

export const AU = 1.495978707e11            // m
export const GM_SUN = 1.32712440018e20      // m³/s²
export const DAY = 86400                    // s
export const JULIAN_YEAR = 365.25 * DAY     // s
export const J2000 = 2451545.0              // JD of 2000-01-01 12:00 TT
export const OBLIQUITY_J2000 = 23.4392911 * Math.PI / 180 // rad, mean obliquity of the ecliptic
export const ARCSEC = Math.PI / (180 * 3600) // rad
export const DEG = Math.PI / 180            // rad
export const SUN_V_1AU = -26.74             // apparent V magnitude of the Sun at 1 AU
export const SUN_RADIUS = 6.957e8           // m
