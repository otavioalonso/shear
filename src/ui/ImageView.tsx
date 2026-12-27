import { useEffect, useRef } from 'react'
import { KIND, type CalibratedCatalog, type SourceCatalog } from '../content/products'
import type { DataProduct } from '../sim/products'
import { game } from '../scene/game'
import { pictureOf } from './picture'

/**
 * Show an image product (or the image under a catalog, with its sources
 * circled). How pixels become brightness: picture.ts.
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
    const picture = imageProduct ? pictureOf(imageProduct) : null
    if (!picture) {
      c.width = 512; c.height = 64
      ctx.fillStyle = '#888'
      ctx.fillText('No image for this product in this session.', 10, 30)
      return
    }
    const { width: w, height: h } = picture
    c.width = w
    c.height = h
    const data = ctx.createImageData(w, h)
    const rgb: [number, number, number] = [0, 0, 0]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Flip vertically so +y (north at rotation 0) is up.
        picture.paint((h - 1 - y) * w + x, rgb)
        const k = 4 * (y * w + x)
        data.data[k] = rgb[0]; data.data[k + 1] = rgb[1]; data.data[k + 2] = rgb[2]; data.data[k + 3] = 255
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
