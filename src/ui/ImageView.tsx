import { useEffect, useRef } from 'react'
import { KIND, imageOf, type CalibratedCatalog, type SourceCatalog } from '../content/products'
import { robustStats } from '../sim/pipeline/imageops'
import type { DataProduct } from '../sim/products'
import { game } from '../scene/game'

/**
 * Show an image product (or the image under a catalog, with its sources
 * circled). Pixels are stretched with an inverse hyperbolic sine from just
 * below the background to far above it: faint and bright stars both visible.
 */
export default function ImageView({ product }: { product: DataProduct | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c || !product) return
    let imageProduct: DataProduct | undefined = product
    let sources: SourceCatalog | null = null
    let calibrated: CalibratedCatalog | null = null
    if (product.kind === KIND.SOURCE_CATALOG) {
      sources = product.data as SourceCatalog
      imageProduct = game.products.get(sources.image)
    } else if (product.kind === KIND.CALIBRATED_CATALOG) {
      calibrated = product.data as CalibratedCatalog
      const src = game.products.get(calibrated.sources)
      sources = (src?.data as SourceCatalog | undefined) ?? null
      imageProduct = sources ? game.products.get(sources.image) : undefined
    }
    const ctx = c.getContext('2d')!
    if (!imageProduct || imageProduct.kind !== KIND.IMAGE) {
      c.width = 512; c.height = 64
      ctx.fillStyle = '#888'
      ctx.fillText('No image for this product in this session.', 10, 30)
      return
    }
    const img = imageOf(imageProduct)
    const { width: w, height: h, pixels } = img
    c.width = w
    c.height = h
    const { median, sigma } = robustStats(pixels, 50000)
    const lo = median - 2 * sigma
    const soft = Math.max(1e-6, 3 * sigma)
    const hi = median + 400 * sigma
    const norm = Math.asinh((hi - lo) / soft)
    const data = ctx.createImageData(w, h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Flip vertically so +y (north at rotation 0) is up.
        const v = pixels[(h - 1 - y) * w + x]
        const s = Math.max(0, Math.min(1, Math.asinh(Math.max(0, v - lo) / soft) / norm))
        const g = Math.round(255 * s)
        const k = 4 * (y * w + x)
        data.data[k] = g; data.data[k + 1] = g; data.data[k + 2] = g; data.data[k + 3] = 255
      }
    }
    ctx.putImageData(data, 0, 0)
    if (sources) {
      ctx.lineWidth = 1.5
      for (let i = 0; i < sources.x.length; i++) {
        const matched = calibrated ? calibrated.match[i] !== '' : false
        if (calibrated && !matched) continue
        ctx.strokeStyle = matched ? 'rgba(80,220,255,0.95)' : 'rgba(90,255,140,0.7)'
        ctx.beginPath()
        ctx.arc(sources.x[i], h - 1 - sources.y[i], matched ? 9 : 5, 0, 2 * Math.PI)
        ctx.stroke()
      }
    }
  }, [product])
  return <canvas ref={canvas} className="image-view" />
}
