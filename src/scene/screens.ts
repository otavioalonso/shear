import * as THREE from 'three'
import { activeCampaigns } from '../content/registry'
import { KIND, imageOf, type FocusCurve } from '../content/products'
import { isColour, isPicture, pictureOf } from '../ui/picture'
import { stepsDone } from '../sim/progress/campaign'
import type { DataProduct } from '../sim/products'
import { fieldsTaken, pointingOf, surveying, type Structure } from '../sim/world'
import { SIM_DT } from '../sim/player'
import { describe, telescopeName } from '../ui/describe'
import { game, ui } from './game'

/**
 * What the control room's monitors show: your own data and your telescope,
 * drawn into canvases that the screens use as textures. Nothing here is
 * made up for show: every number and image is from the world or your
 * products.
 */
export type ScreenKind = 'image' | 'telescope' | 'focus' | 'objectives' | 'products'

const BG = '#06121c'
const INK = '#7fe9d2'
const DIM = '#3d7f78'
const WARM = '#ffb347'
const FONT = '"JetBrains Mono", "Courier New", monospace'

export class Screen {
  readonly canvas = document.createElement('canvas')
  readonly texture: THREE.CanvasTexture
  private drawnKey = ''
  constructor(readonly kind: ScreenKind, width: number, height: number) {
    this.canvas.width = width
    this.canvas.height = height
    const g = this.canvas.getContext('2d')!
    g.fillStyle = '#000'
    g.fillRect(0, 0, width, height)
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = 4
  }

  /** Redraw if what it shows has changed. */
  update(structure: Structure, powered: boolean) {
    const key = powered ? contentKey(this.kind, structure) : 'off'
    if (key === this.drawnKey) return
    this.drawnKey = key
    const g = this.canvas.getContext('2d')!
    const { width: w, height: h } = this.canvas
    g.fillStyle = powered ? BG : '#000'
    g.fillRect(0, 0, w, h)
    if (!powered) return
    if (this.kind === 'image') drawImage(g, w, h)
    else if (this.kind === 'telescope') drawTelescope(g, w, h, structure)
    else if (this.kind === 'focus') drawFocus(g, w, h, structure)
    else if (this.kind === 'objectives') drawObjectives(g, w, h)
    else drawProducts(g, w, h)
    // Scan lines, faintly: an old monitor.
    g.fillStyle = 'rgba(0,0,0,0.18)'
    for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1)
    this.texture.needsUpdate = true
  }

  dispose() { this.texture.dispose() }
}

function contentKey(kind: ScreenKind, s: Structure): string {
  const n = game.products.list().length
  const world = game.runner?.world
  if (kind === 'telescope') {
    const job = world && Object.values(world.jobs).find(j => j.structureId === s.id && j.endTick > world.tick)
    const left = job && world ? Math.ceil((job.endTick - world.tick) * SIM_DT) : 0
    const at = world && pointingOf(world, s)
    return `${s.owner}|${s.condition?.dust}|${s.condition?.focuser}|${job?.id}|${left}|${at?.dir[1].toFixed(2)}|${at?.slit.toFixed(2)}|${programmeOf(s)?.targets.reduce((n, g) => n + g.done, 0)}|${world && surveying(world, s)?.done.length}`
  }
  if (kind === 'objectives') return `${n}|${ui.campaign}|${JSON.stringify(world?.progress[game.localId] ?? {})}`
  if (kind === 'image') return `${n}|${ui.viewing}`
  return `${n}`
}

/** The programme this telescope is running, if any. */
const programmeOf = (s: Structure) =>
  Object.values(game.runner?.world.programmes ?? {}).find(p => p.structureId === s.id)

function title(g: CanvasRenderingContext2D, text: string, w: number) {
  g.fillStyle = INK
  g.font = `bold 22px ${FONT}`
  g.fillText(text, 20, 34)
  g.fillStyle = DIM
  g.fillRect(20, 44, w - 40, 2)
}

