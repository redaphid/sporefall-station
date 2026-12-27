// Who has fallen on this station since the lift opened, by kind.
//
// Nobody is asked who did it. The last screen reads the names out (ui/wentBefore.ts)
// and that is all they are for: no rule looks here, and no dice are thrown for it.
//
// The world keeps the count, because nobody else can. A save drops the news of every
// tick but its last, a friend who comes on the fourth deck missed three, and a guest
// hears of a fall in the next room without a word about whose it was.

import type { Entity } from './entity'
import type { World } from './world'

/** How many of each archetype have fallen, in the order their kind first did. */
export type Went = Record<string, number>

/** A body goes down for good. Things break and players have a screen of their own; and
 * whoever falls after the run is over did not go before anybody. */
export const seeOff = (w: World, body: Entity): void => {
  if (!w.went || w.gameOver || body.dead || body.kind !== 'npc') return
  w.went[body.archetype] = (w.went[body.archetype] ?? 0) + 1
}

/** What the last screen may say of them: nothing while the run goes on, and nothing
 * by a world that did not see all of it. */
export const farewell = (w: World): { went?: Went } => (w.gameOver && w.went ? { went: w.went } : {})
