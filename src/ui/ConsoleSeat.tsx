import { useEffect, useRef } from 'react'
import { ui, uiChanged } from '../scene/game'
import { PANEL, seatDom } from '../scene/seat'
import { ProductsPanel, StagePanel, ViewerPanel } from './Workbench'
import { useWorkbench } from './workbenchState'

/**
 * Sitting at a control-room console: the workbench is on its two monitors,
 * not in front of them. The left one shows your data (the list, and the
 * product you pick), the right one the analysis (stage, inputs, parameters,
 * diagnostics). Both are ordinary, interactive HTML that scene/seat.ts warps
 * onto the monitors in the room every frame. Click a monitor or press ←/→
 * to turn to it; Esc or E to stand up.
 */
export default function ConsoleSeat({ onStand }: { onStand: () => void }) {
  const wb = useWorkbench()
  const left = useRef<HTMLDivElement>(null)
  const right = useRef<HTMLDivElement>(null)
  useEffect(() => {
    seatDom.panels[0] = left.current
    seatDom.panels[1] = right.current
    return () => { seatDom.panels[0] = null; seatDom.panels[1] = null }
  }, [])
  const focus = (k: 0 | 1) => () => {
    if (ui.seat && ui.seat.focus !== k) { ui.seat.focus = k; uiChanged() }
  }
  const style = { width: PANEL.width, height: PANEL.height, visibility: 'hidden' as const }
  return (
    <div className="seat-layer">
      <div ref={left} className="monitor-panel" style={style} onPointerDown={focus(0)}>
        <div className="monitor-title">{wb.plate ? 'CHART' : 'DATA'}</div>
        {/* Plate solving takes the whole screen for the chart. */}
        <div className={`monitor-body ${wb.plate ? 'chart' : 'data'}`}>
          {!wb.plate && <ProductsPanel wb={wb} />}
          <ViewerPanel wb={wb} />
        </div>
      </div>
      <div ref={right} className="monitor-panel" style={style} onPointerDown={focus(1)}>
        <div className="monitor-title">ANALYSIS</div>
        <div className="monitor-body">
          <StagePanel wb={wb} />
        </div>
      </div>
      <div className="seat-hint">
        <kbd>←</kbd> <kbd>→</kbd> or click a screen to turn to it · <button onClick={onStand}>Stand up <kbd>Esc</kbd></button>
      </div>
    </div>
  )
}
