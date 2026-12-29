// The cards a friend's phone can show.
//
// Bram has not updated since Sunday. A card that came aboard on Monday is not in his deck:
// his phone lays out the two it knows and says nothing of the third, and still the mark
// could stand on it, and the clock take it for him. So he walked off with something on his
// gun that no screen of his had a word for. Now the host lays another in its place.

import type { DraftHand } from '../game/entity'
import { hashLabel, mulberry32 } from '../game/rng'
import { draftOffer } from '../game/systems/draft'
import { WIRE_MODS } from '../net/protocol/messages'

const DECK: readonly string[] = WIRE_MODS

/** What a phone says of itself in its Hello. New cards only ever go at the end of the deck. */
export const CARDS_KNOWN = DECK.length
/** What it knows if it does not say: the deck as it was before anybody was asked. */
export const CARDS_BEFORE = 18

/** Lays a card that a phone with the first `known` can show in the place of each that it
 * cannot. The others stay where they are, and so does the mark. */
export const dealKnown = (seed: number, hand: DraftHand | undefined, known: number): void => {
  if (!hand || !(known >= 0 && known < CARDS_KNOWN)) return
  const strange = DECK.slice(known)
  if (!hand.offer.some((id) => strange.includes(id))) return
  const rng = mulberry32(hashLabel(seed >>> 0, `draft:known:${hand.until}`))
  for (const [i, id] of hand.offer.entries())
    if (strange.includes(id)) hand.offer[i] = draftOffer(rng, 1, [...strange, ...hand.offer]).at(0) ?? id
}