function lines(g: CanvasRenderingContext2D, rows: [string, string?][], y0: number, size = 20) {
  g.font = `${size}px ${FONT}`
  rows.forEach(([a, b], i) => {
    const y = y0 + i * (size + 10)
    g.fillStyle = DIM
    g.fillText(a, 20, y)
    if (b !== undefined) { g.fillStyle = INK; g.fillText(b, 240, y) }
  })
}

const stretched = new Map<string, ImageData>()

/** The image behind the product open at a console (a catalog's image, for catalogs). */
function viewedImage(): DataProduct | undefined {
  let p = ui.viewing ? game.products.get(ui.viewing) : undefined
  for (let hops = 0; p && !isPicture(p) && hops < 3; hops++) {
    const d = p.data as { image?: string, sources?: string }
    p = game.products.get(d.image ?? d.sources ?? '')
  }
  return p && isPicture(p) ? p : undefined
}

/** The newest image, stretched like the console's viewer (asinh from just below the background). */
function drawImage(g: CanvasRenderingContext2D, w: number, h: number) {
  // What you are viewing at a console, else the newest star frame.
  const latest = viewedImage() ?? game.products.list()
    .filter(p => isPicture(p) && (p.kind !== KIND.IMAGE || imageOf(p).header.frame === 'science'))
    .reduce<DataProduct | undefined>((a, p) => (a && a.createdTick > p.createdTick ? a : p), undefined)
  if (!latest) {
    title(g, 'NO SKY YET', w)
    lines(g, [['Take a science frame and it shows here.']], 90, 22)
    return
  }
  const size = Math.min(w, h)
  let data = stretched.get(latest.id + size)
  if (!data) {
    const img = pictureOf(latest)
    if (!img) return
    data = g.createImageData(size, size)
    const c: [number, number, number] = [0, 0, 0]
    // The picture whole and undistorted on the square, flipped so north is up.
    const step = Math.max(img.width, img.height) / size
    const ox = (size - img.width / step) / 2, oy = (size - img.height / step) / 2
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const k = 4 * (y * size + x)
        data.data[k + 3] = 255
        const sx = Math.floor((x - ox) * step), sy = img.height - 1 - Math.floor((y - oy) * step)
        if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue
        // Nearest of each block; the brightest of a 2×2 keeps stars visible.
        for (const [dx, dy] of [[0, 0], [1, 0], [0, -1]]) {
          if (sx + dx >= img.width || sy + dy < 0) continue
          img.paint((sy + dy) * img.width + sx + dx, c)
          for (let q = 0; q < 3; q++) data.data[k + q] = Math.max(data.data[k + q], c[q])
        }
        // These screens show one-filter pictures a little cold, like everything else on them.
        if (!isColour(latest)) data.data[k] *= 0.92
      }
    }
    stretched.clear()
    stretched.set(latest.id + size, data)
  }
  g.putImageData(data, Math.floor((w - size) / 2), Math.floor((h - size) / 2))
  g.fillStyle = INK
  g.font = `18px ${FONT}`
  g.fillText(describe(latest).toUpperCase(), 16, h - 16)
}

