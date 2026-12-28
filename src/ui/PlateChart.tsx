import { useEffect, useMemo, useRef } from 'react'
import { ARCSEC } from '../sim/astro/constants'
import { MASK } from '../sim/pipeline/image'
import { robustStats } from '../sim/pipeline/imageops'
import { standardToPixel } from '../sim/sky/projection'
import { imageOf } from '../content/products'
import { skyToPlate } from '../content/stages/plate-solve'
import { game } from '../scene/game'
import type { PlateState } from './workbenchState'

/** Click tolerance, in displayed (CSS) pixels. */
const PICK = 9
/** Residual whiskers are drawn this many times longer than they are. */
const WHISKER = 40
/** The brightest chart stars drawn, and those of them that get their magnitudes written. */
const SHOWN = 120
const LABELLED = 10

/**
 * The plate-solving chart: your frame (north up), its brightest detections
 * circled, and the stars you know laid over it. Drag the chart to move it,
 * shift-drag or scroll to turn it, until its pattern sits on your stars;
 * then click a chart star and the detection that is it, to pair them. From
 * three pairs the chart follows the solution; each pair's residual shows
 * as a whisker, magnified 40×.
 */
export default function PlateChart({ plate }: { plate: PlateState }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { cat, refs, pairs, chart, selected, placement, score } = plate
  const w = cat.width, h = cat.height

  // The frame itself, stretched once (asinh, from just below the background).
  const base = useMemo(() => {
    const p = game.products.get(cat.image)
    if (!p) return null
    const img = imageOf(p)
    const c = document.createElement('canvas')
    c.width = img.width; c.height = img.height
    const g = c.getContext('2d')!
    const { median, sigma } = robustStats(img.pixels, 50000)
    const lo = median - 2 * sigma, soft = Math.max(1e-6, 3 * sigma), norm = Math.asinh(400 * sigma / soft)
    const data = g.createImageData(img.width, img.height)
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const v = img.pixels[(img.height - 1 - y) * img.width + x]
        const s = Math.max(0, Math.min(1, Math.asinh(Math.max(0, v - lo) / soft) / norm))
        const k = 4 * (y * img.width + x)
        data.data[k] = 235 * s; data.data[k + 1] = 228 * s; data.data[k + 2] = 215 * s; data.data[k + 3] = 255
      }
    }
    g.putImageData(data, 0, 0)
    return c
  }, [cat.image])

  // The brightest clean detections: what the eye matches patterns with.
  const bright = useMemo(() => cat.x.map((_, i) => i)
    .filter(i => !(cat.flags[i] & (MASK.EDGE | MASK.SATURATED)) && cat.flux[i] > 0)
    .sort((a, b) => cat.flux[b] - cat.flux[a]).slice(0, 160), [cat])
  const fluxMax = cat.flux[bright[0]] ?? 1

  // Where each chart star falls on the frame now.
  const scale = cat.header.pixelScale * ARCSEC
  const placed = useMemo(() => refs.slice(0, SHOWN).map(r => {
    const [x, y] = placement.fit
      ? skyToPlate(placement.fit, r.xi, r.eta)
      : (() => {
        const [px, py] = standardToPixel(r.xi, r.eta, scale, cat.header.pointing.rotation + chart.rot, w, h)
        return [px + chart.dx, py + chart.dy]
      })()
    return { r, x, y }
  }), [refs, placement, chart, scale, cat, w, h])

  // Draw.
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const g = c.getContext('2d')!
    g.fillStyle = '#000'
    g.fillRect(0, 0, w, h)
    if (base) g.drawImage(base, 0, 0)
    const Y = (y: number) => h - 1 - y // frame y → canvas y (north up)
    const unit = w / (c.clientWidth || w) // canvas pixels per displayed pixel
    g.lineWidth = 1.5 * unit
    // Detections.
    g.strokeStyle = 'rgba(120, 230, 210, 0.55)'
    for (const i of bright) {
      g.beginPath()
      g.arc(cat.x[i], Y(cat.y[i]), (3 + 2.5 * Math.log10(1 + (30 * cat.flux[i]) / fluxMax)) * unit, 0, 2 * Math.PI)
      g.stroke()
    }
    // Pairs and their whiskers.
    const pairedRefs = new Set(pairs.map(([, id]) => id))
    const byId = new Map(placed.map(p => [p.r.id, p]))
    pairs.forEach(([i, id], k) => {
      const at = byId.get(id)
      if (i >= cat.x.length || !at) return
      g.strokeStyle = '#9be3b4'
      g.beginPath(); g.arc(cat.x[i], Y(cat.y[i]), 7 * unit, 0, 2 * Math.PI); g.stroke()
      const res = score.residuals[k]
      if (res) {
        g.strokeStyle = '#ff8f73'
        g.beginPath(); g.moveTo(cat.x[i], Y(cat.y[i])); g.lineTo(cat.x[i] + WHISKER * res[0], Y(cat.y[i] + WHISKER * res[1])); g.stroke()
      }
    })
    // The chart.
    g.font = `${11 * unit}px system-ui, sans-serif`
    const faintest = placed.length ? placed[placed.length - 1].r.vmag : 0
    for (const [k, { r, x, y }] of placed.entries()) {
      if (x < -50 || y < -50 || x > w + 50 || y > h + 50) continue
      const size = (3 + Math.max(0, faintest - r.vmag) * 0.9) * unit
      const isSel = r.id === selected, isPaired = pairedRefs.has(r.id)
      g.strokeStyle = isSel ? '#fff' : isPaired ? '#9be3b4' : '#ffb35c'
      g.lineWidth = (isSel ? 2.5 : 1.5) * unit
      g.beginPath()
      g.moveTo(x, Y(y) - size); g.lineTo(x + size, Y(y)); g.lineTo(x, Y(y) + size); g.lineTo(x - size, Y(y)); g.closePath()
      g.stroke()
      if (k < LABELLED || isSel) {
        g.fillStyle = isSel ? '#fff' : 'rgba(255, 210, 150, 0.85)'
        g.fillText(isSel ? `${r.id}  ${r.vmag.toFixed(1)}` : r.vmag.toFixed(1), x + size + 3 * unit, Y(y) - size)
      }
    }
  }, [base, bright, placed, pairs, selected, score, cat, w, h, fluxMax])

  // Interaction.
  const drag = useRef<{ x: number, y: number, rotate: boolean } | null>(null)
  const toFrame = (e: React.PointerEvent | React.WheelEvent) => {
    const c = canvas.current!
    const k = w / c.clientWidth
    // offsetX/Y are in the canvas's own (untransformed) box, even on a warped monitor.
    return { x: e.nativeEvent.offsetX * k, y: h - 1 - e.nativeEvent.offsetY * k, k }
  }
  const onDown = (e: React.PointerEvent) => {
    const { x, y, k } = toFrame(e)
    const tol = PICK * k
    // The nearest chart star and the nearest detection to the click: the closer one is what you meant.
    let star: string | null = null, sd = tol
    for (const p of placed) {
      const d = Math.hypot(p.x - x, p.y - y)
      if (d < sd) { sd = d; star = p.r.id }
    }
    let det = -1, dd = tol
    if (selected) {
      for (let i = 0; i < cat.x.length; i++) {
        const d = Math.hypot(cat.x[i] - x, cat.y[i] - y)
        if (d < dd) { dd = d; det = i }
      }
    }
    // With a star chosen, the detection clicked becomes its pair.
    if (selected && det >= 0 && (!star || dd <= sd)) {
      const id = selected
      plate.setPairs(ps => [...ps.filter(([i, r]) => i !== det && r !== id), [det, id]])
      plate.setSelected(null)
      return
    }
    if (star) { plate.setSelected(star === selected ? null : star); return }
    // Otherwise move (or, with shift, turn) the chart, while nothing pins it.
    if (!placement.fit) {
      drag.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, rotate: e.shiftKey }
      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const k = w / canvas.current!.clientWidth
    const ddx = (e.nativeEvent.offsetX - d.x) * k, ddy = (e.nativeEvent.offsetY - d.y) * k
    d.x = e.nativeEvent.offsetX; d.y = e.nativeEvent.offsetY
    if (d.rotate) plate.setChart(c => ({ ...c, rot: c.rot + ddx * 0.05 }))
    else plate.setChart(c => ({ ...c, dx: c.dx + ddx, dy: c.dy - ddy }))
  }
  const onUp = () => { drag.current = null }
  const onWheel = (e: React.WheelEvent) => {
    if (placement.fit) return
    plate.setChart(c => ({ ...c, rot: c.rot + Math.sign(e.deltaY) * 0.25 }))
  }

  return (
    <div className="plate-chart">
      <canvas ref={canvas} width={w} height={h}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel} />
    </div>
  )
}
