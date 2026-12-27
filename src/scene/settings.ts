/**
 * Graphics settings, kept in this browser. Presentation only: none of this
 * reaches the simulation or the data.
 */
export type Quality = 'low' | 'medium' | 'high' | 'ultra'
export interface Settings {
  /** How much is drawn: shadow detail, ground detail, rocks, occlusion. */
  quality: Quality
  /** Fraction of the window's pixels drawn each frame before they are combined to full size: chosen to keep the motion smooth, or fixed. */
  resolution: 'auto' | number
  /** Colours as measured, or the bolder ones of style.ts. */
  look: 'natural' | 'vivid'
  /** Glow around bright things: lamps, screens, the Sun. */
  bloom: boolean
  /** Smooth edges by combining frames. */
  antialiasing: boolean
  /** A faint film grain and darkened corners. */
  filmic: boolean
  /** Show frames per second. */
  showFps: boolean
  /** Mouse look speed, rad per pixel. */
  mouseSensitivity: number
}

/** What each quality level draws. */
export interface QualityLevel {
  /** Side of a shadow tile, pixels (render/shadows.ts). */
  shadowTile: number
  occlusion: boolean
  /** Ground: a patch is split when you are nearer than this many times its size (Planet.tsx). */
  groundDetail: number
  /** Smallest spacing of the ground's vertices, m. */
  groundSpacing: number
  /** Share of the rocks drawn, and how far off the small ones are, relative to high. */
  rocks: number
  /** Steps of the march that gives the ground near you depth (regolith.ts); 0: none. */
  reliefSteps: number
  /** Most device pixels per CSS pixel. */
  maxDpr: number
}
export const QUALITY: Record<Quality, QualityLevel> = {
  low: { shadowTile: 1024, occlusion: false, groundDetail: 0.8, groundSpacing: 0.8, rocks: 0.4, reliefSteps: 0, maxDpr: 1 },
  medium: { shadowTile: 1024, occlusion: true, groundDetail: 0.9, groundSpacing: 0.4, rocks: 0.7, reliefSteps: 0, maxDpr: 1.5 },
  high: { shadowTile: 2048, occlusion: true, groundDetail: 1, groundSpacing: 0.2, rocks: 1, reliefSteps: 8, maxDpr: 2 },
  ultra: { shadowTile: 2730, occlusion: true, groundDetail: 1.5, groundSpacing: 0.2, rocks: 1.5, reliefSteps: 16, maxDpr: 2 },
}

const KEY = 'shear.settings'
const DEFAULTS: Settings = {
  quality: 'high', resolution: 'auto', look: 'natural', bloom: true, antialiasing: true, filmic: true, showFps: false, mouseSensitivity: 0.002,
}

function load(): Settings {
  if (typeof window === 'undefined') return { ...DEFAULTS }
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    const s = { ...DEFAULTS, ...saved }
    if (!(s.quality in QUALITY)) s.quality = DEFAULTS.quality
    return s
  } catch {
    return { ...DEFAULTS }
  }
}

export const settings: Settings = load()
export const quality = (): QualityLevel => QUALITY[settings.quality]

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
