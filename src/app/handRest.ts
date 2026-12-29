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

// And who has not rested yet can see it: the ring round the card is what a button takes,
// so it stays faint until a button takes anything (ui/draftScreen.ts).

export const REST_TICKS = Math.round(0.6 * SIM_RATE)

/** A friend's thumb is counted on the friend's own phone, in front of the cards. It takes
 * a little longer there, for hosts who still count for themselves, as they did until
 * lately. A bad line lands presses closer together than they left, and the ring round a
 * card must not promise what such a host then refuses (netHandRest.test.ts). */
export const FRIEND_REST_TICKS = REST_TICKS + 4

export interface HandRest {
  /** Take the presses out of `inputs` that were not meant for the cards. */
  calm(w: World, inputs: Map<number, InputCmd>): void
  /** One tick of one player. `hand`: the cards in front of them, whatever tells one deal
   * from the next, or undefined for none. True when a press would count. */
  feel(playerId: number, hand: unknown, pressing: boolean): boolean
  /** Whose button takes none of the cards yet that are up now: `dealt`, by player. Cards
   * that came up since the last tick are nobody's yet. */
  restless(dealt: Iterable<readonly [playerId: number, hand: unknown]>): number[]
}

/** The hands of cards that are up in a world, by player. */
export const handsUp = (w: World): [playerId: number, hand: unknown][] =>
  w.entities.flatMap(({ playerCtl }) => (playerCtl?.draft ? [[playerCtl.playerId, playerCtl.draft]] : []))

/** `rest`: how long a hand must be still. */
export const createHandRest = (rest = REST_TICKS): HandRest => {
  /** By player: the hand they were dealt, and how long they have been still since. */
  const holders = new Map<number, { hand: unknown; still: number }>()
  const self: HandRest = {
    feel(playerId, hand, pressing) {
      if (hand === undefined) {
        holders.delete(playerId)
        return true
      }
      let holder = holders.get(playerId)
      if (holder?.hand !== hand) holders.set(playerId, (holder = { hand, still: 0 }))
      if (holder.still >= rest) return true
      holder.still = pressing ? 0 : holder.still + 1
      return !pressing
    },
    calm(w, inputs) {
      for (const { playerCtl } of w.entities) {
        if (!playerCtl) continue
        const { playerId, draft } = playerCtl
        const cmd = inputs.get(playerId)
        const pressing = !!cmd && (cmd.attack || cmd.interact)
        if (!self.feel(playerId, draft, pressing) && cmd) inputs.set(playerId, { ...cmd, attack: false, interact: false })
      }
    },
    restless: (dealt) =>
      [...dealt].flatMap(([playerId, hand]) => {
        const holder = holders.get(playerId)
        return hand === undefined || (holder?.hand === hand && holder.still >= rest) ? [] : [playerId]
      }),
  }
  return self
}
