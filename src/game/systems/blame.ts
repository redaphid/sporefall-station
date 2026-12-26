// Who did it. A blow on a player says who dealt it, so the screen that comes up
// when you fall can answer the only question anybody has (ui/whatGotYou.ts).
// Blows on everybody else stay as they were: nobody asks, and a hit goes over
// the radio.
//
// Pure reads of the world: no dice, no state.

import type { Entity } from '../entity'
import type { Blame, EntityId } from '../types'
import type { World } from '../world'

/** What a blow of `amount` on `target` adds to its event. Call it before the hp
 * goes. `by` is the dealer's entity id, or a status. */
export const blame = (w: World, target: Entity, amount: number, by: EntityId | string): Blame => {
  if (!target.playerCtl || !target.health) return {}
  const dealer = typeof by === 'number' ? w.byId.get(by) : undefined
  const name = typeof by === 'string' ? by : dealer?.archetype
  const left = Math.max(0, target.health.hp)
  return {
    ...(name !== undefined && { by: name }),
    ...(dealer?.playerCtl && { byPlayer: dealer.id }),
    ...(amount > left && { took: left }),
  }
}
