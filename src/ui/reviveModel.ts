// The revive counter in the HUD: how many downs this run can still survive.
// `normal` mode shares one small pool across the party (World.revivesLeft), and
// once it is empty the next down is death. Pure text for hud.ts.

import type { RenderView } from '../app/session'

export interface ReviveBadge {
  text: string
  /** `last` = the pool is empty: the next down is death. */
  tone: 'plenty' | 'low' | 'last'
}

type ReviveView = Pick<RenderView, 'mode' | 'revivesLeft' | 'self' | 'entities'>

/** What the HUD says, or undefined where the count means nothing: `casual`
 * revives without limit, a guest has no count until the host's first state
 * message, and a dead player has no next down. */
export const reviveBadge = (view: ReviveView): ReviveBadge | undefined => {
  const { mode, revivesLeft, self } = view
  if (mode === 'casual' || !self || self.dead) return undefined
  if (revivesLeft === undefined || !Number.isFinite(revivesLeft)) return undefined
  if (revivesLeft <= 0) return { text: 'No revives: last life', tone: 'last' }
  // The pool is the party's, so a teammate's down spends it too.
  const team = view.entities.some((e) => e.playerCtl && e.id !== self.id) ? 'team ' : ''
  return {
    text: `${revivesLeft} ${team}revive${revivesLeft === 1 ? '' : 's'} left`,
    tone: revivesLeft === 1 ? 'low' : 'plenty',
  }
}
