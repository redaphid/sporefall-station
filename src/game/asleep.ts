// The phone is in a pocket, and its owner on a bus, and their body stands in the corridor.
//
// The station does not hunt those who are not there. Nothing sees such a body, nothing
// hurts it, and it begins to haul nobody to their feet either. It is over with the first press of
// the friend who comes back. Whose phone is asleep is for the host to say (netHost.ts).

import type { Entity } from './entity'
import type { InputCmd } from './types'
import type { World } from './world'

/** Nobody holds the phone this body belongs to. */
export const isAsleep = (e: Entity): boolean => e.playerCtl?.asleep !== undefined

/** Down, or not there: nobody to hunt. */
export const isOutOfFight = (e: Entity): boolean => e.playerCtl?.downed !== undefined || isAsleep(e)

/** Did somebody do something, or does this phone only say that it is there? Where it
 * points is not a press: a cursor points somewhere on an empty desk too. */
const isPress = (c: InputCmd): boolean =>
  c.moveX !== 0 || c.moveY !== 0 || c.attack || c.interact || c.special || c.roll || c.throwItem || c.hotbar >= 0 || c.modSwap !== undefined || c.draftPick !== undefined

/** Who dozes off this tick, and who wakes. A phone that only talks again may still lie on
 * the table, so its owner is awake when they press something. */
export const sleepSystem = (w: World, inputs: ReadonlyMap<number, InputCmd>): void => {
  for (const { playerCtl: ctl } of w.entities) {
    const cmd = ctl && inputs.get(ctl.playerId)
    if (!cmd) continue
    if (isPress(cmd)) delete ctl.asleep
    else if (cmd.away) ctl.asleep ??= w.tick
  }
}
