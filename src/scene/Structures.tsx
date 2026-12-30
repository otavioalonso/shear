import { useEffect, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { toBodyFixed } from '../sim/body'
import { load } from '../sim/vec'
import { bodyOf, type Structure } from '../sim/world'
import { lightRooms } from './rooms'
import Building from './Building'
import IceBlock from './IceBlock'
import { game } from './game'

/**
 * Structures on a body (observatories for now), placed in body-fixed
 * coordinates: render them as children of the body's turning group.
 */
export default function Structures({ bodyId }: { bodyId: string }) {
  const [list, setList] = useState<Structure[]>([])
  useEffect(() => {
    // Redraw when structures come and go, change hands or get cleaned.
    let signature = ''
    const refresh = () => {
      const all = Object.values(game.runner?.world.structures ?? {}).filter(s => s.bodyId === bodyId)
      const sig = all.map(s => `${s.id}|${s.owner}|${s.condition?.dust ?? ''}|${s.building?.powered ?? ''}|${s.instrumentId}`).join(';')
      if (sig === signature) return
      signature = sig
      setList(all.map(s => ({ ...s, condition: s.condition && { ...s.condition }, building: s.building && { ...s.building } })))
    }
    refresh()
    const id = window.setInterval(refresh, 300)
    return () => window.clearInterval(id)
  }, [bodyId])
  // Rooms are lit for the building you are in or nearest to (rooms.ts).
  useFrame(() => {
    const world = game.runner?.world
    if (!world) return
    const here = toBodyFixed(bodyOf(world, bodyId), game.renderTime, game.renderPos)
    let near: Structure | null = null, best = Infinity
    for (const s of Object.values(world.structures)) {
      if (s.bodyId !== bodyId || !s.building || s.building.plan === 'ice') continue
      const d = here.distanceTo(load(s.site))
      if (d < best) { best = d; near = s }
    }
    lightRooms(world, near)
  })
  return (
    <>
      {list.map(s => s.building && (s.building.plan === 'ice' ? <IceBlock key={s.id} ice={s.building} /> : <Building key={s.id} structure={s} />))}
    </>
  )
}
