// Whoever dies for good sits out this floor, and no more than this one.
//
// The station does not give anything back: what they carried went down with them, and at
// the next exit the lift lets out a crew member with a rivet driver and empty pockets.
// Only a keycard stays behind, on the spot where they fell, for the door it opens does
// not care who died holding it.
//
// The place on the list is theirs by number and by body. The body they come back in has
// the id of the old one, so every phone that ever learned "this one is you" is still right.

import { itemClass } from './data/items'
import { makeEntity, type Entity } from './entity'
import { playerBody } from './player'
import { playerSpawnPoint } from './spawnPlacement'
import type { EntityId } from './types'
import { addEntity, type World } from './world'

/** Somebody who sits out the rest of this floor. */
export interface Out {
  id: EntityId
  playerId: number
}

/** The slots of those who sit out this floor. */
export const outSlots = ({ satOut }: Pick<World, 'satOut'>): number[] => (satOut ?? []).map((o) => o.playerId)

/** Off the list, by whatever they are known: somebody new has their chair, or nobody
 * waits for them any more. */
export const strikeOut = (w: World, is: (o: Out) => boolean): void => {
  if (!w.satOut?.some(is)) return
  const left = w.satOut.filter((o) => !is(o))
  if (left.length) w.satOut = left
  else delete w.satOut
}

/** Every keycard on this body, laid down where it is. The canister is not one: whoever
 * picked it up has done with it what it is for. */
export const layDownCards = (w: World, body: Entity): void => {
  for (const { itemId } of body.loadout?.inventory ?? []) {
    if (itemClass(itemId) !== 'key' || itemId === 'canister') continue
    const card = makeEntity('pickup', `pickup.${itemId}`, body.pos.x, body.pos.y, 0.3)
    card.pickup = { itemId, qty: 1 }
    addEntity(w, card)
  }
}

/** A player's body is about to be swept off the deck. With the run over there is no next
 * floor to come back on. */
export const sitOut = (w: World, body: Entity): void => {
  if (!body.playerCtl || w.gameOver) return
  layDownCards(w, body)
  ;(w.satOut ??= []).push({ id: body.id, playerId: body.playerCtl.playerId })
}

/** The doors open on a new floor: everybody who sat out the last one steps out as they
 * did on the first day. `late` fell in the very tick somebody took the exit. */
export const letBackIn = (w: World, late: readonly Entity[]): void => {
  const waiting = [...(w.satOut ?? []), ...late.map((e) => ({ id: e.id, playerId: e.playerCtl!.playerId }))]
  delete w.satOut
  for (const { id, playerId } of waiting.sort((a, b) => a.playerId - b.playerId)) {
    if (w.entities.some((e) => e.playerCtl?.playerId === playerId)) continue
    const at = playerSpawnPoint(w.level, playerId)
    const body = playerBody(playerId, at.x, at.y)
    body.id = id
    w.entities.push(body)
    w.byId.set(id, body)
  }
}
