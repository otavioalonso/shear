import { useEffect, useRef } from 'react'
import { game } from '../scene/game'
import { drawCells, drawPadNames } from '../scene/tileSheet'
import { TILE_COLS, TILE_ROWS } from '../sim/tiles'

const C = 8 // px of a cell
const SIDE = 46

/** What your jetpack is thinking while it is off on its own: its tiles, as they run. */
export function TileSlate() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pack = game.runner?.world.packs[game.localId], away = !!pack?.out || (!!pack && !pack.down && pack.tiles.on)
  useEffect(() => {
    if (!away) return
    let frame = 0, was = ''
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const tiles = game.runner?.world.packs[game.localId]?.tiles, g = canvas.current?.getContext('2d')
      if (!tiles || !g || tiles.live + tiles.plan === was) return
      was = tiles.live + tiles.plan
      g.setTransform(2, 0, 0, 2, 0, 0)
      g.clearRect(0, 0, 9999, 9999)
      g.translate(SIDE, 4)
      drawCells(g, tiles, C)
      drawPadNames(g, tiles.live, C, 8.5)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [away])
  if (!away) return null
  const w = TILE_COLS * C + 2 * SIDE, h = TILE_ROWS * C + 8
  return (
    <div className="panel glass tile-slate">
      <canvas ref={canvas} width={2 * w} height={2 * h} style={{ width: w, height: h }} />
      <div>{pack?.out ? <><b>T</b> touch TAP · <b>R</b> call it back</> : <><b>T</b> touch TAP · <b>B</b> stop the tiles</>}</div>
    </div>
  )
}

/** The test world's goal, in place of a campaign. */
export function TestCard() {
  const world = game.runner?.world, me = game.localId, pack = world?.packs[me]
  if (!world || !pack) return null
  const has = (id: string) => world.things[`${id}-chip`]?.owner === me
  const got = [has('shaft'), has('corner')], n = got.filter(Boolean).length
  return (
    <div className="panel objectives glass">
      <div className="head"><span className="eyebrow">Two chips in the ice</span><span className="count">{n} / 2</span></div>
      <div className="progress"><div style={{ width: `${50 * n}%` }} /></div>
      <div className="current">
        {n === 2 ? <p>Both are yours. Is there a way with fewer tiles?</p> : <>
          <p>Each block of ice has a camera chip at the foot of its shaft. The shaft is too narrow for you, but not for your jetpack.</p>
          <p>Fly up on the ice. Face the shaft, take the jetpack off, and tell it with tiles what to do down there.</p>
        </>}
        <ul className="all">
          <li className={got[0] ? 'done' : ''}>The straight shaft</li>
          <li className={got[1] ? 'done' : ''}>The block to its right, where the shaft turns a corner</li>
        </ul>
        {pack.sent > 0 && <p className="hint">Sent off {pack.sent} {pack.sent === 1 ? 'time' : 'times'}.</p>}
      </div>
    </div>
  )
}
