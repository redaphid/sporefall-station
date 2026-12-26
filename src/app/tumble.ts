// A teammate's dodge roll, as it is seen from here.
//
// The host says "they are rolling" in every update for as long as they are, and
// never says since when. Taken at its word each time, one roll was four that never
// got past a quarter turn. So: one roll is one tumble. It starts when we first
// hear of it, and goes round by our own clock.

import type { Entity } from '../game/entity'
import { SnapFlags } from '../game/snapshot'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import type { Vec2 } from '../game/types'

export type Tumble = NonNullable<NonNullable<Entity['playerCtl']>['roll']>

/** So long after we heard of a roll, a word of one is still of that one. Words
 * bunch up on a bad line; and nobody has the breath to roll again this soon. */
const SAME_ROLL = ROLL_TICKS * 2

/** The roll to draw now. `was`: the one drawn until now. `we`: the host's word of
 * them, and `from`, where its last word had them. */
export const tumble = (was: Tumble | undefined, we: Vec2 & { facing: number; flags: number }, from: Vec2, tick: number): Tumble | undefined => {
  if ((we.flags & SnapFlags.Downed) !== 0) return undefined
  const rolling = (we.flags & SnapFlags.Rolling) !== 0
  const age = was ? tick - (was.untilTick - ROLL_TICKS) : Infinity
  // Whoever has begun a round ends it, even if word that it was over came with
  // the word that it began.
  if (age < (rolling ? SAME_ROLL : ROLL_TICKS)) return was
  if (!rolling) return undefined
  // They roll where they are going, and that need not be where they look.
  const [x, y] = [we.x - from.x, we.y - from.y]
  const far = Math.hypot(x, y)
  const way = far > 0 ? { x: x / far, y: y / far } : { x: Math.cos(we.facing), y: Math.sin(we.facing) }
  return { untilTick: tick + ROLL_TICKS, cooldownUntilTick: tick + ROLL_TICKS + ROLL_COOLDOWN, dirX: way.x, dirY: way.y }
}
