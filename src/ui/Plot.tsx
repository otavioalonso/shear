import type { Diagnostic } from '../sim/products'

type Curve = Extract<Diagnostic, { type: 'curve' }>

/** Round values for an axis: about `n` of them between a and b. */
function ticks(a: number, b: number, n: number): number[] {
  const raw = (b - a) / n
  if (!(raw > 0)) return [a]
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map(k => k * p).find(s => s >= raw * 0.99)!
  const out: number[] = []
  for (let k = Math.ceil(a / step - 1e-9); k * step <= b + 1e-9 * step; k++) out.push(+(k * step).toPrecision(10))
  return out
}

/**
 * A small plot for a curve diagnostic: one series, and the model drawn over
 * it if there is one. Magnitudes run downwards, as astronomers draw them,
 * brighter at the top. Hover a point for its values.
 */
export default function Plot({ curve }: { curve: Curve }) {
  const W = 280, H = 150, L = 40, B = 28, T = 8, R = 10
  const tx = (x: number) => (curve.logX ? Math.log10(x) : x)
  const xs = curve.x.map(tx)
  const fitX = curve.fit?.x.map(tx) ?? []
  const fitY = curve.fit?.y ?? []
  const x0 = Math.min(...xs, ...fitX), x1 = Math.max(...xs, ...fitX)
  let y0 = Math.min(...curve.y, ...fitY), y1 = Math.max(...curve.y, ...fitY)
  if (curve.magnitudes || curve.tight) {
    const pad = 0.08 * (y1 - y0 || 0.1)
    y0 -= pad; y1 += pad
  } else { y0 = Math.min(0, y0); y1 = Math.max(1e-9, y1) }
  const px = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R)
  const py = (y: number) => {
    const f = (y - y0) / (y1 - y0 || 1)
    return curve.magnitudes ? T + f * (H - B - T) : H - B - f * (H - B - T)
  }
  const line = (x: number[], y: number[]) => x.map((v, i) => `${px(v).toFixed(1)},${py(y[i]).toFixed(1)}`).join(' ')
  // Among hundreds of points, what is drawn under them is lost.
  const crowd = xs.length > 200
  const xt = curve.logX ? ticks(x0, x1, 3).filter(Number.isInteger) : ticks(x0, x1, 4)
  const label = (v: number) => (curve.logX ? (v >= 3 ? `1e${v}` : `${10 ** v}`) : `${v}`)
  return (
    <figure className="plot">
      <figcaption>{curve.label}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${curve.label}: ${curve.yLabel} against ${curve.xLabel}`}>
        {ticks(y0, y1, 3).map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={py(v)} y2={py(v)} className="grid" />
            <text x={L - 5} y={py(v) + 3} className="tick end">{Math.abs(v) >= 1e4 ? v.toExponential(0) : v}</text>
          </g>
        ))}
        <line x1={L} y1={H - B} x2={W - R} y2={H - B} className="axis" />
        {xt.map(v => <text key={v} x={px(v)} y={H - B + 12} className="tick middle">{label(v)}</text>)}
        {!curve.pointsOnly && <polyline points={line(xs, curve.y)} className="curve" />}
        {curve.fit && !crowd && <polyline className="curve fit" points={line(fitX, fitY)} />}
        {xs.map((x, i) => (
          <circle key={i} cx={px(x)} cy={py(curve.y[i])} r={xs.length > 40 ? 2.5 : 3.5} className="dot">
            <title>{`${curve.xLabel} ${curve.x[i]}, ${curve.yLabel} ${curve.y[i]}`}</title>
          </circle>
        ))}
        {curve.fit && crowd && <polyline className="curve fit" points={line(fitX, fitY)} />}
        <text x={(W + L) / 2} y={H - 3} className="tick middle">{curve.xLabel}</text>
      </svg>
      <div className="ylabel">{curve.yLabel}{curve.fit ? `, with ${curve.fitLabel ?? 'the model fitted to it'} (dashed)` : ''}</div>
    </figure>
  )
}
