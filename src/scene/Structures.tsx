import { useEffect, useState } from 'react'
import type { Structure } from '../sim/world'
import Building from './Building'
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
      const sig = all.map(s => `${s.id}|${s.owner}|${s.condition?.dust ?? ''}|${s.building?.powered ?? ''}`).join(';')
      if (sig === signature) return
      signature = sig
      setList(all.map(s => ({ ...s, condition: s.condition && { ...s.condition }, building: s.building && { ...s.building } })))
    }
    refresh()
    const id = window.setInterval(refresh, 300)
    return () => window.clearInterval(id)
  }, [bodyId])
  return (
    <>
      {list.map(s => s.building && <Building key={s.id} structure={s} />)}
    </>
  )
}
