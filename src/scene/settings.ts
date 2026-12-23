/**
 * Graphics settings, kept in this browser. Presentation only: none of this
 * reaches the simulation or the data.
 */
export interface Settings {
  /** Glow around bright things: lamps, screens, the Sun. */
  bloom: boolean
  /** Edge smoothing (SMAA). */
  antialiasing: boolean
  /** A faint film grain and darkened corners. */
  filmic: boolean
  /** Shadow detail: the shadow map's size. */
  shadows: 'low' | 'high'
  /** Fraction of the window's pixels rendered (lower is faster). */
  renderScale: number
  /** Mouse look speed, rad per pixel. */
  mouseSensitivity: number
}

const KEY = 'shear.settings'
const DEFAULTS: Settings = {
  bloom: true, antialiasing: true, filmic: true, shadows: 'high', renderScale: 1, mouseSensitivity: 0.002,
}

function load(): Settings {
  if (typeof window === 'undefined') return { ...DEFAULTS }
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    return { ...DEFAULTS, ...saved }
  } catch {
    return { ...DEFAULTS }
  }
}

export const settings: Settings = load()

const listeners = new Set<() => void>()
let version = 0

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settings[key] = value
  version++
  try { window.localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* private mode: keep for this visit */ }
  for (const fn of listeners) fn()
}

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const settingsVersion = () => version
