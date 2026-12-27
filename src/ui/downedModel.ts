// The line under YOU'RE DOWN and YOU DIED: what happens next, and what it costs.
// Who can still come for you is the whole of it. Pure text for screens.ts, by the
// rules in game/systems/interaction.ts (bleedAndRevive) and combat.kill.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { INTERACT_RANGE } from '../game/systems/interaction'
import { SIM_RATE } from '../game/types'

type DownView = Pick<RenderView, 'mode' | 'self' | 'entities' | 'gone'>

const upright = (e: Entity): boolean => !e.playerCtl!.downed

/** What to tell a player who is down or dead, or undefined on their feet.
 * `timed`: this device knows the seconds left. A friend's phone hears that they
 * are down and not for how long, so it says no number. */
export const downedText = ({ mode, self, entities, gone }: DownView, timed: boolean): string | undefined => {
  // The dead leave the world and stay out of it, floor after floor. No word on
  // the rest of the run: someone who leaves and joins again is a new character.
  if (self?.dead) return 'Nobody can revive you now. Your team plays on'
  const downed = self?.playerCtl?.downed
  if (!self || !downed) return undefined
  const team = entities.filter((e) => e.playerCtl && e.id !== self.id)
  const wait = timed ? ` in ${Math.ceil(downed.bleedTicks / SIM_RATE)}s` : ''
  const cost = mode === 'casual' ? '' : ', minus guns and scrip'
  if (team.some((e) => upright(e) && Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y) < INTERACT_RANGE))
    return `A teammate is getting you up${cost}`
  // Somebody who said goodbye still has a body here, and the rules below go by bodies.
  // But no one should lie there waiting for it to come.
  const coming = team.some((e) => upright(e) && !gone?.includes(e.playerCtl!.playerId))
  // Two down at once and nobody gets up alone: the clock ends in death.
  const doomed = !team.every(upright)
  if (!coming) return doomed ? `Nobody is left to reach you. You die for good${wait || ' soon'}` : `You'll get up on your own${wait}${cost}`
  if (doomed) return `A teammate must reach you${wait || ' in time'}, or you die for good`
  return `A teammate can get you up, or you'll get up${wait || ' in time'}${cost}`
}
