import { useEffect, useRef } from 'react'
import { campaigns } from '../content/registry'
import { stepsDone } from '../sim/progress/campaign'
import { submit } from '../sim/runner'
import { game, toast } from '../scene/game'
import { useTick } from './useUi'

/**
 * The active campaign's steps, ticked off as the world and your data products
 * satisfy them. Completed steps and granted knowledge are recorded in the
 * world through commands (so a facility can check them later).
 */
export default function Objectives() {
  useTick(500)
  const reported = useRef(new Set<string>())
  const runner = game.runner
  const world = runner?.world
  const known = new Set(world?.knowledge[game.localId] ?? [])
  const campaign = [...campaigns.values()].find(c =>
    c.requires.every(r => known.has(r)) && !c.grants.every(g => known.has(g))) ?? null
  const done = campaign && world
    ? stepsDone(campaign, { world, playerId: game.localId, products: game.products })
    : []

  useEffect(() => {
    if (!runner || !campaign) return
    for (const id of done) {
      const key = `${campaign.id}/${id}`
      if (reported.current.has(key)) continue
      reported.current.add(key)
      if (!(runner.world.progress[game.localId]?.[campaign.id] ?? []).includes(id)) {
        submit(runner, { type: 'complete-step', player: game.localId, campaignId: campaign.id, stepId: id })
      }
    }
    if (done.length === campaign.steps.length) {
      for (const g of campaign.grants) {
        if (reported.current.has(`learn/${g}`)) continue
        reported.current.add(`learn/${g}`)
        submit(runner, { type: 'learn', player: game.localId, knowledgeId: g })
      }
      if (!reported.current.has(`toast/${campaign.id}`)) {
        reported.current.add(`toast/${campaign.id}`)
        toast(`${campaign.title} complete. You now know: ${campaign.grants.join(', ')}`, 'good')
      }
    }
  })

  if (!campaign) {
    return known.size ? (
      <div className="panel objectives"><h3>Knowledge</h3><ul>{[...known].map(k => <li key={k} className="done">{k}</li>)}</ul></div>
    ) : null
  }
  const next = campaign.steps[done.length]
  return (
    <div className="panel objectives">
      <h3>{campaign.title}</h3>
      <ol>
        {campaign.steps.map((s, i) => (
          <li key={s.id} className={i < done.length ? 'done' : i === done.length ? 'current' : ''}>{s.title}</li>
        ))}
      </ol>
      {next && (
        <div className="next">
          <p>{next.description}</p>
          {next.hint && <p className="hint">{next.hint}</p>}
        </div>
      )}
    </div>
  )
}