function drawTelescope(g: CanvasRenderingContext2D, w: number, _h: number, s: Structure) {
  title(g, `TELESCOPE ${telescopeName(s.id)}`, w)
  const programme = programmeOf(s)
  const world = game.runner?.world
  const survey = world && surveying(world, s)
  const job = world && Object.values(world.jobs).find(j => j.structureId === s.id && j.endTick > world.tick)
  const c = s.condition
  const at = world ? pointingOf(world, s) : null
  const deg = (r: number) => Math.round((r * 180) / Math.PI)
  lines(g, [
    ['Owner', s.owner ? (s.owner === game.localId ? 'you' : s.owner) : 'nobody'],
    ['Mirror', c ? (c.dust > 0 ? `dusty, ${Math.round(c.dust * 100)} % covered` : 'clean') : '—'],
    ['Focuser', c ? `${c.focuser.toFixed(3)} mm` : '—'],
    ['Status', !job || !world ? 'idle'
      : world.tick < job.startTick ? `turning, ${Math.ceil((job.startTick - world.tick) * SIM_DT)} s to target`
        : `exposing ${job.request.frame}, ${Math.ceil((job.endTick - world.tick) * SIM_DT)} s`],
    ...(programme ? [['Programme', `${programme.targets.reduce((n, g) => n + g.done, 0)} of ${programme.targets.length * programme.visits} frames`]] as [string, string][] : []),
    ...(survey ? [['Survey', `${fieldsTaken(world!, survey)} of ${survey.across ** 2} fields`]] as [string, string][] : []),
    ...(at ? [['Pointing', `alt ${deg(Math.asin(at.dir[1]))}°`], ['Dome', `slit at ${((deg(at.slit) % 360) + 360) % 360}°`]] as [string, string][] : []),
  ], 84)
}

function drawFocus(g: CanvasRenderingContext2D, w: number, h: number, s: Structure) {
  title(g, 'FOCUS', w)
  const curve = game.products.list(KIND.FOCUS_CURVE).map(p => p.data as FocusCurve).filter(c => c.structureId === s.id).at(-1)
  if (!curve) {
    lines(g, [['No focus curve yet.'], ['Frames at several settings,'], ['then Focus curve.']], 90)
    return
  }
  const L = 70, R = w - 20, T = 70, B = h - 60
  const xs = curve.focuser, ys = curve.fwhm.filter(Number.isFinite)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y1 = Math.max(...ys) * 1.1
  const px = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (R - L)
  const py = (y: number) => B - (y / y1) * (B - T)
  g.strokeStyle = DIM; g.lineWidth = 2
  g.strokeRect(L, T, R - L, B - T)
  g.fillStyle = INK
  xs.forEach((x, i) => { if (Number.isFinite(curve.fwhm[i])) { g.beginPath(); g.arc(px(x), py(curve.fwhm[i]), 5, 0, 2 * Math.PI); g.fill() } })
  if (Number.isFinite(curve.best)) {
    g.strokeStyle = WARM
    g.beginPath(); g.moveTo(px(curve.best), T); g.lineTo(px(curve.best), B); g.stroke()
    g.fillStyle = WARM
    g.font = `20px ${FONT}`
    g.fillText(`best ${curve.best.toFixed(3)} ± ${curve.bestErr.toFixed(3)} mm`, L, h - 22)
  }
}

function drawObjectives(g: CanvasRenderingContext2D, w: number, _h: number) {
  const world = game.runner?.world
  const known = new Set(world?.knowledge[game.localId] ?? [])
  const active = activeCampaigns(known)
  const campaign = active[ui.campaign % (active.length || 1)]
  title(g, campaign ? campaign.title.toUpperCase() : 'NOTHING PENDING', w)
  if (!campaign || !world) return
  const done = new Set(stepsDone(campaign, { world, playerId: game.localId, products: game.products }))
  g.font = `20px ${FONT}`
  campaign.steps.forEach((s, i) => {
    g.fillStyle = done.has(s.id) ? DIM : i === done.size ? WARM : INK
    g.fillText(`${done.has(s.id) ? '✓' : ' '} ${s.title}`, 20, 84 + i * 30)
  })
}

function drawProducts(g: CanvasRenderingContext2D, w: number, _h: number) {
  title(g, 'DATA', w)
  const list: DataProduct[] = game.products.list().slice(-9).reverse()
  g.font = `18px ${FONT}`
  list.forEach((p, i) => {
    g.fillStyle = p.qa?.passed === false ? WARM : INK
    g.fillText(describe(p).slice(0, 40), 20, 84 + i * 28)
  })
  if (!list.length) lines(g, [['No data yet.']], 90)
}
