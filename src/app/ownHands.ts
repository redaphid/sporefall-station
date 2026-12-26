import { WEAPONS } from '../game/data/items'
import type { Loadout } from '../game/entity'
import { THROW_COOLDOWN } from '../game/systems/combat'
import { hasUsable } from '../game/systems/inventory'
import { executedPull } from '../game/systems/modEffect'
import type { InputCmd } from '../game/types'

/** What the host has told a friend's phone they carry. */
export type OwnBag = Pick<Loadout, 'inventory' | 'activeSlot'> & { weapon: string }

/** The host hears of a finger off the trigger this much later, in inputs. */
const LETTING_GO = 2

/** The longest any one shot of this gun can keep it waiting. */
const longestWait = ({ inventory, weapon }: OwnBag): number => {
  const def = WEAPONS[weapon] ?? WEAPONS.fists
  const mods = inventory.find((s) => s.itemId === weapon)?.mods ?? []
  return Math.max(...[...mods, undefined].map((_, i) => executedPull(def, mods, i).cooldownTicks))
}

/**
 * What a friend's phone knows of its own hands. The host keeps the gun's clock and
 * does not send it, so all there is to go by is when the trigger was last pulled:
 * enough to say when the gun has surely cooled, never that it has not.
 */
export const createOwnHands = () => {
  /** The first input on which the gun has surely cooled. */
  let coolFrom = -Infinity
  /** And the first that can throw again. */
  let throwFrom = -Infinity

  return {
    /** What the throw button does on input `cmd`: throws, rolls us over backwards, or
     * one of the two and only the host can tell. */
    press: (cmd: InputCmd, bag: OwnBag | undefined): 'throw' | 'flip' | 'flip?' => {
      if (!bag) return 'flip?'
      if (hasUsable(bag)) return 'throw'
      return cmd.seq >= coolFrom ? 'flip' : 'flip?'
    },

    /** The hands did what `cmd` says. */
    did: (cmd: InputCmd, bag: OwnBag | undefined): void => {
      if (cmd.throwItem && cmd.seq >= throwFrom && bag && hasUsable(bag)) {
        throwFrom = cmd.seq + THROW_COOLDOWN
        coolFrom = Math.max(coolFrom, cmd.seq) + THROW_COOLDOWN
      }
      if (cmd.attack && bag) coolFrom = Math.max(coolFrom, cmd.seq + LETTING_GO + longestWait(bag))
    },
  }
}
