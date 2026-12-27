import type { InputCmd } from '../game/types'
import { SIM_RATE } from '../game/types'
import type { World } from '../game/world'

// The last one through the door is still shooting at what was behind it, and then there
// are three cards in front of them. The sim lets nobody take a card with a button they
// were already holding. But a thumb that hammers lets go eight times a second, and the
// next press took whatever lay on the left, before anybody had read a word.
//
// So a card is taken by a button only from a hand that has been still for a moment since
// the cards came up: the same moment, and the same rule, as for the cards and menus that
// come up over a fallen player (ui/restedHands.ts). A tap on a card needs no rest. It had
// to find the card first. And who never stops gets one when the time is up, as always.
//
// It sits where all commands meet, before they are recorded and before the sim sees them:
// a friend's thumb is still on the way here when the cards are dealt.

export const REST_TICKS = Math.round(0.6 * SIM_RATE)

export interface HandRest {
  /** Take the presses out of `inputs` that were not meant for the cards. */
  calm(w: World, inputs: Map<number, InputCmd>): void
}

export const createHandRest = (): HandRest => {
  /** By player: the hand they were dealt, and how long they have been still since. */
  const holders = new Map<number, { hand: object; still: number }>()
  return {
    calm(w, inputs) {
      for (const { playerCtl } of w.entities) {
        if (!playerCtl) continue
        const { playerId, draft } = playerCtl
        if (!draft) {
          holders.delete(playerId)
          continue
        }
        let holder = holders.get(playerId)
        if (holder?.hand !== draft) holders.set(playerId, (holder = { hand: draft, still: 0 }))
        if (holder.still >= REST_TICKS) continue
        const cmd = inputs.get(playerId)
        if (!cmd?.attack && !cmd?.interact) {
          holder.still++
          continue
        }
        holder.still = 0
        inputs.set(playerId, { ...cmd, attack: false, interact: false })
      }
    },
  }
}
