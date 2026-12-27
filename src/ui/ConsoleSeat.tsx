import { useEffect, useRef } from 'react'
import { ui, uiChanged } from '../scene/game'
import { PANEL, seatDom } from '../scene/seat'
import { useObserving } from './observing'
import SkyChart from './SkyChart'
import TelescopePanel from './TelescopePanel'
import { ProductsPanel, StagePanel, ViewerPanel } from './AnalysisPanels'
import { useWorkbench } from './workbenchState'

/**
 * Sitting at a control-room console, with its two monitors before you. They
 * drive the telescope (the sky to point at on the left, the camera on the
 * right: the only place to observe from), or do the analysis (your data on
 * the left, the stage you run on the right: likewise done only here); the tabs on either change
 * both. All of it is ordinary, interactive HTML that scene/seat.ts warps
 * onto the monitors in the room every frame. Click a monitor or press ←/→
 * to turn to it; Esc or E to stand up.
 */
export default function ConsoleSeat({ onStand }: { onStand: () => void }) {
  const wb = useWorkbench()
  const obs = useObserving(ui.seat!.structureId)
  const observing = ui.screen === 'telescope'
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
        <Tabs name={observing ? 'SKY' : wb.plate ? 'CHART' : 'DATA'} />
        {/* Plate solving takes the whole screen for the chart. */}
        {observing ? <div className="monitor-body chart"><SkyChart obs={obs} /></div> : (
          <div className={`monitor-body ${wb.plate ? 'chart' : 'data'}`}>
            {!wb.plate && <ProductsPanel wb={wb} />}
            <ViewerPanel wb={wb} />
          </div>
        )}
      </div>
      <div ref={right} className="monitor-panel" style={style} onPointerDown={focus(1)}>
        <Tabs name={observing ? 'CAMERA' : 'STAGE'} />
        <div className="monitor-body">
          {observing ? <TelescopePanel obs={obs} /> : <StagePanel wb={wb} />}
        </div>
      </div>
      <div className="seat-hint">
        <kbd>←</kbd> <kbd>→</kbd> or click a screen to turn to it · <button onClick={onStand}>Stand up <kbd>Esc</kbd></button>
      </div>
    </div>
  )
}

/** What the console is doing, and the name of this monitor's part of it. */
function Tabs({ name }: { name: string }) {
  const tab = (screen: typeof ui.screen, label: string) => (
    <button className={ui.screen === screen ? 'on' : ''} onClick={() => { ui.screen = screen; uiChanged() }}>{label}</button>
  )
  return <div className="monitor-title">{tab('telescope', 'TELESCOPE')}{tab('analysis', 'ANALYSIS')}<span>{name}</span></div>
}
