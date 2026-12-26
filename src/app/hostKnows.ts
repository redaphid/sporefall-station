/** What the host can see and its friends cannot: a creature's mind stays on the
 * host, so the news of a tick has to carry the few facts a warning needs. */

import { FLASH_TICKS, THROWN } from '../game/systems/combat'
import { membersOf } from '../game/systems/groups'
import { vlen } from '../game/simMath'
import type { World } from '../game/world'
import type { HostKnows } from '../net/protocol/messages'

/** Good for the tick just run, before the next one begins. */
export const hostKnows = (w: World): HostKnows => ({
  // A burn hurts a body and leaves no flash; the flash of an earlier blow may
  // still be on it.
  isBlow: (id) => w.byId.get(id)?.status?.hitFlashUntil === w.tick - 1 + FLASH_TICKS,
  // Every blow lands after the tick's walking is done: what it left is all there.
  shoveOf: (id) => {
    const e = w.byId.get(id)
    return e && !e.dead && vlen(e.vel.x, e.vel.y) >= THROWN ? e.vel : undefined
  },
  scarerOf: (id) => w.byId.get(id)?.ai?.fearId,
  whereIs: (id) => w.byId.get(id)?.pos,
  packOf: (groupId) => membersOf(w, groupId).map((e) => e.id),
})
