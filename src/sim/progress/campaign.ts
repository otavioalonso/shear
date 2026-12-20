import type { ProductStore } from '../pipeline/store'
import type { WorldState } from '../world'

/**
 * A campaign: a sequence of measurements towards one landmark result. Its
 * steps are checked against the world and the player's data products, never
 * against hidden truth, so a facility can check them too.
 *
 * Campaigns are content: one per file in src/content/campaigns/.
 */
export interface Campaign {
  id: string
  title: string
  /** For the player: what this campaign is about, in a sentence or two. */
  summary: string
  /** Knowledge needed before it can start. */
  requires: string[]
  /** Knowledge it grants when every step is done. */
  grants: string[]
  steps: CampaignStep[]
}

export interface CampaignStep {
  id: string
  title: string
  /** What to do and why, in-world, short. */
  description: string
  /** Which keys or workbench to use. */
  hint?: string
  done(ctx: ProgressContext): boolean
}

export interface ProgressContext {
  world: WorldState
  playerId: string
  products: ProductStore
}

/** Steps done so far, in order (a step counts only once those before it are done). */
export function stepsDone(campaign: Campaign, ctx: ProgressContext): string[] {
  const done: string[] = []
  for (const step of campaign.steps) {
    if (!step.done(ctx)) break
    done.push(step.id)
  }
  return done
}
