import type { Diagnostic } from '../sim/products'

type Curve = Extract<Diagnostic, { type: 'curve' }>

/** A small line plot for a curve diagnostic. */
export default function Plot({ curve }: { curve: Curve }) {
  const W = 260, H = 130, L = 36, B = 26
  const tx = (x: number) => (curve.logX ? Math.log10(x) : x)
  const xs = curve.x.map(tx)
  const fitX = curve.fit?.x.map(tx) ?? []
  const fitY = curve.fit?.y ?? []
  const x0 = Math.min(...xs, ...fitX), x1 = Math.max(...xs, ...fitX)
  const y0 = Math.min(0, ...curve.y, ...fitY), y1 = Math.max(1e-9, ...curve.y, ...fitY)
  const px = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - 8)
  const py = (y: number) => H - B - ((y - y0) / (y1 - y0 || 1)) * (H - B - 8)
  const pts = xs.map((x, i) => `${px(x).toFixed(1)},${py(curve.y[i]).toFixed(1)}`).join(' ')
  const fmt = (v: number) => (curve.logX ? (10 ** v >= 1000 ? (10 ** v).toExponential(0) : (10 ** v).toFixed(0)) : v.toPrecision(2))
  return (
    <figure className="plot">
      <figcaption>{curve.label}</figcaption>
      <svg width={W} height={H}>
        <line x1={L} y1={H - B} x2={W - 8} y2={H - B} className="axis" />
        <line x1={L} y1={8} x2={L} y2={H - B} className="axis" />
        {!curve.pointsOnly && <polyline points={pts} className="curve" />}
        {curve.fit && (
          <polyline className="curve fit"
            points={fitX.map((x, i) => `${px(x).toFixed(1)},${py(fitY[i]).toFixed(1)}`).join(' ')} />
        )}
        {xs.map((x, i) => <circle key={i} cx={px(x)} cy={py(curve.y[i])} r={2.5} className="dot" />)}
        <text x={L} y={H - 8} className="tick">{fmt(x0)}</text>
        <text x={W - 8} y={H - 8} className="tick end">{fmt(x1)}</text>
        <text x={L - 4} y={py(y1) + 4} className="tick end">{y1.toPrecision(2)}</text>
        <text x={L - 4} y={H - B} className="tick end">{y0.toPrecision(2)}</text>
        <text x={(W + L) / 2} y={H - 8} className="tick middle">{curve.xLabel}</text>
      </svg>
      <div className="ylabel">{curve.yLabel}</div>
    </figure>
  )
}
