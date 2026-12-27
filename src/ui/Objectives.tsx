import { useEffect, useRef, useState } from 'react'
import { activeCampaigns } from '../content/registry'
import { stepsDone, type Campaign } from '../sim/progress/campaign'
import { submit } from '../sim/runner'
import { game, toast, ui, uiChanged } from '../scene/game'
import { useTick } from './useUi'

/**
 * The steps of a campaign under way (K for the next one: several run side by
 * side), ticked off as the world and your data products
 * satisfy them. Completed steps and granted knowledge are recorded in the
 * world through commands (so a facility can check them later).
 */
export default function Objectives() {
  useTick(500)
  const reported = useRef(new Set<string>())
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (e.code === 'KeyJ' && !e.repeat && tag !== 'INPUT' && tag !== 'SELECT') setExpanded(v => !v)
      if (e.code === 'KeyK' && !e.repeat && tag !== 'INPUT' && tag !== 'SELECT') { ui.campaign++; uiChanged() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const runner = game.runner
  const world = runner?.world
  const known = new Set(world?.knowledge[game.localId] ?? [])
  const active = activeCampaigns(known).map(campaign => ({
    campaign, done: world ? stepsDone(campaign, { world, playerId: game.localId, products: game.products }) : [],
  }))

  useEffect(() => {
    if (!runner) return
    for (const { campaign, done } of active) report(campaign, done)
  })
  const report = (campaign: Campaign, done: string[]) => {
    if (!runner) return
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
  }

  const shown = active[ui.campaign % (active.length || 1)]
  if (!shown) {
    return known.size ? (
      <div className="panel objectives glass">
        <div className="eyebrow">Knowledge</div>
        <ul className="all">{[...known].map(k => <li key={k} className="done">{k}</li>)}</ul>
      </div>
    ) : null
  }
  const { campaign, done } = shown
  const next = campaign.steps[done.length]
  const total = campaign.steps.length
  return (
    <div className="panel objectives glass">
      <div className="head">
        <span className="eyebrow">{campaign.title}</span>
        <span className="count">{done.length} / {total}</span>
      </div>
      <div className="progress"><div style={{ width: `${(100 * done.length) / total}%` }} /></div>
      {next && (
        <div className="current">
          <h4>{next.title}</h4>
          <p>{next.description}</p>
          {next.hint && <p className="hint">{withKeys(next.hint)}</p>}
        </div>
      )}
      {expanded && (
        <ol className="all">
          {campaign.steps.map((s, i) => (
            <li key={s.id} className={i < done.length ? 'done' : i === done.length ? 'now' : ''}>{s.title}</li>
          ))}
        </ol>
      )}
      <div className="toggle"><kbd>J</kbd> {expanded ? 'fewer' : 'all steps'}
        {active.length > 1 && <> · <kbd>K</kbd> {active.filter(a => a !== shown).map(a => a.campaign.title).join(', ')}</>}</div>
    </div>
  )
}

/** Show single capital letters standing alone in a hint ("press F") as keys (not A or I, which are words). */
function withKeys(text: string) {
  return text.split(/\b([B-HJ-Z])\b/).map((part, i) => (i % 2 ? <kbd key={i}>{part}</kbd> : part))
}
