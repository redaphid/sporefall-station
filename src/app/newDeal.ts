import type { DraftHand } from '../game/entity'
import { newDealPick } from '../game/systems/draft'
import type { InputCmd } from '../game/types'
import { createHandRest } from './handRest'

// Somebody lobs a grenade and steps through the exit, with the button still going. Then
// there are three cards, and beside them the frog with the till, who sells three others.
// The same button calls him over, and he would have been paid before anybody read a word.
//
// So he minds the rule of the cards (app/handRest.ts): a hand that has been still for a
// moment since these three came up, and then a new press. Every deal counts as new cards.
//
// It is worked out where the player sits, for only there does the screen show the price.
// What goes on from here is a pick like any other: a tape has it, and a host far away.

/** Once a tick for every player at this screen: their command, in which the special
 * button over an open hand has become "another three". `deal` tells one deal from the
 * next, where the hand itself does not. */
export const createNewDealPress = (): ((slot: number, hand: DraftHand | undefined, cmd: InputCmd, deal?: unknown) => InputCmd) => {
  const rest = createHandRest()
  const down = new Set<number>()
  return (slot, hand, cmd, deal = hand) => {
    const calm = rest.feel(slot, deal, cmd.attack || cmd.interact || cmd.special)
    const fresh = cmd.special && !down.has(slot)
    if (cmd.special) down.add(slot)
    else down.delete(slot)
    return hand && calm && fresh && cmd.draftPick === undefined ? { ...cmd, draftPick: newDealPick(hand) } : cmd
  }
}
